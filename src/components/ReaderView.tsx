import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useBackLayer, useDebounced, useElementSize } from '../hooks'
import {
  buildSpreads,
  computeScale,
  keyToAction,
  spreadIndexOf,
  visualOrder,
  type PageSize
} from '../pdf/layout'
import { getPageSize, prefetchPages, renderPage } from '../pdf/pdfRenderer'
import { useReaderStore } from '../store/useReaderStore'
import type { FitMode, ViewMode } from '../types'
import { fullscreenSupported, toggleFullscreen } from '../util'
import { Icon, type IconName } from './Icon'
import { Sheet } from './Sheet'

const PAD = 6

/** Toque: terço esquerdo/direito vira a página (respeitando HQ/mangá), centro mostra as barras. */
function handleTap(e: MouseEvent) {
  const s = useReaderStore.getState()
  const x = e.clientX / window.innerWidth
  if (s.view === 'scroll' || (x > 0.3 && x < 0.7)) {
    s.toggleChrome()
    return
  }
  const leftSide = x <= 0.3
  if (leftSide === (s.direction === 'ltr')) s.prev()
  else s.next()
}

// ---------------------------------------------------------------- Página única / dupla

function PagedView({ doc, size, containerRef }: {
  doc: PDFDocumentProxy
  size: PageSize
  containerRef: RefObject<HTMLDivElement | null>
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
  const slotRef = useRef<HTMLDivElement>(null)
  /** Spread mostrado por último: ao trocar de página, a tela volta para o começo dela. */
  const shownSpread = useRef<string | null>(null)
  const renderZoom = useDebounced(zoom, 160)
  const [shownZoom, setShownZoom] = useState(zoom)
  const [error, setError] = useState<string | null>(null)
  const spreads = useMemo(() => buildSpreads(numPages, view === 'double'), [numPages, view])
  const idx = spreadIndexOf(spreads, currentPage)

  useEffect(() => {
    if (size.w <= 0 || !spreads[idx]) return
    let cancelled = false
    const avail = { w: size.w - PAD * 2, h: size.h - PAD * 2 }
    const scaleFor = async (pages: number[]): Promise<number> =>
      computeScale(await Promise.all(pages.map((n) => getPageSize(doc, n))), avail, fit, renderZoom)

    void (async () => {
      const pages = visualOrder(spreads[idx], direction)
      const scale = await scaleFor(pages)
      const canvases = await Promise.all(pages.map((n) => renderPage(doc, n, scale)))
      if (cancelled || !slotRef.current) return
      // Uma página liberada da memória no meio do caminho sairia em branco: desenha de novo.
      for (const [i, c] of canvases.entries()) {
        if (c.width === 0) canvases[i] = await renderPage(doc, pages[i], scale)
      }
      if (cancelled || !slotRef.current) return
      slotRef.current.replaceChildren(...canvases)
      const spreadKey = spreads[idx].join(',')
      if (shownSpread.current !== spreadKey) {
        shownSpread.current = spreadKey
        const el = containerRef.current
        // Página nova começa do topo (no mangá, pela direita), e não onde a anterior parou.
        if (el) el.scrollTo({ top: 0, left: direction === 'rtl' ? el.scrollWidth : 0 })
      }
      setShownZoom(renderZoom)
      setError(null)
      // Pré-carrega N+1 e N+2 (e a anterior) para virar a página sem espera.
      const jobs: { page: number; scale: number }[] = []
      for (const sp of [spreads[idx + 1], spreads[idx + 2], spreads[idx - 1]]) {
        if (!sp) continue
        const sc = await scaleFor(sp)
        jobs.push(...sp.map((page) => ({ page, scale: sc })))
      }
      if (!cancelled) prefetchPages(doc, jobs)
    })().catch((e: unknown) => {
      if (!cancelled) setError(e instanceof Error ? e.message : String(e))
    })
    return () => {
      cancelled = true
    }
  }, [doc, spreads, idx, direction, fit, renderZoom, size.w, size.h, containerRef])

  // Zoom suave: escala por CSS até a nova renderização ficar pronta.
  const zoomStyle =
    zoom !== shownZoom
      ? { transform: `scale(${zoom / shownZoom})`, transition: 'transform 100ms ease-out', transformOrigin: 'center center' }
      : undefined

  return (
    <div className="flex min-h-full w-max min-w-full" style={{ padding: PAD }} onClick={handleTap}>
      <div ref={slotRef} className="m-auto flex shadow-2xl shadow-black/60" style={zoomStyle} />
      {error && (
        <div className="absolute inset-x-4 top-20 mx-auto max-w-sm rounded bg-red-900/80 px-3 py-2 text-sm text-red-100">
          Erro ao desenhar a página: {error}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- Rolagem contínua (webtoon)

function ScrollPage({ doc, n, base, avail, root }: {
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
  const scrollFit: FitMode = fit === 'contain' ? 'width' : fit
  const sz = real ?? base
  const scale = computeScale([sz], avail, scrollFit, zoom)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      root,
      rootMargin: '1200px 0px'
    })
    io.observe(el)
    return () => io.disconnect()
  }, [root])

  useEffect(() => {
    // Fora da área visível: solta o canvas para economizar memória do celular.
    if (!visible) {
      ref.current?.replaceChildren()
      return
    }
    let cancelled = false
    void (async () => {
      const size = await getPageSize(doc, n)
      if (cancelled) return
      setReal(size)
      const pageScale = computeScale([size], avail, scrollFit, renderZoom)
      let canvas = await renderPage(doc, n, pageScale)
      if (canvas.width === 0) canvas = await renderPage(doc, n, pageScale)
      if (!cancelled && ref.current) ref.current.replaceChildren(canvas)
    })().catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [visible, doc, n, scrollFit, renderZoom, avail.w, avail.h])

  return (
    <div
      ref={ref}
      data-slot={n}
      className="shrink-0 overflow-hidden bg-white/[0.03] [&>canvas]:!h-full [&>canvas]:!w-full"
      style={{ width: Math.floor(sz.w * scale), height: Math.floor(sz.h * scale) }}
    />
  )
}

function ScrollView({ doc, size, containerRef }: {
  doc: PDFDocumentProxy
  size: PageSize
  containerRef: RefObject<HTMLDivElement | null>
}) {
  const numPages = useReaderStore((s) => s.numPages)
  const jumpNonce = useReaderStore((s) => s.jumpNonce)
  const [base, setBase] = useState<PageSize | null>(null)
  const avail = useMemo(() => ({ w: size.w, h: size.h }), [size.w, size.h])

  useEffect(() => {
    void getPageSize(doc, 1).then(setBase)
  }, [doc])

  const columnRef = useRef<HTMLDivElement>(null)
  /** Página no ponto de leitura (40% da altura) e quanto dela já passou: usado para não perder o lugar. */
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

  // Navegação explícita (slider, progresso salvo) → rola até a página.
  useEffect(() => {
    if (!base) return
    const root = containerRef.current
    const page = useReaderStore.getState().currentPage
    root?.querySelector(`[data-slot="${page}"]`)?.scrollIntoView({ block: 'start' })
    if (root) captureAnchor(root)
  }, [jumpNonce, base, containerRef])

  // Zoom, girar o celular ou páginas com tamanho diferente mudam a altura de tudo:
  // mantém a mesma página no ponto de leitura em vez de pular para outra.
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

  // Página atual = a que cruza 40% da altura visível. No fim da rolagem: última página e tela de fim.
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
    <div ref={columnRef} className="flex w-max min-w-full flex-col items-center gap-0.5" onClick={handleTap}>
      {Array.from({ length: numPages }, (_, i) => (
        <ScrollPage key={i + 1} doc={doc} n={i + 1} base={base} avail={avail} root={containerRef.current!} />
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- Barras e ajustes

function Segmented<T extends string>({ value, options, onChange }: {
  value: T
  options: { id: T; label: string; icon?: IconName }[]
  onChange(v: T): void
}) {
  return (
    <div className="flex rounded-xl bg-white/5 p-1">
      {options.map((o) => (
        <button
          key={o.id}
          onClick={() => onChange(o.id)}
          className={`flex flex-1 flex-col items-center gap-1 rounded-lg px-1 py-2 text-[11px] ${
            value === o.id ? 'bg-accent text-ink' : 'text-neutral-300 active:bg-white/10'
          }`}
        >
          {o.icon && <Icon name={o.icon} size={18} />}
          {o.label}
        </button>
      ))}
    </div>
  )
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="px-3 py-2">
    <div className="mb-1.5 text-xs font-medium uppercase tracking-wider text-neutral-500">{label}</div>
    {children}
  </div>
)

function ReaderSettings({ onClose }: { onClose(): void }) {
  const r = useReaderStore()
  return (
    <Sheet title="Leitura" onClose={onClose}>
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
      <Row label="Direção de leitura">
        <Segmented
          value={r.direction}
          onChange={r.setDirection}
          options={[
            { id: 'ltr', label: 'HQ  →' },
            { id: 'rtl', label: '←  Mangá' }
          ]}
        />
      </Row>
      <Row label="Zoom (ou pinça com dois dedos)">
        <div className="flex items-center gap-2">
          <button onClick={() => r.zoomBy(1 / 1.2)} className="rounded-xl bg-white/5 p-3 active:bg-white/10" aria-label="Diminuir zoom">
            <Icon name="minus" />
          </button>
          <button onClick={() => r.setZoom(1)} className="flex-1 rounded-xl bg-white/5 py-3 text-sm tabular-nums active:bg-white/10">
            {Math.round(r.zoom * 100)}%
          </button>
          <button onClick={() => r.zoomBy(1.2)} className="rounded-xl bg-white/5 p-3 active:bg-white/10" aria-label="Aumentar zoom">
            <Icon name="plus" />
          </button>
        </div>
      </Row>
      <div className="flex gap-2 px-3 pb-1 pt-2">
        {fullscreenSupported() && (
          <button onClick={toggleFullscreen} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-white/5 py-3 text-sm active:bg-white/10">
            <Icon name="maximize" size={18} /> Tela cheia
          </button>
        )}
        <button
          onClick={() => {
            onClose()
            void r.openNextIssue()
          }}
          className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-white/5 py-3 text-sm active:bg-white/10"
        >
          <Icon name="skip" size={18} /> Próxima edição
        </button>
      </div>
    </Sheet>
  )
}

function TopBar({ onSettings }: { onSettings(): void }) {
  const { issue, close } = useReaderStore(useShallow((s) => ({ issue: s.issue, close: s.close })))
  return (
    <div className="absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/90 via-black/70 to-transparent px-2 pb-6 pt-[max(0.5rem,env(safe-area-inset-top))]">
      <div className="flex items-center gap-1">
        <button onClick={close} aria-label="Voltar à biblioteca" className="rounded-full p-2.5 active:bg-white/10">
          <Icon name="arrowLeft" size={22} />
        </button>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-semibold text-white">{issue?.title}</div>
          <div className="truncate text-xs text-neutral-400">{issue?.series}</div>
        </div>
        <button onClick={onSettings} aria-label="Ajustes de leitura" className="rounded-full p-2.5 active:bg-white/10">
          <Icon name="sliders" size={22} />
        </button>
      </div>
    </div>
  )
}

function BottomBar() {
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
  if (!r.numPages) return null
  let label = `${r.currentPage} / ${r.numPages}`
  if (r.view === 'double') {
    const spreads = buildSpreads(r.numPages, true)
    label = `${spreads[spreadIndexOf(spreads, r.currentPage)].join('–')} / ${r.numPages}`
  }
  const leftAction = r.direction === 'ltr' ? r.prev : r.next
  const rightAction = r.direction === 'ltr' ? r.next : r.prev
  return (
    <div className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/90 via-black/70 to-transparent px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-8">
      <div className="mb-1 text-center text-xs tabular-nums text-neutral-300">{label}</div>
      <div className="flex items-center gap-2">
        <button onClick={leftAction} aria-label="Página à esquerda" className="rounded-full p-2 active:bg-white/10">
          <Icon name="chevronRight" size={22} className="rotate-180" />
        </button>
        <input
          type="range"
          min={1}
          max={r.numPages}
          value={r.currentPage}
          dir={r.direction}
          onChange={(e) => r.goTo(Number(e.target.value))}
          className="h-8 flex-1 accent-amber-400"
          aria-label="Ir para página"
        />
        <button onClick={rightAction} aria-label="Página à direita" className="rounded-full p-2 active:bg-white/10">
          <Icon name="chevronRight" size={22} />
        </button>
      </div>
    </div>
  )
}

function EndOfIssue() {
  const { openNextIssue, close, goTo, prev } = useReaderStore()
  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/75 p-6 backdrop-blur-sm" onClick={prev}>
      <div className="w-full max-w-xs rounded-2xl bg-panel p-6 text-center shadow-2xl ring-1 ring-white/10" onClick={(e) => e.stopPropagation()}>
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-600 text-white">
          <Icon name="check" size={26} />
        </div>
        <h2 className="text-lg font-semibold text-white">Fim da edição</h2>
        <p className="mt-1 text-sm text-neutral-400">Marcada como lida.</p>
        <div className="mt-5 space-y-2">
          <button
            onClick={() => void openNextIssue()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-accent py-3 font-semibold text-ink active:brightness-90"
          >
            <Icon name="skip" size={16} /> Próxima Edição
          </button>
          <button onClick={() => goTo(1)} className="w-full rounded-xl bg-white/5 py-3 text-sm active:bg-white/10">
            Reler do início
          </button>
          <button onClick={close} className="w-full rounded-xl py-3 text-sm text-neutral-400 active:text-white">
            Voltar à biblioteca
          </button>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Leitor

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
  const size = useElementSize(containerRef)
  const [settingsOpen, setSettingsOpen] = useState(false)

  // Botão/gesto Voltar do celular fecha o leitor.
  useBackLayer(true, close)

  // Teclado (no computador): ← → Espaço F + - Home End Esc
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

  // Toque: deslizar vira a página, pinça com dois dedos dá zoom. Ctrl + roda no computador.
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    let start: { x: number; y: number; t: number } | null = null
    let pinch: { dist: number; zoom: number } | null = null
    const distance = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)

    const onStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        pinch = { dist: distance(e.touches), zoom: useReaderStore.getState().zoom }
        start = null
      } else if (e.touches.length === 1 && !pinch) {
        start = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() }
      }
    }
    const onMove = (e: TouchEvent) => {
      if (pinch && e.touches.length === 2) {
        e.preventDefault()
        useReaderStore.getState().setZoom((pinch.zoom * distance(e.touches)) / pinch.dist)
      }
    }
    const onEnd = (e: TouchEvent) => {
      if (pinch) {
        if (e.touches.length === 0) pinch = null
        return
      }
      if (!start) return
      const t = e.changedTouches[0]
      const dx = t.clientX - start.x
      const dy = t.clientY - start.y
      const dt = Date.now() - start.t
      start = null
      const s = useReaderStore.getState()
      if (s.view === 'scroll' || dt > 700 || Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return
      if (el.scrollWidth > el.clientWidth + 2) return // com zoom, o gesto horizontal move a página
      const forward = dx < 0 === (s.direction === 'ltr')
      if (forward) s.next()
      else s.prev()
    }
    const onCancel = () => {
      start = null
      pinch = null
    }
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      useReaderStore.getState().zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1)
    }
    // Safari: impede o zoom nativo da página inteira.
    const blockGesture = (e: Event) => e.preventDefault()

    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd, { passive: true })
    el.addEventListener('touchcancel', onCancel)
    el.addEventListener('wheel', onWheel, { passive: false })
    document.addEventListener('gesturestart', blockGesture)
    return () => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onCancel)
      el.removeEventListener('wheel', onWheel)
      document.removeEventListener('gesturestart', blockGesture)
    }
  }, [])

  return (
    <div className="fixed inset-0 bg-black">
      <div
        ref={containerRef}
        className="absolute inset-0 overflow-auto pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)] [touch-action:pan-x_pan-y]"
      >
        {loading && (
          <div className="flex h-full items-center justify-center gap-3 text-neutral-400">
            <span className="h-6 w-6 animate-spin rounded-full border-2 border-accent border-t-transparent" />
            Abrindo edição…
          </div>
        )}
        {error && (
          <div className="flex h-full items-center justify-center p-6">
            <div className="max-w-sm rounded-xl border border-red-500/30 bg-red-500/10 p-6 text-center">
              <p className="text-red-200">{error}</p>
              <button onClick={close} className="mt-4 rounded-xl bg-white/10 px-4 py-2.5 text-sm active:bg-white/15">
                Voltar à biblioteca
              </button>
            </div>
          </div>
        )}
        {doc && !error && size.w > 0 && view !== 'scroll' && <PagedView doc={doc} size={size} containerRef={containerRef} />}
        {doc && !error && size.w > 0 && view === 'scroll' && <ScrollView doc={doc} size={size} containerRef={containerRef} />}
      </div>

      {(chrome || loading || error) && <TopBar onSettings={() => setSettingsOpen(true)} />}
      {chrome && !loading && !error && <BottomBar />}
      {atEnd && <EndOfIssue />}
      {settingsOpen && <ReaderSettings onClose={() => setSettingsOpen(false)} />}
      {notice && (
        <div className="absolute inset-x-4 bottom-28 z-40 mx-auto flex max-w-sm items-center gap-3 rounded-xl bg-neutral-800 px-4 py-3 text-sm text-neutral-100 shadow-xl ring-1 ring-white/10">
          <span className="flex-1">{notice}</span>
          <button onClick={dismissNotice} aria-label="Fechar" className="text-neutral-400">
            <Icon name="x" size={16} />
          </button>
        </div>
      )}
    </div>
  )
}
