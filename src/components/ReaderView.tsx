import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useBackLayer, useDebounced, useElementSize } from '../hooks'
import {
  buildSpreads,
  clampZoom,
  computeScale,
  keyToAction,
  spreadIndexOf,
  visualOrder,
  type PageSize
} from '../pdf/layout'
import {
  cancelAllPrefetches,
  clearPinnedPageKeys,
  getPageSize,
  prefetchPages,
  renderPage,
  setPinnedPageKeys,
  type RenderedPage
} from '../pdf/pdfRenderer'
import { useReaderStore } from '../store/useReaderStore'
import type { FitMode, ViewMode } from '../types'
import { fullscreenSupported, toggleFullscreen } from '../util'
import { Icon, type IconName } from './Icon'
import { Sheet } from './Sheet'

const PAD = 4
const ZOOM_THRESHOLD = 1.02

// ---------------------------------------------------------------- Página única / dupla (Blob URLs + janela virtualizada)

function PagedView({
  doc,
  size,
  containerRef,
  livePinchScaleRef,
  slotContentRef
}: {
  doc: PDFDocumentProxy
  size: PageSize
  containerRef: RefObject<HTMLDivElement | null>
  livePinchScaleRef: RefObject<number>
  slotContentRef: RefObject<HTMLDivElement | null>
}) {
  const { numPages, currentPage, view, fit, direction, zoom } = useReaderStore(
    useShallow((s) => ({
      numPages: s.numPages,
      currentPage: s.currentPage,
      view: s.view,
      fit: s.fit,
      direction: s.direction,
      zoom: s.zoom
    }))
  )
  const renderZoom = useDebounced(zoom, 180)
  const shownSpread = useRef<string | null>(null)
  const reqSeq = useRef(0)

  const [images, setImages] = useState<RenderedPage[]>([])
  const [shownZoom, setShownZoom] = useState(zoom)
  const [slowLoading, setSlowLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [retryNonce, setRetryNonce] = useState(0)

  const spreads = useMemo(() => buildSpreads(numPages, view === 'double'), [numPages, view])
  const idx = spreadIndexOf(spreads, currentPage)

  useEffect(() => {
    return () => {
      clearPinnedPageKeys()
      cancelAllPrefetches()
    }
  }, [])

  useEffect(() => {
    if (size.w <= 0 || !spreads[idx]) return
    const currentReq = ++reqSeq.current
    const controller = new AbortController()
    let cancelled = false
    let slowTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      if (!cancelled && currentReq === reqSeq.current) setSlowLoading(true)
    }, 150)

    // Cancela pré-carregamentos antigos imediatamente para priorizar a página atual.
    cancelAllPrefetches()
    setError(null)

    const avail = { w: Math.max(1, size.w - PAD * 2), h: Math.max(1, size.h - PAD * 2) }
    const scaleFor = async (pages: number[]): Promise<number> =>
      computeScale(await Promise.all(pages.map((n) => getPageSize(doc, n))), avail, fit, renderZoom)

    void (async () => {
      const pages = visualOrder(spreads[idx], direction)
      const scale = await scaleFor(pages)
      if (cancelled || currentReq !== reqSeq.current) return

      const rendered = await Promise.all(
        pages.map((n) => renderPage(doc, n, scale, { signal: controller.signal }))
      )
      if (cancelled || currentReq !== reqSeq.current) return

      // Garante decodificação assíncrona antes de trocar o frame para evitar piscar preto.
      await Promise.all(
        rendered.map((r) => {
          const img = new Image()
          img.decoding = 'async'
          img.src = r.url
          return img.decode().catch(() => undefined)
        })
      )
      if (cancelled || currentReq !== reqSeq.current) return

      if (slowTimer) {
        clearTimeout(slowTimer)
        slowTimer = null
      }
      setSlowLoading(false)
      setPinnedPageKeys(rendered.map((r) => r.key))
      setImages(rendered)
      setShownZoom(renderZoom)
      setError(null)

      const spreadKey = spreads[idx].join(',')
      if (shownSpread.current !== spreadKey) {
        shownSpread.current = spreadKey
        const el = containerRef.current
        if (el) el.scrollTo({ top: 0, left: direction === 'rtl' ? el.scrollWidth : 0 })
      }

      // Pré-carrega e pré-decodifica apenas vizinhos imediatos [próxima, anterior].
      const jobs: { page: number; scale: number }[] = []
      for (const sp of [spreads[idx + 1], spreads[idx - 1]]) {
        if (!sp) continue
        const sc = await scaleFor(sp)
        if (cancelled || currentReq !== reqSeq.current) return
        jobs.push(...sp.map((page) => ({ page, scale: sc })))
      }
      if (!cancelled && currentReq === reqSeq.current) prefetchPages(doc, jobs)
    })().catch((e: unknown) => {
      if (cancelled || currentReq !== reqSeq.current) return
      const name = (e as { name?: string } | null)?.name
      if (name === 'AbortError' || name === 'RenderingCancelledException') return
      if (slowTimer) {
        clearTimeout(slowTimer)
        slowTimer = null
      }
      setSlowLoading(false)
      setError(e instanceof Error ? e.message : 'Não foi possível carregar esta página.')
    })

    return () => {
      cancelled = true
      controller.abort()
      if (slowTimer) clearTimeout(slowTimer)
    }
  }, [doc, spreads, idx, direction, fit, renderZoom, size.w, size.h, containerRef, retryNonce])

  // Escala visual suave enquanto o usuário dá zoom (CSS) até o re-render nítido ficar pronto.
  const cssScale = zoom !== shownZoom ? zoom / shownZoom : livePinchScaleRef.current || 1
  const zoomStyle =
    cssScale !== 1
      ? { transform: `scale(${cssScale})`, transition: 'transform 100ms ease-out', transformOrigin: 'center center' }
      : undefined

  return (
    <div className="relative flex min-h-full w-max min-w-full items-center justify-center bg-black" style={{ padding: PAD }}>
      <div
        ref={slotContentRef}
        className="m-auto flex items-center justify-center"
        style={zoomStyle}
      >
        {images.map((img) => (
          <img
            key={img.key}
            src={img.url}
            alt=""
            draggable={false}
            decoding="async"
            style={{ width: img.width, height: img.height }}
            className="block max-w-none select-none bg-black"
          />
        ))}
      </div>

      {slowLoading && !error && (
        <div className="pointer-events-none fixed inset-0 z-10 flex items-center justify-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-black/75 backdrop-blur-md">
            <span className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--accent)] border-t-transparent" />
          </div>
        </div>
      )}

      {error && (
        <div className="fixed inset-x-6 top-1/2 z-20 mx-auto max-w-xs -translate-y-1/2 rounded-2xl border border-white/10 bg-[#141418]/95 p-5 text-center shadow-2xl backdrop-blur-md">
          <p className="text-sm font-medium text-[var(--text-primary)]">Erro ao exibir a página</p>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">{error}</p>
          <button
            onClick={(e) => {
              e.stopPropagation()
              setError(null)
              setRetryNonce((n) => n + 1)
            }}
            className="mt-4 inline-flex min-h-11 items-center justify-center rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[#0A0A0C] active:brightness-90"
          >
            Tentar novamente
          </button>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- Rolagem contínua (webtoon)

function ScrollPage({
  doc,
  n,
  base,
  avail,
  root
}: {
  doc: PDFDocumentProxy
  n: number
  base: PageSize
  avail: PageSize
  root: HTMLElement
}) {
  const { fit, zoom } = useReaderStore(useShallow((s) => ({ fit: s.fit, zoom: s.zoom })))
  const renderZoom = useDebounced(zoom, 180)
  const ref = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [real, setReal] = useState<PageSize | null>(null)
  const [rendered, setRendered] = useState<RenderedPage | null>(null)
  const [failed, setFailed] = useState(false)
  const [retryNonce, setRetryNonce] = useState(0)

  const scrollFit: FitMode = fit === 'contain' ? 'width' : fit
  const sz = real ?? base
  const scale = computeScale([sz], avail, scrollFit, zoom)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      root,
      rootMargin: '500px 0px'
    })
    io.observe(el)
    return () => io.disconnect()
  }, [root])

  useEffect(() => {
    if (!visible) {
      setRendered(null)
      setFailed(false)
      return
    }
    const controller = new AbortController()
    let cancelled = false
    setFailed(false)
    void (async () => {
      const pageSize = await getPageSize(doc, n)
      if (cancelled) return
      setReal(pageSize)
      const pageScale = computeScale([pageSize], avail, scrollFit, renderZoom)
      const page = await renderPage(doc, n, pageScale, { signal: controller.signal })
      if (!cancelled) setRendered(page)
    })().catch((e: unknown) => {
      if (cancelled) return
      const name = (e as { name?: string } | null)?.name
      if (name === 'AbortError' || name === 'RenderingCancelledException') return
      setFailed(true)
    })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [visible, doc, n, scrollFit, renderZoom, avail.w, avail.h, retryNonce])

  return (
    <div
      ref={ref}
      data-slot={n}
      className="relative shrink-0 overflow-hidden bg-black"
      style={{ width: Math.floor(sz.w * scale), height: Math.floor(sz.h * scale) }}
    >
      {rendered && (
        <img
          src={rendered.url}
          alt=""
          draggable={false}
          decoding="async"
          className="h-full w-full object-contain"
        />
      )}
      {failed && (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#141418] p-4 text-center">
          <span className="text-xs text-[var(--text-secondary)]">Falha ao carregar página {n}</span>
          <button
            onClick={(e) => {
              e.stopPropagation()
              setRetryNonce((v) => v + 1)
            }}
            className="min-h-11 rounded-lg bg-white/10 px-4 text-xs font-medium text-white active:bg-white/20"
          >
            Tentar novamente
          </button>
        </div>
      )}
    </div>
  )
}

