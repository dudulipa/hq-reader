import {
  getDocument,
  PDFDataRangeTransport,
  type PDFDocumentProxy
} from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PdfAnalysis } from '../db/library'
import type { PageSize } from './layout'

export const RANGE_CHUNK_SIZE = 65536
/** Limite de área de canvas do Safari no iPhone (~16,7 MP). Acima disso a página sai em branco. */
const MAX_CANVAS_PIXELS = 16_000_000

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
    map.set(pageNumber, p)
  }
  return p
}

// ---------------------------------------------------------------- Renderização + cache LRU

const MAX_CACHED_CANVASES = 8
const canvasCache = new Map<string, HTMLCanvasElement>()
const inflight = new Map<string, Promise<HTMLCanvasElement>>()
const docIds = new WeakMap<PDFDocumentProxy, number>()
let nextDocId = 1

function cacheKey(doc: PDFDocumentProxy, page: number, scale: number): string {
  let id = docIds.get(doc)
  if (!id) docIds.set(doc, (id = nextDocId++))
  return `${id}:${page}:${scale}:${window.devicePixelRatio || 1}`
}

/** Libera a memória do canvas (o Safari só devolve quando o bitmap vai a zero). */
function release(canvas: HTMLCanvasElement): void {
  if (canvas.isConnected) return
  canvas.width = 0
  canvas.height = 0
}

/**
 * Renderiza em alta nitidez: o bitmap usa devicePixelRatio (limitado pela área máxima de
 * canvas do iPhone) e o tamanho CSS segue o viewport. Canvases prontos ficam em cache
 * para a virada de página ser instantânea.
 */
export function renderPage(doc: PDFDocumentProxy, pageNumber: number, scale: number): Promise<HTMLCanvasElement> {
  const key = cacheKey(doc, pageNumber, scale)
  const hit = canvasCache.get(key)
  if (hit && hit.width > 0) {
    canvasCache.delete(key)
    canvasCache.set(key, hit)
    return Promise.resolve(hit)
  }
  const running = inflight.get(key)
  if (running) return running

  const job = (async () => {
    const page = await doc.getPage(pageNumber)
    const viewport = page.getViewport({ scale })
    const area = viewport.width * viewport.height
    const outputScale = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_CANVAS_PIXELS / area))
    const canvas = document.createElement('canvas')
    canvas.width = Math.floor(viewport.width * outputScale)
    canvas.height = Math.floor(viewport.height * outputScale)
    canvas.style.width = `${Math.floor(viewport.width)}px`
    canvas.style.height = `${Math.floor(viewport.height)}px`
    canvas.dataset.page = String(pageNumber)
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw new Error('Canvas 2D indisponível.')
    await page.render({
      canvas,
      canvasContext: ctx,
      viewport,
      transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined
    }).promise
    canvasCache.set(key, canvas)
    while (canvasCache.size > MAX_CACHED_CANVASES) {
      const oldest = canvasCache.keys().next().value!
      release(canvasCache.get(oldest)!)
      canvasCache.delete(oldest)
    }
    return canvas
  })().finally(() => inflight.delete(key))

  inflight.set(key, job)
  return job
}

const idle = (fn: () => void): void => {
  if ('requestIdleCallback' in window) window.requestIdleCallback(fn, { timeout: 500 })
  else setTimeout(fn, 60)
}

/** Pré-renderiza páginas (N+1, N+2...) em segundo plano, uma de cada vez. */
export function prefetchPages(doc: PDFDocumentProxy, jobs: { page: number; scale: number }[]): void {
  idle(() => {
    void jobs.reduce<Promise<unknown>>(
      (chain, j) => chain.then(() => renderPage(doc, j.page, j.scale)).catch(() => undefined),
      Promise.resolve()
    )
  })
}

export function clearPageCache(): void {
  for (const c of canvasCache.values()) release(c)
  canvasCache.clear()
  inflight.clear()
}

// ---------------------------------------------------------------- Importação: páginas + capa

const COVER_WIDTH = 360

/** Conta as páginas e gera a capa (página 1) como JPEG. Falha para PDFs com senha/corrompidos. */
export async function analyzePdf(file: Blob): Promise<PdfAnalysis> {
  const doc = await loadDocument(file)
  try {
    let cover: Blob | null = null
    try {
      const page = await doc.getPage(1)
      const base = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: COVER_WIDTH / base.width })
      const canvas = document.createElement('canvas')
      canvas.width = Math.floor(viewport.width)
      canvas.height = Math.floor(viewport.height)
      const ctx = canvas.getContext('2d', { alpha: false })!
      await page.render({ canvas, canvasContext: ctx, viewport }).promise
      cover = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.82))
      release(canvas)
    } catch {
      cover = null // sem capa, mas a edição continua legível
    }
    return { pages: doc.numPages, cover }
  } finally {
    await doc.destroy()
  }
}
