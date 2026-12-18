import {
  getDocument,
  PDFDataRangeTransport,
  type PDFDocumentProxy,
  type RenderTask
} from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PdfAnalysis } from '../db/library'
import type { PageSize } from './layout'

export const RANGE_CHUNK_SIZE = 65536
/** Limite de DPR no iOS/WebKit: DPR 3 gera 2,25x mais pixels que DPR 2 sem ganho real em HQs. */
const MAX_DPR = 2
/** Orçamento seguro abaixo do limite de ~16,7 MP do Safari no iPhone. */
const MAX_CANVAS_PIXELS = 8_000_000
/** Quantidade máxima de páginas (Blob URLs) mantidas no cache LRU do leitor. */
const MAX_CACHED_PAGES = 6

const assetUrl = (path: string): string => new URL(path, document.baseURI).href

/**
 * Lê o PDF em fatias direto do Blob guardado no aparelho: um arquivo de 200 MB não precisa
 * ser carregado inteiro na memória do celular.
 */
class BlobRangeTransport extends PDFDataRangeTransport {
  constructor(
    private readonly blob: Blob,
    initialData: Uint8Array,
    private readonly onError: (e: unknown) => void
  ) {
    super(blob.size, initialData)
  }

  override requestDataRange(begin: number, end: number): void {
    this.blob
      .slice(begin, end)
      .arrayBuffer()
      .then((buf) => this.onDataRange(begin, new Uint8Array(buf)))
      .catch(this.onError)
  }
}

