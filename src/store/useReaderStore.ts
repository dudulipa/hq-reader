import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { create } from 'zustand'
import * as library from '../db/library'
import { buildSpreads, clampZoom, spreadIndexOf } from '../pdf/layout'
import { clearPageCache, loadDocument } from '../pdf/pdfRenderer'
import type { FitMode, Issue, ReadingDirection, ReadingMode, ViewMode } from '../types'
import { issueAfter } from './selectors'
import { useLibraryStore } from './useLibraryStore'

const PREFS_KEY = 'hq.readerPrefs'
const DEFAULT_MODE: ReadingMode = { view: 'single', fit: 'contain', direction: 'ltr' }
const isTouch = (): boolean => window.matchMedia?.('(pointer: coarse)').matches ?? false

function loadPrefs(): ReadingMode {
  try {
    return { ...DEFAULT_MODE, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') }
  } catch {
    return DEFAULT_MODE
  }
}

function describeOpenError(e: unknown): string {
  const name = (e as { name?: string } | null)?.name
  if (name === 'PasswordException') return 'Este PDF é protegido por senha e não pode ser aberto.'
  if (name === 'InvalidPDFException') return 'O arquivo PDF está corrompido ou não é um PDF válido.'
  return library.describePdfError(e)
}

interface ReaderState extends ReadingMode {
  issue: Issue | null
  doc: PDFDocumentProxy | null
  numPages: number
  /** 1-based. Em página dupla, é a primeira página do spread atual. */
  currentPage: number
  zoom: number
  loading: boolean
  error: string | null
  notice: string | null
  completed: boolean
  atEnd: boolean
  /** Barras do leitor visíveis (toque no centro alterna). */
  chrome: boolean
  /** Incrementa em navegações explícitas (a rolagem contínua usa para pular até a página). */
  jumpNonce: number

  open(issue: Issue): Promise<void>
  close(): void
  goTo(page: number): void
  setVisiblePage(page: number): void
  /** Rolagem contínua chegou ao fim: mostra a tela de fim da edição. */
  reachEnd(): void
  next(): void
  prev(): void
  setView(v: ViewMode): void
  setFit(f: FitMode): void
  setDirection(d: ReadingDirection): void
  setZoom(z: number): void
  zoomBy(factor: number): void
  openNextIssue(): Promise<boolean>
  toggleChrome(): void
  dismissNotice(): void
  flushProgress(): void
}

let openSeq = 0
let saveTimer: ReturnType<typeof setTimeout> | null = null

export const useReaderStore = create<ReaderState>((set, get) => {
  const spreads = (): number[][] => buildSpreads(get().numPages, get().view === 'double')

  function savePrefs(): void {
    const { view, fit, direction } = get()
    localStorage.setItem(PREFS_KEY, JSON.stringify({ view, fit, direction }))
  }

  /** Salva { fileId, currentPage, totalPages, lastReadAt, readingMode } a cada troca de página. */
  function persist(immediate = false): void {
    if (saveTimer) clearTimeout(saveTimer)
    const run = (): void => {
      saveTimer = null
      const s = get()
      if (!s.issue || !s.numPages) return
      const all = spreads()
      const lastVisible = s.view === 'double' ? Math.max(...all[spreadIndexOf(all, s.currentPage)]) : s.currentPage
      const completed = s.completed || lastVisible >= s.numPages
      if (completed !== s.completed) set({ completed })
      void library
        .saveProgress({
          fileId: s.issue.id,
          currentPage: s.currentPage,
          totalPages: s.numPages,
          lastReadAt: Date.now(),
          readingMode: { view: s.view, fit: s.fit, direction: s.direction },
          completed
        })
        .then((p) => useLibraryStore.getState().updateProgress(p))
    }
    if (immediate) run()
    else saveTimer = setTimeout(run, 400)
  }

  function normalize(page: number): number {
    const n = get().numPages
    const p = Math.min(Math.max(1, Math.round(page)), Math.max(1, n))
    if (get().view !== 'double') return p
    const all = spreads()
    return all[spreadIndexOf(all, p)]?.[0] ?? 1
  }

  return {
    ...loadPrefs(),
    issue: null,
    doc: null,
    numPages: 0,
    currentPage: 1,
    zoom: 1,
    loading: false,
    error: null,
    notice: null,
    completed: false,
    atEnd: false,
    chrome: true,
    jumpNonce: 0,

    async open(issue) {
      if (get().issue) get().close()
      const seq = ++openSeq
      set({
        issue,
        doc: null,
        numPages: 0,
        currentPage: 1,
        zoom: 1,
        loading: true,
        error: null,
        notice: null,
        atEnd: false,
        completed: false,
        chrome: true
      })
      try {
        const [blob, progress] = await Promise.all([library.getPdf(issue.id), library.getProgress(issue.id)])
        if (!blob) throw new Error('O arquivo desta edição não está mais no aparelho. Importe-o de novo.')
        const doc = await loadDocument(blob, (e) => {
          if (seq === openSeq) set({ error: `Falha ao ler o arquivo: ${describeOpenError(e)}` })
        })
        if (seq !== openSeq) {
          void doc.destroy()
          return
        }
        set({
          ...(progress?.readingMode ?? loadPrefs()),
          doc,
          numPages: doc.numPages,
          completed: progress?.completed ?? false,
          loading: false
        })
        // Retoma onde parou, inclusive numa releitura; só volta ao início se a última leitura chegou ao fim.
        const finished = progress?.completed && normalize(progress.currentPage) >= normalize(doc.numPages)
        const start = progress && !finished ? progress.currentPage : 1
        set({ currentPage: normalize(start), jumpNonce: get().jumpNonce + 1 })
        persist(true)
      } catch (e) {
        if (seq !== openSeq) return
        set({ loading: false, error: describeOpenError(e) })
      }
    },

    close() {
      if (!get().issue) return
      openSeq++
      if (saveTimer) persist(true)
      void get().doc?.destroy()
      clearPageCache()
      set({ issue: null, doc: null, numPages: 0, error: null, notice: null, atEnd: false })
      if (document.fullscreenElement) void document.exitFullscreen()
    },

    goTo(page) {
      if (!get().numPages) return
      set({ currentPage: normalize(page), atEnd: false, jumpNonce: get().jumpNonce + 1 })
      persist()
    },

    reachEnd() {
      if (!get().numPages || get().atEnd) return
      set({ atEnd: true })
      persist(true)
    },

    setVisiblePage(page) {
      if (page === get().currentPage) return
      set({ currentPage: page, atEnd: false })
      persist()
    },

    next() {
      const s = get()
      if (!s.numPages) return
      if (isTouch()) set({ chrome: false })
      if (s.view === 'scroll') {
        if (s.currentPage < s.numPages) s.goTo(s.currentPage + 1)
        else set({ atEnd: true })
        return
      }
      const all = spreads()
      const idx = spreadIndexOf(all, s.currentPage)
      if (idx < all.length - 1) s.goTo(all[idx + 1][0])
      else {
        set({ atEnd: true })
        persist(true)
      }
    },

    prev() {
      const s = get()
      if (s.atEnd) {
        set({ atEnd: false })
        return
      }
      if (isTouch()) set({ chrome: false })
      if (s.view === 'scroll') {
        s.goTo(s.currentPage - 1)
        return
      }
      const all = spreads()
      const idx = spreadIndexOf(all, s.currentPage)
      if (idx > 0) s.goTo(all[idx - 1][0])
    },

    setView(view) {
      set({ view, zoom: 1 })
      set({ currentPage: normalize(get().currentPage), jumpNonce: get().jumpNonce + 1 })
      savePrefs()
      persist()
    },

    setFit(fit) {
      set({ fit, zoom: 1 })
      savePrefs()
      persist()
    },

    setDirection(direction) {
      set({ direction })
      savePrefs()
      persist()
    },

    setZoom: (z) => set({ zoom: clampZoom(z) }),
    zoomBy: (factor) => set({ zoom: clampZoom(get().zoom * factor) }),

    async openNextIssue() {
      const current = get().issue
      if (!current) return false
      const next = issueAfter(useLibraryStore.getState().issues, current)
      if (!next) {
        set({ notice: 'Esta é a última edição desta série.' })
        return false
      }
      await get().open(next)
      return true
    },

    toggleChrome: () => set({ chrome: !get().chrome }),
    dismissNotice: () => set({ notice: null }),
    flushProgress() {
      if (saveTimer) persist(true)
    }
  }
})