function ScrollView({
  doc,
  size,
  containerRef
}: {
  doc: PDFDocumentProxy
  size: PageSize
  containerRef: RefObject<HTMLDivElement | null>
}) {
  const numPages = useReaderStore((s) => s.numPages)
  const jumpNonce = useReaderStore((s) => s.jumpNonce)
  const [base, setBase] = useState<PageSize | null>(null)
  const avail = useMemo(() => ({ w: size.w, h: size.h }), [size.w, size.h])

  useEffect(() => {
    void getPageSize(doc, 1).then(setBase).catch(() => undefined)
  }, [doc])

  const columnRef = useRef<HTMLDivElement>(null)
  const anchor = useRef<{ page: number; frac: number } | null>(null)

  const captureAnchor = (root: HTMLElement): number => {
    const mark = root.scrollTop + root.clientHeight * 0.4
    let page = 1
    let el: HTMLElement | null = null
    for (const slot of root.querySelectorAll<HTMLElement>('[data-slot]')) {
      if (slot.offsetTop <= mark) {
        page = Number(slot.dataset.slot)
        el = slot
      } else break
    }
    anchor.current = { page, frac: el && el.offsetHeight > 0 ? (mark - el.offsetTop) / el.offsetHeight : 0 }
    return page
  }

  useEffect(() => {
    if (!base) return
    const root = containerRef.current
    const page = useReaderStore.getState().currentPage
    root?.querySelector(`[data-slot="${page}"]`)?.scrollIntoView({ block: 'start' })
    if (root) captureAnchor(root)
  }, [jumpNonce, base, containerRef])

  useEffect(() => {
    const root = containerRef.current
    const column = columnRef.current
    if (!root || !column) return
    const ro = new ResizeObserver(() => {
      const a = anchor.current
      if (!a) return
      const el = root.querySelector<HTMLElement>(`[data-slot="${a.page}"]`)
      if (!el) return
      const top = el.offsetTop + a.frac * el.offsetHeight - root.clientHeight * 0.4
      if (Math.abs(root.scrollTop - top) > 1) root.scrollTop = top
    })
    ro.observe(column)
    return () => ro.disconnect()
  }, [base, containerRef])

  useEffect(() => {
    const root = containerRef.current
    if (!root || !base) return
    let frame = 0
    let endShown = false
    const onScroll = () => {
      const page = captureAnchor(root)
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const s = useReaderStore.getState()
        const fromBottom = root.scrollHeight - root.clientHeight - root.scrollTop
        if (fromBottom <= 4) {
          s.setVisiblePage(s.numPages)
          if (!endShown) {
            endShown = true
            s.reachEnd()
          }
          return
        }
        if (fromBottom > 200) endShown = false
        s.setVisiblePage(page)
      })
    }
    root.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      root.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [base, containerRef])

  if (!base || !containerRef.current) return null
  return (
    <div ref={columnRef} className="flex w-max min-w-full flex-col items-center gap-0.5 bg-black">
      {Array.from({ length: numPages }, (_, i) => (
        <ScrollPage key={i + 1} doc={doc} n={i + 1} base={base} avail={avail} root={containerRef.current!} />
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- Barras e ajustes

function Segmented<T extends string>({
  value,
  options,
  onChange
}: {
  value: T
  options: { id: T; label: string; icon?: IconName }[]
  onChange(v: T): void
}) {
  return (
    <div className="flex rounded-xl bg-[var(--bg-segmented)] p-1">
      {options.map((o) => (
        <button
          key={o.id}
          onClick={() => onChange(o.id)}
          className={`flex min-h-11 flex-1 flex-col items-center justify-center gap-1 rounded-[9px] px-1 py-2 text-[11px] font-medium transition-colors ${
            value === o.id
              ? 'bg-[var(--bg-segmented-active)] text-[var(--accent)] shadow-sm'
              : 'text-[var(--text-secondary)] active:bg-white/5'
          }`}
        >
          {o.icon && <Icon name={o.icon} size={17} />}
          <span>{o.label}</span>
        </button>
      ))}
    </div>
  )
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="px-3 py-2">
    <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">{label}</div>
    {children}
  </div>
)

function ReaderSettings({ onClose }: { onClose(): void }) {
  const r = useReaderStore()
  return (
    <Sheet title="Ajustes de leitura" onClose={onClose}>
      <Row label="Modo">
        <Segmented<ViewMode>
          value={r.view}
          onChange={r.setView}
          options={[
            { id: 'single', label: 'Única', icon: 'pageSingle' },
            { id: 'double', label: 'Dupla', icon: 'pageDouble' },
            { id: 'scroll', label: 'Rolagem', icon: 'pageScroll' }
          ]}
        />
      </Row>
      <Row label="Ajuste">
        <Segmented<FitMode>
          value={r.fit}
          onChange={r.setFit}
          options={[
            { id: 'contain', label: 'Inteira', icon: 'contain' },
            { id: 'height', label: 'Altura', icon: 'fitHeight' },
            { id: 'width', label: 'Largura', icon: 'fitWidth' },
            { id: 'original', label: '100%', icon: 'original' }
          ]}
        />
      </Row>
      <Row label="Direção">
        <Segmented
          value={r.direction}
          onChange={r.setDirection}
          options={[
            { id: 'ltr', label: 'HQ →' },
            { id: 'rtl', label: '← Mangá' }
          ]}
        />
      </Row>
      <Row label="Zoom (pinça ou duplo toque)">
        <div className="flex items-center gap-2">
          <button
            onClick={() => r.zoomBy(1 / 1.2)}
            className="flex min-h-11 min-w-11 items-center justify-center rounded-xl bg-white/[0.06] text-[var(--text-primary)] active:bg-white/15"
            aria-label="Diminuir zoom"
          >
            <Icon name="minus" />
          </button>
          <button
            onClick={() => r.setZoom(1)}
            className="min-h-11 flex-1 rounded-xl bg-white/[0.06] py-3 text-sm font-medium tabular-nums text-[var(--text-primary)] active:bg-white/15"
          >
            {Math.round(r.zoom * 100)}%
          </button>
          <button
            onClick={() => r.zoomBy(1.2)}
            className="flex min-h-11 min-w-11 items-center justify-center rounded-xl bg-white/[0.06] text-[var(--text-primary)] active:bg-white/15"
            aria-label="Aumentar zoom"
          >
            <Icon name="plus" />
          </button>
        </div>
      </Row>
      <div className="flex gap-2 px-3 pb-1 pt-2">
        {fullscreenSupported() && (
          <button
            onClick={toggleFullscreen}
            className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-white/[0.06] py-3 text-sm font-medium text-[var(--text-primary)] active:bg-white/15"
          >
            <Icon name="maximize" size={17} /> Tela cheia
          </button>
        )}
        <button
          onClick={() => {
            onClose()
            void r.openNextIssue()
          }}
          className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-white/[0.06] py-3 text-sm font-medium text-[var(--text-primary)] active:bg-white/15"
        >
          <Icon name="skip" size={17} /> Próxima edição
        </button>
      </div>
    </Sheet>
  )
}

function TopBar({ visible, onSettings }: { visible: boolean; onSettings(): void }) {
  const { issue, close, view, setView } = useReaderStore(
    useShallow((s) => ({ issue: s.issue, close: s.close, view: s.view, setView: s.setView }))
  )
  const modeLabel = view === 'single' ? 'Única' : view === 'double' ? 'Dupla' : 'Rolagem'
  const cycleMode = () => {
    const next: ViewMode = view === 'single' ? 'scroll' : view === 'scroll' ? 'double' : 'single'
    setView(next)
  }

  return (
    <div
      className={`fixed inset-x-0 top-0 z-20 border-b border-white/[0.08] bg-black/80 px-2 pb-2.5 pt-[max(10px,env(safe-area-inset-top))] backdrop-blur-xl transition-all duration-200 motion-reduce:transition-none ${
        visible ? 'translate-y-0 opacity-100' : 'pointer-events-none -translate-y-3 opacity-0'
      }`}
    >
      <div className="flex items-center gap-1">
        <button
          onClick={close}
          aria-label="Voltar à biblioteca"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--text-primary)] active:bg-white/10"
        >
          <Icon name="arrowLeft" size={22} />
        </button>
        <div className="min-w-0 flex-1 px-1">
          <div className="truncate text-[15px] font-semibold leading-tight text-[var(--text-primary)]">{issue?.title}</div>
          <div className="truncate text-[12px] text-[var(--text-secondary)]">{issue?.series}</div>
        </div>
        <button
          onClick={cycleMode}
          aria-label={`Modo: ${modeLabel}`}
          className="flex h-9 shrink-0 items-center rounded-full border border-white/12 bg-white/[0.06] px-2.5 text-[11px] font-medium text-[var(--text-secondary)] active:bg-white/15"
        >
          {modeLabel}
        </button>
        <button
          onClick={onSettings}
          aria-label="Ajustes de leitura"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--text-primary)] active:bg-white/10"
        >
          <Icon name="sliders" size={20} />
        </button>
      </div>
    </div>
  )
}