export async function loadDocument(
  blob: Blob,
  onError: (e: unknown) => void = () => undefined
): Promise<PDFDocumentProxy> {
  const initial = new Uint8Array(await blob.slice(0, RANGE_CHUNK_SIZE).arrayBuffer())
  let loaded = false
  let readError: unknown = null
  let task: ReturnType<typeof getDocument> | null = null
  const transport = new BlobRangeTransport(blob, initial, (e) => {
    onError(e)
    // Se o arquivo não pôde ser lido antes de abrir, cancela: senão a abertura fica esperando para sempre.
    if (!loaded) {
      readError = e
      void task?.destroy()
    }
  })
  const loadingTask = getDocument({
    range: transport,
    length: blob.size,
    rangeChunkSize: RANGE_CHUNK_SIZE,
    disableAutoFetch: true,
    disableStream: true,
    cMapUrl: assetUrl('./pdfjs/cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: assetUrl('./pdfjs/standard_fonts/'),
    wasmUrl: assetUrl('./pdfjs/wasm/'),
    iccUrl: assetUrl('./pdfjs/iccs/')
  })
  task = loadingTask
  try {
    const doc = await loadingTask.promise
    loaded = true
    return doc
  } catch (e) {
    // Libera o worker do PDF.js também quando a abertura falha (senha, arquivo corrompido...).
    void loadingTask.destroy()
    throw readError ?? e
  }
}

// ---------------------------------------------------------------- Tamanhos de página

const sizeCache = new WeakMap<PDFDocumentProxy, Map<number, Promise<PageSize>>>()

export function getPageSize(doc: PDFDocumentProxy, pageNumber: number): Promise<PageSize> {
  let map = sizeCache.get(doc)
  if (!map) sizeCache.set(doc, (map = new Map()))
  let p = map.get(pageNumber)
  if (!p) {
    p = doc.getPage(pageNumber).then((page) => {
      const vp = page.getViewport({ scale: 1 })
      return { w: vp.width, h: vp.height }
    })
    p.catch(() => map?.delete(pageNumber))
    map.set(pageNumber, p)
  }
  return p
}

// ---------------------------------------------------------------- Renderização para Blob URL + cache LRU

export interface RenderedPage {
  key: string
  url: string
  width: number
  height: number
  pixelWidth: number
  pixelHeight: number
}

interface ActiveJob {
  promise: Promise<RenderedPage>
  cancel: () => void
  isPrefetch: boolean
}

const pageCache = new Map<string, RenderedPage>()
const pinnedKeys = new Set<string>()
const inflight = new Map<string, ActiveJob>()
const docIds = new WeakMap<PDFDocumentProxy, number>()
let nextDocId = 1
let cacheEpoch = 0
let prefetchSeq = 0
let prefetchAbort: AbortController | null = null
let prefetchTimer: ReturnType<typeof setTimeout> | number | null = null

function getEffectiveDpr(): number {
  return Math.min(MAX_DPR, window.devicePixelRatio || 1)
}

function cacheKey(doc: PDFDocumentProxy, page: number, scale: number): string {
  let id = docIds.get(doc)
  if (!id) docIds.set(doc, (id = nextDocId++))
  return `${id}:${page}:${scale.toFixed(3)}:${getEffectiveDpr()}`
}

/** Libera imediatamente o bitmap de um canvas (crucial no iOS Safari). */
function releaseCanvas(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return
  canvas.width = 0
  canvas.height = 0
}

function isCancelledError(e: unknown): boolean {
  const name = (e as { name?: string } | null)?.name
  return name === 'RenderingCancelledException' || name === 'AbortError'
}

function touchCache(key: string, entry: RenderedPage): void {
  pageCache.delete(key)
  pageCache.set(key, entry)
}

function evictOverflow(): void {
  if (pageCache.size <= MAX_CACHED_PAGES) return
  // Prefere remover entradas que não estão visíveis no momento.
  for (const key of [...pageCache.keys()]) {
    if (pageCache.size <= MAX_CACHED_PAGES) break
    if (pinnedKeys.has(key)) continue
    const entry = pageCache.get(key)
    if (entry) {
      URL.revokeObjectURL(entry.url)
      pageCache.delete(key)
    }
  }
  // Fallback de segurança caso todas estejam marcadas como ativas.
  while (pageCache.size > MAX_CACHED_PAGES) {
    const oldest = pageCache.keys().next().value
    if (!oldest) break
    const entry = pageCache.get(oldest)
    if (entry) URL.revokeObjectURL(entry.url)
    pageCache.delete(oldest)
  }
}

export function setPinnedPageKeys(keys: string[]): void {
  pinnedKeys.clear()
  for (const k of keys) pinnedKeys.add(k)
  evictOverflow()
}

export function clearPinnedPageKeys(): void {
  pinnedKeys.clear()
}

function cancelPrefetchTasks(): void {
  prefetchSeq++
  if (prefetchTimer !== null) {
    if ('cancelIdleCallback' in window && typeof prefetchTimer === 'number') {
      try {
        window.cancelIdleCallback(prefetchTimer)
      } catch {
        clearTimeout(prefetchTimer)
      }
    } else {
      clearTimeout(prefetchTimer)
    }
    prefetchTimer = null
  }
  if (prefetchAbort) {
    prefetchAbort.abort()
    prefetchAbort = null
  }
  for (const [key, job] of inflight.entries()) {
    if (job.isPrefetch) {
      job.cancel()
      inflight.delete(key)
    }
  }
}

function createAbortError(): Error {
  const err = new Error('Renderização cancelada')
  err.name = 'AbortError'
  return err
}

function predecodeUrl(url: string): Promise<void> {
  const img = new Image()
  img.decoding = 'async'
  img.src = url
  return img.decode().catch(() => undefined)
}

/**
 * Renderiza uma página em canvas temporário (com DPR limitado a 2.0), converte para JPEG Blob,
 * libera o canvas imediatamente e guarda a Object URL num cache LRU limitado (sem Base64).
 */
export function renderPage(
  doc: PDFDocumentProxy,
  pageNumber: number,
  scale: number,
  opts: { signal?: AbortSignal; isPrefetch?: boolean } = {}
): Promise<RenderedPage> {
  const { signal, isPrefetch = false } = opts
  if (signal?.aborted) return Promise.reject(createAbortError())

  const key = cacheKey(doc, pageNumber, scale)
  const hit = pageCache.get(key)
  if (hit) {
    touchCache(key, hit)
    return Promise.resolve(hit)
  }

  const running = inflight.get(key)
  if (running) {
    if (!isPrefetch && running.isPrefetch) {
      running.isPrefetch = false
    }
    return running.promise
  }

  const epoch = cacheEpoch
  let renderTask: RenderTask | null = null
  let cancelled = false

  const cancel = () => {
    cancelled = true
    try {
      renderTask?.cancel()
    } catch {
      // ignora cancelamento já encerrado
    }
  }

  const onAbort = () => cancel()
  signal?.addEventListener('abort', onAbort, { once: true })

  const promise = (async (): Promise<RenderedPage> => {
    let canvas: HTMLCanvasElement | null = null
    try {
      const page = await doc.getPage(pageNumber)
      if (cancelled || epoch !== cacheEpoch || signal?.aborted) throw createAbortError()

      const viewport = page.getViewport({ scale })
      const cssW = Math.max(1, Math.floor(viewport.width))
      const cssH = Math.max(1, Math.floor(viewport.height))
      const area = Math.max(1, cssW * cssH)
      const outputScale = Math.min(getEffectiveDpr(), Math.sqrt(MAX_CANVAS_PIXELS / area))

      canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.floor(cssW * outputScale))
      canvas.height = Math.max(1, Math.floor(cssH * outputScale))

      const ctx = canvas.getContext('2d', { alpha: false })
      if (!ctx) throw new Error('Canvas 2D indisponível.')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)

      renderTask = page.render({
        canvas,
        canvasContext: ctx,
        viewport,
        transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined
      })
      await renderTask.promise

      if (cancelled || epoch !== cacheEpoch || signal?.aborted) throw createAbortError()

      const blob = await new Promise<Blob | null>((resolve) => canvas?.toBlob(resolve, 'image/jpeg', 0.9))
      if (!blob) throw new Error('Falha ao codificar a página.')
      if (cancelled || epoch !== cacheEpoch || signal?.aborted) throw createAbortError()

      const url = URL.createObjectURL(blob)
      const entry: RenderedPage = {
        key,
        url,
        width: cssW,
        height: cssH,
        pixelWidth: canvas.width,
        pixelHeight: canvas.height
      }

      // Garante que não houve invalidação antes de guardar no cache.
      if (epoch !== cacheEpoch) {
        URL.revokeObjectURL(url)
        throw createAbortError()
      }

      // Se já entrou uma versão com a mesma chave, revoga a antiga antes de substituir.
      const prev = pageCache.get(key)
      if (prev && prev.url !== url) URL.revokeObjectURL(prev.url)
      pageCache.set(key, entry)
      evictOverflow()
      return entry
    } catch (e) {
      if (cancelled || isCancelledError(e)) throw createAbortError()
      throw e
    } finally {
      signal?.removeEventListener('abort', onAbort)
      releaseCanvas(canvas)
      inflight.delete(key)
    }
  })()

  inflight.set(key, { promise, cancel, isPrefetch })
  return promise
}

