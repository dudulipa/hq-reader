import { create } from 'zustand'
import * as library from '../db/library'
import { analyzePdf } from '../pdf/pdfRenderer'
import type { ImportResult, Issue, ReadingProgress } from '../types'
import type { LibraryFilter, ProgressMap } from './selectors'

export interface StorageInfo {
  usage: number
  quota: number
  persisted: boolean
}

interface LibraryState {
  loaded: boolean
  error: string | null
  issues: Issue[]
  progress: ProgressMap
  tab: 'series' | 'all'
  filter: LibraryFilter
  query: string
  openSeries: string | null
  importing: { done: number; total: number; current: string } | null
  lastImport: ImportResult | null
  storage: StorageInfo | null

  init(): Promise<void>
  importFiles(files: File[]): Promise<void>
  removeIssue(id: string): Promise<void>
  moveToSeries(id: string, series: string): Promise<void>
  renameSeries(from: string, to: string): Promise<void>
  setCompleted(id: string, completed: boolean): Promise<void>
  updateProgress(p: ReadingProgress): void
  setTab(tab: 'series' | 'all'): void
  setFilter(f: LibraryFilter): void
  setQuery(q: string): void
  setOpenSeries(name: string | null): void
  dismissImport(): void
  refreshStorage(): Promise<void>
}

let initStarted = false

export const useLibraryStore = create<LibraryState>((set, get) => ({
  loaded: false,
  error: null,
  issues: [],
  progress: {},
  tab: (localStorage.getItem('hq.tab') as 'series' | 'all' | null) ?? 'series',
  filter: 'all',
  query: '',
  openSeries: null,
  importing: null,
  lastImport: null,
  storage: null,

  async init() {
    if (initStarted) return
    initStarted = true
    try {
      const [issues, progress] = await Promise.all([library.listIssues(), library.getAllProgress()])
      set({
        issues,
        progress: Object.fromEntries(progress.map((p) => [p.fileId, p])),
        loaded: true
      })
    } catch (e) {
      set({ loaded: true, error: `Não foi possível abrir o armazenamento local: ${library.describePdfError(e)}` })
    }
    void get().refreshStorage()
  },

  async importFiles(files) {
    if (files.length === 0 || get().importing) return
    // Pede ao navegador para não apagar os dados do app quando faltar espaço.
    await navigator.storage?.persist?.().catch(() => false)
    set({ importing: { done: 0, total: files.length, current: files[0].name }, lastImport: null })
    try {
      const result = await library.importFiles(files, analyzePdf, (done, total, current) =>
        set({ importing: { done, total, current } })
      )
      set({ issues: [...get().issues, ...result.imported], lastImport: result })
    } catch (e) {
      // Nunca deixa o aviso "Importando…" preso na tela.
      set({
        lastImport: { imported: [], skipped: [{ name: 'Importação', reason: library.describePdfError(e) }] }
      })
    } finally {
      set({ importing: null })
      void get().refreshStorage()
    }
  },

  async removeIssue(id) {
    await library.deleteIssue(id)
    const { [id]: _removed, ...progress } = get().progress
    const issues = get().issues.filter((i) => i.id !== id)
    const openSeries = issues.some((i) => i.series === get().openSeries) ? get().openSeries : null
    set({ issues, progress, openSeries })
    void get().refreshStorage()
  },

  async moveToSeries(id, series) {
    const name = series.trim()
    const issue = get().issues.find((i) => i.id === id)
    if (!issue || !name || issue.series === name) return
    const updated = { ...issue, series: name }
    await library.saveIssues([updated])
    const issues = get().issues.map((i) => (i.id === id ? updated : i))
    const openSeries = issues.some((i) => i.series === get().openSeries) ? get().openSeries : name
    set({ issues, openSeries })
  },

  async renameSeries(from, to) {
    const name = to.trim()
    if (!name || name === from) return
    const changed = get().issues.filter((i) => i.series === from).map((i) => ({ ...i, series: name }))
    await library.saveIssues(changed)
    const byId = new Map(changed.map((i) => [i.id, i]))
    set({
      issues: get().issues.map((i) => byId.get(i.id) ?? i),
      openSeries: get().openSeries === from ? name : get().openSeries
    })
  },

  async setCompleted(id, completed) {
    const issue = get().issues.find((i) => i.id === id)
    if (!issue) return
    const prev = get().progress[id]
    const p: ReadingProgress = {
      fileId: id,
      currentPage: completed ? issue.pages : 1,
      totalPages: issue.pages,
      lastReadAt: prev?.lastReadAt ?? Date.now(),
      readingMode: prev?.readingMode ?? { view: 'single', fit: 'contain', direction: 'ltr' },
      completed
    }
    get().updateProgress(await library.saveProgress(p, true))
  },

  updateProgress(p) {
    set({ progress: { ...get().progress, [p.fileId]: p } })
  },

  setTab(tab) {
    localStorage.setItem('hq.tab', tab)
    set({ tab })
  },
  setFilter: (filter) => set({ filter }),
  setQuery: (query) => set({ query }),
  setOpenSeries: (openSeries) => set({ openSeries, query: '' }),
  dismissImport: () => set({ lastImport: null }),

  async refreshStorage() {
    const est = await navigator.storage?.estimate?.().catch(() => null)
    const persisted = (await navigator.storage?.persisted?.().catch(() => false)) ?? false
    if (est) set({ storage: { usage: est.usage ?? 0, quota: est.quota ?? 0, persisted } })
  }
}))