function BottomBar({ visible }: { visible: boolean }) {
  const r = useReaderStore(
    useShallow((s) => ({
      numPages: s.numPages,
      currentPage: s.currentPage,
      view: s.view,
      direction: s.direction,
      goTo: s.goTo,
      next: s.next,
      prev: s.prev
    }))
  )
  const [scrubPage, setScrubPage] = useState<number | null>(null)
  const draggingRef = useRef(false)

  if (!r.numPages) return null

  const activePage = scrubPage ?? r.currentPage
  let label = `Página ${activePage} de ${r.numPages}`
  if (r.view === 'double') {
    const spreads = buildSpreads(r.numPages, true)
    label = `Págs. ${spreads[spreadIndexOf(spreads, activePage)].join('–')} de ${r.numPages}`
  }

  const leftAction = r.direction === 'ltr' ? r.prev : r.next
  const rightAction = r.direction === 'ltr' ? r.next : r.prev

  const commitScrub = (val: number) => {
    draggingRef.current = false
    setScrubPage(null)
    if (val !== r.currentPage) r.goTo(val)
  }

  return (
    <div
      className={`fixed inset-x-0 bottom-0 z-20 border-t border-white/[0.08] bg-black/82 px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-2.5 backdrop-blur-xl transition-all duration-200 motion-reduce:transition-none ${
        visible ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-3 opacity-0'
      }`}
    >
      <div className="mb-1 text-center text-[12px] font-medium tabular-nums text-[var(--text-secondary)]">{label}</div>
      <div className="flex items-center gap-1.5">
        <button
          onClick={leftAction}
          aria-label="Página à esquerda"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--text-primary)] active:bg-white/10"
        >
          <Icon name="chevronRight" size={20} className="rotate-180" />
        </button>
        <input
          type="range"
          min={1}
          max={r.numPages}
          value={activePage}
          dir={r.direction}
          onInput={(e) => {
            const val = Number((e.target as HTMLInputElement).value)
            draggingRef.current = true
            setScrubPage(val)
          }}
          onChange={(e) => {
            const val = Number(e.target.value)
            setScrubPage(val)
            // Em navegação por teclado/acessibilidade, aplica imediatamente.
            if (!draggingRef.current) r.goTo(val)
          }}
          onPointerUp={(e) => commitScrub(Number((e.target as HTMLInputElement).value))}
          onTouchEnd={(e) => commitScrub(Number((e.target as HTMLInputElement).value))}
          onMouseUp={(e) => commitScrub(Number((e.target as HTMLInputElement).value))}
          onPointerCancel={() => {
            draggingRef.current = false
            setScrubPage(null)
          }}
          className="reader-scrubber h-10 flex-1"
          aria-label="Ir para página"
        />
        <button
          onClick={rightAction}
          aria-label="Página à direita"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--text-primary)] active:bg-white/10"
        >
          <Icon name="chevronRight" size={20} />
        </button>
      </div>
    </div>
  )
}