/** Pré-renderiza e pré-decodifica páginas vizinhas (N+1, N-1) em segundo plano, cancelando lotes antigos. */
export function prefetchPages(doc: PDFDocumentProxy, jobs: { page: number; scale: number }[]): void {
  cancelPrefetchTasks()
  if (jobs.length === 0) return

  const token = prefetchSeq
  const controller = new AbortController()
  prefetchAbort = controller
  const epoch = cacheEpoch

  const run = () => {
    prefetchTimer = null
    if (token !== prefetchSeq || epoch !== cacheEpoch || controller.signal.aborted) return
    void jobs.reduce<Promise<void>>(
      (chain, j) =>
        chain.then(async () => {
          if (token !== prefetchSeq || epoch !== cacheEpoch || controller.signal.aborted) return
          try {
            const page = await renderPage(doc, j.page, j.scale, {
              signal: controller.signal,
              isPrefetch: true
            })
            if (token === prefetchSeq && epoch === cacheEpoch && !controller.signal.aborted) {
              await predecodeUrl(page.url)
            }
          } catch {
            // Pré-carregamento é melhor esforço: ignora cancelamentos e erros transitórios.
          }
        }),
      Promise.resolve()
    )
  }

  if ('requestIdleCallback' in window) {
    prefetchTimer = window.requestIdleCallback(run, { timeout: 350 })
  } else {
    prefetchTimer = setTimeout(run, 60)
  }
}

export function cancelAllPrefetches(): void {
  cancelPrefetchTasks()
}

export function clearPageCache(): void {
  cacheEpoch++
  cancelPrefetchTasks()
  for (const job of inflight.values()) {
    job.cancel()
  }
  inflight.clear()
  pinnedKeys.clear()
  for (const entry of pageCache.values()) {
    URL.revokeObjectURL(entry.url)
  }
  pageCache.clear()
}

export function getCachedPageKey(doc: PDFDocumentProxy, pageNumber: number, scale: number): string {
  return cacheKey(doc, pageNumber, scale)
}

// ---------------------------------------------------------------- Importação: páginas + capa

const COVER_WIDTH = 360

/** Conta as páginas e gera a capa (página 1) como JPEG redimensionado (~360px). */
export async function analyzePdf(file: Blob): Promise<PdfAnalysis> {
  const doc = await loadDocument(file)
  try {
    let cover: Blob | null = null
    let canvas: HTMLCanvasElement | null = null
    try {
      const page = await doc.getPage(1)
      const base = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: COVER_WIDTH / Math.max(1, base.width) })
      canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.floor(viewport.width))
      canvas.height = Math.max(1, Math.floor(viewport.height))
      const ctx = canvas.getContext('2d', { alpha: false })!
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvas, canvasContext: ctx, viewport }).promise
      cover = await new Promise<Blob | null>((r) => canvas?.toBlob(r, 'image/jpeg', 0.82))
    } catch {
      cover = null // sem capa, mas a edição continua legível
    } finally {
      releaseCanvas(canvas)
    }
    return { pages: doc.numPages, cover }
  } finally {
    await doc.destroy()
  }
}