function EndOfIssue() {
  const { openNextIssue, close, goTo, prev } = useReaderStore()
  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center bg-black/80 p-6 backdrop-blur-sm"
      onClick={prev}
    >
      <div
        className="w-full max-w-xs rounded-2xl border border-white/[0.08] bg-[var(--bg-surface-1)] p-6 text-center shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-600/90 text-white">
          <Icon name="check" size={26} />
        </div>
        <h2 className="text-lg font-semibold text-[var(--text-primary)]">Fim da edição</h2>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">Marcada como lida.</p>
        <div className="mt-5 space-y-2">
          <button
            onClick={() => void openNextIssue()}
            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] py-3 font-semibold text-[#0A0A0C] active:brightness-90"
          >
            <Icon name="skip" size={16} /> Próxima edição
          </button>
          <button
            onClick={() => goTo(1)}
            className="min-h-11 w-full rounded-xl bg-white/[0.06] py-3 text-sm font-medium text-[var(--text-primary)] active:bg-white/15"
          >
            Reler do início
          </button>
          <button
            onClick={close}
            className="min-h-11 w-full rounded-xl py-3 text-sm text-[var(--text-secondary)] active:text-white"
          >
            Voltar à biblioteca
          </button>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Leitor principal

export function ReaderView() {
  const { doc, view, loading, error, notice, atEnd, chrome, close, dismissNotice } = useReaderStore(
    useShallow((s) => ({
      doc: s.doc,
      view: s.view,
      loading: s.loading,
      error: s.error,
      notice: s.notice,
      atEnd: s.atEnd,
      chrome: s.chrome,
      close: s.close,
      dismissNotice: s.dismissNotice
    }))
  )
  const containerRef = useRef<HTMLDivElement>(null)
  const slotContentRef = useRef<HTMLDivElement>(null)
  const livePinchScaleRef = useRef(1)
  const size = useElementSize(containerRef)
  const [settingsOpen, setSettingsOpen] = useState(false)

  // Botão/gesto Voltar do celular fecha o leitor.
  useBackLayer(true, close)

  // Teclado (desktop): ← → Espaço F + - Home End Esc
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t?.tagName === 'INPUT' && (t as HTMLInputElement).type !== 'range') return
      const s = useReaderStore.getState()
      const action = keyToAction(e.key, s.direction, { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey })
      if (!action) return
      if (s.view === 'scroll' && [' ', 'PageDown', 'PageUp'].includes(e.key)) return
      e.preventDefault()
      switch (action) {
        case 'next': return s.next()
        case 'prev': return s.prev()
        case 'first': return s.goTo(1)
        case 'last': return s.goTo(s.numPages)
        case 'zoomIn': return s.zoomBy(1.15)
        case 'zoomOut': return s.zoomBy(1 / 1.15)
        case 'zoomReset': return s.setZoom(1)
        case 'fullscreen': return toggleFullscreen()
        case 'close':
          if (document.fullscreenElement) void document.exitFullscreen()
          else s.close()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Gestos unificados: pinça suave (CSS transform), pan quando zoom > 1x, swipe, duplo toque e zonas de toque (25/50/25).
  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    let start: { x: number; y: number; t: number } | null = null
    let moved = false
    let pinch: { dist: number; startZoom: number; lastRatio: number } | null = null
    let lastPinchEndAt = 0
    let lastTap: { x: number; y: number; t: number } | null = null
    let singleTapTimer: ReturnType<typeof setTimeout> | null = null

    const distance = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)

    const clearPendingTap = () => {
      if (singleTapTimer) {
        clearTimeout(singleTapTimer)
        singleTapTimer = null
      }
    }

    const executeSingleTap = (clientX: number) => {
      const s = useReaderStore.getState()
      const rect = el.getBoundingClientRect()
      const x = (clientX - rect.left) / Math.max(1, rect.width)
      const isZoomed = s.zoom > ZOOM_THRESHOLD

      // Em modo rolagem ou enquanto ampliado (>1x), evita troca acidental de página nas bordas.
      if (s.view === 'scroll' || isZoomed) {
        s.toggleChrome()
        return
      }
      if (x > 0.25 && x < 0.75) {
        s.toggleChrome()
        return
      }
      const leftSide = x <= 0.25
      if (leftSide === (s.direction === 'ltr')) s.prev()
      else s.next()
    }

    const registerTap = (clientX: number, clientY: number) => {
      const now = Date.now()
      if (
        lastTap &&
        now - lastTap.t < 260 &&
        Math.hypot(clientX - lastTap.x, clientY - lastTap.y) < 32
      ) {
        // Duplo toque: alterna zoom 1x ↔ 2x sem disparar troca de página ou HUD.
        clearPendingTap()
        lastTap = null
        const s = useReaderStore.getState()
        if (s.view !== 'scroll') {
          s.setZoom(s.zoom > ZOOM_THRESHOLD ? 1 : 2)
        }
        return
      }
      lastTap = { x: clientX, y: clientY, t: now }
      clearPendingTap()
      singleTapTimer = setTimeout(() => {
        singleTapTimer = null
        lastTap = null
        executeSingleTap(clientX)
      }, 220)
    }

    const onStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        clearPendingTap()
        lastTap = null
        start = null
        pinch = {
          dist: Math.max(1, distance(e.touches)),
          startZoom: useReaderStore.getState().zoom,
          lastRatio: 1
        }
      } else if (e.touches.length === 1 && !pinch) {
        start = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() }
        moved = false
      }
    }

    const onMove = (e: TouchEvent) => {
      if (pinch && e.touches.length === 2) {
        e.preventDefault()
        const rawRatio = distance(e.touches) / pinch.dist
        const nextZoom = clampZoom(pinch.startZoom * rawRatio)
        const clampedRatio = nextZoom / pinch.startZoom
        pinch.lastRatio = clampedRatio
        livePinchScaleRef.current = clampedRatio
        if (slotContentRef.current) {
          slotContentRef.current.style.transition = 'none'
          slotContentRef.current.style.transform = `scale(${clampedRatio})`
          slotContentRef.current.style.transformOrigin = 'center center'
        }
        return
      }
      if (start && e.touches.length === 1) {
        const dx = e.touches[0].clientX - start.x
        const dy = e.touches[0].clientY - start.y
        if (Math.hypot(dx, dy) > 10) moved = true
      }
    }

    const onEnd = (e: TouchEvent) => {
      if (pinch) {
        if (e.touches.length === 0) {
          const finalZoom = clampZoom(pinch.startZoom * pinch.lastRatio)
          pinch = null
          livePinchScaleRef.current = 1
          lastPinchEndAt = Date.now()
          if (slotContentRef.current) {
            slotContentRef.current.style.transform = ''
            slotContentRef.current.style.transition = ''
          }
          useReaderStore.getState().setZoom(finalZoom)
        }
        return
      }
      if (!start) return
      const t = e.changedTouches[0]
      const dx = t.clientX - start.x
      const dy = t.clientY - start.y
      const dt = Date.now() - start.t
      const wasTap = !moved && dt < 350
      start = null

      // Evita cliques fantasmas logo após terminar pinça.
      if (Date.now() - lastPinchEndAt < 250) return

      if (wasTap) {
        // Ignora toques que caíram dentro de botões/overlays.
        const target = e.target as HTMLElement | null
        if (target?.closest('button, input, [role="dialog"]')) return
        registerTap(t.clientX, t.clientY)
        return
      }

      const s = useReaderStore.getState()
      // Enquanto com zoom > 1x ou rolando horizontalmente, nunca dispara troca de página por arraste.
      if (s.view === 'scroll' || s.zoom > ZOOM_THRESHOLD) return
      if (el.scrollWidth > el.clientWidth + 2) return
      if (dt > 650 || Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return

      clearPendingTap()
      const forward = dx < 0 === (s.direction === 'ltr')
      if (forward) s.next()
      else s.prev()
    }

    const onCancel = () => {
      start = null
      if (pinch) {
        pinch = null
        livePinchScaleRef.current = 1
        if (slotContentRef.current) {
          slotContentRef.current.style.transform = ''
          slotContentRef.current.style.transition = ''
        }
      }
      clearPendingTap()
    }

    // Clique por mouse no desktop (não duplica em dispositivos touch).
    const onClick = (e: MouseEvent) => {
      if (Date.now() - lastPinchEndAt < 300) return
      if ('sourceCapabilities' in e && (e as MouseEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } }).sourceCapabilities?.firesTouchEvents) {
        return
      }
      // Em WebKit/iOS touch já foi tratado no touchend; evita duplo disparo.
      if (window.matchMedia?.('(pointer: coarse)').matches) return
      const target = e.target as HTMLElement | null
      if (target?.closest('button, input, [role="dialog"]')) return
      executeSingleTap(e.clientX)
    }

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      useReaderStore.getState().zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1)
    }

    const blockGesture = (e: Event) => e.preventDefault()

    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd, { passive: true })
    el.addEventListener('touchcancel', onCancel)
    el.addEventListener('click', onClick)
    el.addEventListener('wheel', onWheel, { passive: false })
    document.addEventListener('gesturestart', blockGesture)
    return () => {
      clearPendingTap()
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onCancel)
      el.removeEventListener('click', onClick)
      el.removeEventListener('wheel', onWheel)
      document.removeEventListener('gesturestart', blockGesture)
    }
  }, [])

  const hudVisible = chrome || loading || Boolean(error)

  return (
    <div className="reader-viewport fixed inset-0 w-full overflow-hidden bg-black overscroll-none">
      <div
        ref={containerRef}
        className="absolute inset-0 h-full w-full overflow-auto bg-black overscroll-none pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)] [touch-action:pan-x_pan-y]"
      >
        {loading && (
          <div className="flex h-full items-center justify-center gap-3 bg-black text-sm text-[var(--text-secondary)]">
            <span className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--accent)] border-t-transparent" />
            Abrindo edição…
          </div>
        )}
        {error && (
          <div className="flex h-full items-center justify-center bg-black p-6">
            <div className="max-w-sm rounded-2xl border border-red-500/30 bg-[#141418] p-6 text-center">
              <p className="text-sm text-red-200">{error}</p>
              <button
                onClick={close}
                className="mt-4 min-h-11 rounded-xl bg-white/10 px-5 py-2.5 text-sm font-medium text-white active:bg-white/20"
              >
                Voltar à biblioteca
              </button>
            </div>
          </div>
        )}
        {doc && !error && size.w > 0 && view !== 'scroll' && (
          <PagedView
            doc={doc}
            size={size}
            containerRef={containerRef}
            livePinchScaleRef={livePinchScaleRef}
            slotContentRef={slotContentRef}
          />
        )}
        {doc && !error && size.w > 0 && view === 'scroll' && (
          <ScrollView doc={doc} size={size} containerRef={containerRef} />
        )}
      </div>

      <TopBar visible={hudVisible} onSettings={() => setSettingsOpen(true)} />
      {!loading && !error && <BottomBar visible={chrome} />}
      {atEnd && <EndOfIssue />}
      {settingsOpen && <ReaderSettings onClose={() => setSettingsOpen(false)} />}
      {notice && (
        <div className="fixed inset-x-4 bottom-[max(6.5rem,calc(env(safe-area-inset-bottom)+5.5rem))] z-40 mx-auto flex max-w-sm items-center gap-3 rounded-xl border border-white/10 bg-[#1E1E24]/95 px-4 py-3 text-sm text-[var(--text-primary)] shadow-2xl backdrop-blur-md">
          <span className="flex-1">{notice}</span>
          <button
            onClick={dismissNotice}
            aria-label="Fechar"
            className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-secondary)] active:bg-white/10"
          >
            <Icon name="x" size={16} />
          </button>
        </div>
      )}
    </div>
  )
}
