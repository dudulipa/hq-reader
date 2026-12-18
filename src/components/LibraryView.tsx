import { useMemo, useRef, useState, type DragEvent, type ReactNode, type TouchEvent } from 'react'
import { useBackLayer } from '../hooks'
import {
  continueReading,
  filterIssues,
  findNextIssue,
  groupBySeries,
  sortIssues,
  type LibraryFilter,
  type Series
} from '../store/selectors'
import { useLibraryStore } from '../store/useLibraryStore'
import { useReaderStore } from '../store/useReaderStore'
import type { Issue, ReadingProgress } from '../types'
import { formatBytes } from '../util'
import { Cover, forgetCover } from './Cover'
import { Icon } from './Icon'
import { Sheet, SheetItem } from './Sheet'

const FILTERS: { id: LibraryFilter; label: string }[] = [
  { id: 'all', label: 'Todas' },
  { id: 'reading', label: 'Lendo' },
  { id: 'unread', label: 'Não lidas' },
  { id: 'done', label: 'Lidas' }
]

const GRID =
  'grid grid-cols-3 gap-x-3 gap-y-[18px] sm:grid-cols-[repeat(auto-fill,minmax(136px,1fr))] sm:gap-x-4 sm:gap-y-5'

const isStandalone = (): boolean =>
  window.matchMedia?.('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true

// ---------------------------------------------------------------- Utilitários de toque

/**
 * Toque longo próprio: o Safari do iOS não dispara contextmenu confiavelmente em toque longo.
 */
function useLongPress(onLongPress: () => void, ms = 500) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const fired = useRef(false)
  const start = useRef<{ x: number; y: number } | null>(null)
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  return {
    handlers: {
      onTouchStart: (e: TouchEvent) => {
        cancel()
        fired.current = false
        if (e.touches.length !== 1) return
        start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }
        timer.current = setTimeout(() => {
          timer.current = null
          fired.current = true
          onLongPress()
        }, ms)
      },
      onTouchMove: (e: TouchEvent) => {
        const p = start.current
        const t = e.touches[0]
        if (!p || !t || Math.hypot(t.clientX - p.x, t.clientY - p.y) > 10) cancel()
      },
      onTouchEnd: cancel,
      onTouchCancel: cancel
    },
    consumeClick: (): boolean => {
      const was = fired.current
      fired.current = false
      return was
    }
  }
}

function ProgressBar({ value }: { value: number }) {
  const clamped = Math.max(0, Math.min(1, value))
  const pct = clamped > 0 ? Math.max(4, Math.round(clamped * 100)) : 0
  return (
    <div className="h-[3.5px] w-full overflow-hidden rounded-full bg-[var(--progress-rail)]">
      {pct > 0 && (
        <div
          className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300 motion-reduce:transition-none"
          style={{ width: `${pct}%` }}
        />
      )}
    </div>
  )
}

function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <div
      style={{ width: size, height: size }}
      className="flex shrink-0 items-center justify-center rounded-[8px] bg-[var(--accent)] text-[11px] font-black tracking-tight text-[#0A0A0C] shadow-sm"
      aria-hidden
    >
      HQ
    </div>
  )
}

// ---------------------------------------------------------------- Cartão compacto "Continuar lendo"

function ContinueReadingStrip({
  items,
  progress,
  onOpen
}: {
  items: Issue[]
  progress: Record<string, ReadingProgress>
  onOpen(issue: Issue): void
}) {
  const single = items.length === 1
  return (
    <section className="mb-5">
      <div className="mb-2 flex items-center justify-between px-4 sm:px-6">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-tertiary)]">
          Continuar lendo
        </h2>
      </div>
      <div
        className={
          single
            ? 'px-4 sm:px-6'
            : 'no-scrollbar flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-4 py-0.5 sm:px-6'
        }
      >
        {items.map((issue) => {
          const p = progress[issue.id]
          const total = Math.max(1, p?.totalPages || issue.pages || 1)
          const page = Math.min(total, Math.max(1, p?.currentPage ?? 1))
          const ratio = page / total
          return (
            <button
              key={issue.id}
              onClick={() => onOpen(issue)}
              className={`group flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[var(--bg-surface-1)] p-2.5 text-left transition-transform duration-150 active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 ${
                single ? 'w-full' : 'w-[84%] max-w-[310px] shrink-0 snap-start'
              }`}
            >
              <div className="relative h-[58px] w-[39px] shrink-0 overflow-hidden rounded-[6px] bg-[var(--bg-surface-2)]">
                <Cover id={issue.id} title={issue.title} priority />
                <div className="pointer-events-none absolute inset-0 rounded-[6px] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.12)]" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13.5px] font-semibold leading-snug text-[var(--text-primary)]">
                  {issue.title}
                </div>
                <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] tabular-nums text-[var(--text-secondary)]">
                  <span className="truncate">
                    Pág. {page} de {total}
                  </span>
                  <span className="shrink-0 font-medium text-[var(--accent)]">{Math.round(ratio * 100)}%</span>
                </div>
                <div className="mt-1.5">
                  <ProgressBar value={ratio} />
                </div>
              </div>
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                <Icon name="play" size={13} />
              </div>
            </button>
          )
        })}
      </div>
    </section>
  )
}

// ---------------------------------------------------------------- Cartões da grade

function IssueCard({
  issue,
  progress,
  onOpen,
  onMenu,
  priority = false
}: {
  issue: Issue
  progress?: ReadingProgress
  onOpen(): void
  onMenu(): void
  priority?: boolean
}) {
  const reading = Boolean(progress && !progress.completed && progress.currentPage > 1)
  const ratio = progress?.completed
    ? 1
    : reading && progress
      ? progress.currentPage / Math.max(1, progress.totalPages || issue.pages)
      : 0
  const longPress = useLongPress(onMenu)

  return (
    <div
      className="relative"
      onContextMenu={(e) => {
        e.preventDefault()
        onMenu()
      }}
      {...longPress.handlers}
    >
      <button
        onClick={() => {
          if (!longPress.consumeClick()) onOpen()
        }}
        className="block w-full text-left transition-transform duration-150 active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
      >
        <div className="relative aspect-[2/3] w-full overflow-hidden rounded-[10px] bg-[var(--bg-surface-2)]">
          <Cover id={issue.id} title={issue.title} priority={priority} />
          <div className="pointer-events-none absolute inset-0 rounded-[10px] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.10)]" />
          {progress?.completed && (
            <span className="absolute bottom-[6px] right-[6px] inline-flex items-center gap-0.5 rounded-full border border-white/15 bg-emerald-600/90 px-2 py-[2px] text-[10px] font-semibold leading-tight text-white backdrop-blur-sm">
              <Icon name="check" size={10} /> Lida
            </span>
          )}
        </div>
        <div className="mt-2 line-clamp-2 min-h-[32px] text-[12.5px] font-medium leading-[16px] text-[var(--text-primary)]">
          {issue.title}
        </div>
        <div className="mt-1.5">
          <ProgressBar value={ratio} />
        </div>
        <div className="mt-1 truncate text-[11px] tabular-nums leading-[14px] text-[var(--text-tertiary)]">
          {progress?.completed
            ? `${issue.pages} págs. · Lida`
            : reading && progress
              ? `Pág. ${progress.currentPage} de ${progress.totalPages}`
              : `${issue.pages} págs.`}
        </div>
      </button>

      {/* Alvo de toque confortável (44x44px) com botão visual discreto */}
      <button
        onClick={(e) => {
          e.stopPropagation()
          onMenu()
        }}
        aria-label={`Opções de ${issue.title}`}
        className="absolute -right-1 -top-1 flex h-11 w-11 items-start justify-end p-2"
      >
        <span className="flex h-6 w-6 items-center justify-center rounded-full border border-white/15 bg-[rgba(10,10,12,0.72)] text-white/90 backdrop-blur-[8px] active:bg-black/90">
          <Icon name="dots" size={13} />
        </span>
      </button>
    </div>
  )
}

function SeriesCard({ series, onOpen, priority = false }: { series: Series; onOpen(): void; priority?: boolean }) {
  const total = series.issues.length
  const ratio = total > 0 ? series.read / total : 0
  return (
    <button
      onClick={onOpen}
      className="block w-full text-left transition-transform duration-150 active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
    >
      <div className="relative aspect-[2/3] w-full">
        {total > 1 && (
          <div className="absolute -top-[3px] inset-x-[4px] h-full rounded-[10px] border border-white/[0.08] bg-[var(--bg-surface-2)]" />
        )}
        <div className="relative h-full w-full overflow-hidden rounded-[10px] bg-[var(--bg-surface-2)]">
          <Cover id={series.coverId} title={series.name} priority={priority} />
          <div className="pointer-events-none absolute inset-0 rounded-[10px] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.10)]" />
          <span className="absolute bottom-[6px] right-[6px] inline-flex min-w-[22px] items-center justify-center rounded-full border border-white/[0.16] bg-[rgba(10,10,12,0.78)] px-[7px] py-[2px] text-[11px] font-bold leading-tight tabular-nums text-white backdrop-blur-[8px]">
            {total}
          </span>
        </div>
      </div>
      <div className="mt-2 line-clamp-2 min-h-[32px] text-[12.5px] font-medium leading-[16px] text-[var(--text-primary)]">
        {series.name}
      </div>
      <div className="mt-1.5">
        <ProgressBar value={ratio} />
      </div>
      <div className="mt-1 truncate text-[11px] tabular-nums leading-[14px] text-[var(--text-tertiary)]">
        {series.read} de {total} lidas
      </div>
    </button>
  )
}

// ---------------------------------------------------------------- Tela de importação (biblioteca vazia)

function ImportScreen({ onPick, children }: { onPick(): void; children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-col items-center justify-center px-6 py-[max(2.5rem,env(safe-area-inset-top))] text-center">
      <BrandMark size={64} />
      <h1 className="mt-5 text-2xl font-bold tracking-tight text-[var(--text-primary)]">HQ Reader</h1>
      <p className="mt-2 max-w-xs text-[14.5px] leading-relaxed text-[var(--text-secondary)]">
        Importe suas HQs e mangás em PDF. Tudo fica salvo neste aparelho para ler offline.
      </p>
      <button
        onClick={onPick}
        className="mt-8 inline-flex min-h-12 w-full max-w-xs items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] px-6 py-3.5 text-[16px] font-semibold text-[#0A0A0C] shadow-lg transition-transform duration-150 active:scale-[0.98]"
      >
        <Icon name="upload" size={20} />
        Importar PDFs
      </button>
      <p className="mt-4 max-w-xs text-xs leading-relaxed text-[var(--text-tertiary)]">
        Selecione um ou vários arquivos de Arquivos, Downloads, iCloud ou Google Drive.
      </p>
      {!isStandalone() && (
        <div className="mt-8 max-w-xs rounded-xl border border-white/[0.08] bg-[var(--bg-surface-1)] p-4 text-left text-xs leading-relaxed text-[var(--text-secondary)]">
          <strong className="text-[var(--text-primary)]">Instale na tela inicial</strong> para abrir como app e ler offline:
          <br />
          iPhone (Safari): <em>Compartilhar → Adicionar à Tela de Início</em>.
        </div>
      )}
      {children}
    </div>
  )
}

// ---------------------------------------------------------------- Biblioteca

export function LibraryView() {
  const lib = useLibraryStore()
  const openReader = useReaderStore((s) => s.open)
  const inputRef = useRef<HTMLInputElement>(null)
  const [menuIssue, setMenuIssue] = useState<Issue | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [dragging, setDragging] = useState(false)

  useBackLayer(lib.openSeries !== null, () => lib.setOpenSeries(null))

  const pick = () => inputRef.current?.click()
  const filtered = useMemo(
    () => filterIssues(lib.issues, lib.progress, lib.query, lib.filter),
    [lib.issues, lib.progress, lib.query, lib.filter]
  )
  // O filtro escolhe quais séries aparecem, mas "X de Y lidas" conta a série inteira.
  const series = useMemo(() => {
    const names = new Set(filtered.map((i) => i.series))
    return groupBySeries(
      lib.issues.filter((i) => names.has(i.series)),
      lib.progress
    )
  }, [filtered, lib.issues, lib.progress])
  const seriesIssues = useMemo(
    () => (lib.openSeries ? sortIssues(filtered.filter((i) => i.series === lib.openSeries)) : []),
    [filtered, lib.openSeries]
  )
  const sortedFiltered = useMemo(() => sortIssues(filtered), [filtered])
  const next = useMemo(
    () => (lib.openSeries ? findNextIssue(lib.issues.filter((i) => i.series === lib.openSeries), lib.progress) : null),
    [lib.issues, lib.progress, lib.openSeries]
  )
  const continueList = useMemo(() => continueReading(lib.issues, lib.progress), [lib.issues, lib.progress])
  const allSeriesNames = useMemo(() => [...new Set(lib.issues.map((i) => i.series))], [lib.issues])

  // Calcula o tamanho REAL somando issue.size (no iOS Safari, navigator.storage.estimate()
  // frequentemente subnotifica Blobs no IndexedDB, exibindo apenas metadados/miniaturas).
  const totalIssuesBytes = useMemo(
    () => lib.issues.reduce((sum, item) => sum + (Number.isFinite(item.size) ? item.size : 0), 0),
    [lib.issues]
  )
  const displayBytes = totalIssuesBytes > 0 ? totalIssuesBytes : (lib.storage?.usage ?? 0)
  const issueCountLabel = `${lib.issues.length} ${lib.issues.length === 1 ? 'edição' : 'edições'}`

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    void lib.importFiles([...e.dataTransfer.files])
  }

  const fileInput = (
    <input
      ref={inputRef}
      type="file"
      accept="application/pdf,.pdf"
      multiple
      hidden
      onChange={(e) => {
        const files = [...(e.target.files ?? [])]
        e.target.value = ''
        void lib.importFiles(files)
      }}
    />
  )

  const overlays = (
    <>
      {lib.importing && (
        <div className="fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 mx-auto max-w-md rounded-2xl border border-white/10 bg-[var(--bg-surface-2)]/95 p-3.5 shadow-2xl backdrop-blur-md">
          <div className="flex items-center gap-2.5 text-sm font-medium tabular-nums text-[var(--text-primary)]">
            <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-[var(--accent)] border-t-transparent" />
            Importando {Math.min(lib.importing.done + 1, lib.importing.total)} de {lib.importing.total}
          </div>
          <div className="mt-1 truncate text-xs text-[var(--text-secondary)]">{lib.importing.current}</div>
          <div className="mt-2.5">
            <ProgressBar value={lib.importing.done / Math.max(1, lib.importing.total)} />
          </div>
        </div>
      )}
      {lib.lastImport && (
        <div className="fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 mx-auto max-w-md rounded-2xl border border-white/10 bg-[var(--bg-surface-2)]/95 p-3.5 text-sm shadow-2xl backdrop-blur-md">
          <div className="flex items-start gap-2.5">
            <div className="min-w-0 flex-1 text-[var(--text-primary)]">
              {lib.lastImport.imported.length > 0
                ? `${lib.lastImport.imported.length} ${lib.lastImport.imported.length === 1 ? 'edição importada' : 'edições importadas'}.`
                : 'Nenhuma edição importada.'}
              {lib.lastImport.skipped.length > 0 && (
                <ul className="mt-1.5 max-h-28 space-y-0.5 overflow-y-auto text-xs text-amber-200/90">
                  {lib.lastImport.skipped.map((s) => (
                    <li key={s.name} className="truncate">
                      {s.name}: {s.reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <button
              onClick={lib.dismissImport}
              aria-label="Fechar"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] active:bg-white/10"
            >
              <Icon name="x" size={17} />
            </button>
          </div>
        </div>
      )}
      {menuIssue && (
        <Sheet title={menuIssue.title} onClose={() => setMenuIssue(null)}>
          {lib.progress[menuIssue.id]?.completed ? (
            <SheetItem
              icon="undo"
              label="Marcar como não lida"
              onClick={() => (void lib.setCompleted(menuIssue.id, false), setMenuIssue(null))}
            />
          ) : (
            <SheetItem
              icon="check"
              label="Marcar como lida"
              onClick={() => (void lib.setCompleted(menuIssue.id, true), setMenuIssue(null))}
            />
          )}
          <SheetItem
            icon="layers"
            label={`Mover de série (${menuIssue.series})`}
            onClick={() => {
              const target = window.prompt(
                `Nome da série para esta edição.\nSéries existentes: ${allSeriesNames.slice(0, 15).join(', ')}`,
                menuIssue.series
              )
              if (target) void lib.moveToSeries(menuIssue.id, target)
              setMenuIssue(null)
            }}
          />
          <SheetItem
            icon="trash"
            danger
            label="Excluir do aparelho"
            onClick={() => {
              if (window.confirm(`Excluir "${menuIssue.title}" deste aparelho? O arquivo original não é afetado.`)) {
                forgetCover(menuIssue.id)
                void lib.removeIssue(menuIssue.id)
              }
              setMenuIssue(null)
            }}
          />
        </Sheet>
      )}
    </>
  )

  if (lib.error) {
    return (
      <div className="flex h-full items-center justify-center bg-[var(--bg-primary)] p-6 text-center text-sm text-red-300">
        {lib.error}
      </div>
    )
  }

  if (lib.issues.length === 0) {
    return (
      <div className="h-full overflow-y-auto bg-[var(--bg-primary)]" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
        <ImportScreen onPick={pick}>
          {fileInput}
          {overlays}
        </ImportScreen>
      </div>
    )
  }

  const showSearch = searchOpen || lib.query !== ''

  return (
    <div
      className="h-full overflow-y-auto overscroll-y-contain bg-[var(--bg-primary)]"
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      {fileInput}

      {/* Cabeçalho sticky translúcido com blur e Safe Area */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0A0A0C]/85 pt-[max(12px,env(safe-area-inset-top))] backdrop-blur-[16px]">
        {/* Linha 1: Top Bar compacta */}
        <div className="flex h-12 items-center gap-2 px-4 sm:px-6">
          {lib.openSeries ? (
            <>
              <button
                onClick={() => lib.setOpenSeries(null)}
                aria-label="Voltar"
                className="-ml-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--text-primary)] active:bg-white/10"
              >
                <Icon name="arrowLeft" size={21} />
              </button>
              <h1 className="min-w-0 flex-1 truncate text-[17px] font-semibold tracking-tight text-[var(--text-primary)]">
                {lib.openSeries}
              </h1>
              <button
                aria-label="Renomear série"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] active:bg-white/10"
                onClick={() => {
                  const name = window.prompt('Novo nome da série', lib.openSeries ?? '')
                  if (name && lib.openSeries) void lib.renameSeries(lib.openSeries, name)
                }}
              >
                <Icon name="pencil" size={18} />
              </button>
            </>
          ) : (
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <BrandMark size={28} />
              <h1 className="truncate text-[18px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
                HQ Reader
              </h1>
            </div>
          )}

          <button
            aria-label="Buscar"
            onClick={() => {
              if (showSearch) lib.setQuery('')
              setSearchOpen(!showSearch)
            }}
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors active:bg-white/10 ${
              showSearch ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'
            }`}
          >
            <Icon name={showSearch ? 'x' : 'search'} size={19} />
          </button>

          <button
            onClick={pick}
            disabled={Boolean(lib.importing)}
            className="inline-flex h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-[var(--accent)] px-3.5 text-[13px] font-semibold text-[#0A0A0C] transition-transform duration-150 active:scale-[0.96] disabled:opacity-50 motion-reduce:transition-none"
          >
            <Icon name="plus" size={15} />
            <span>Importar</span>
          </button>
        </div>

        {/* Barra de busca expansível */}
        {showSearch && (
          <div className="px-4 pb-2.5 pt-1 sm:px-6">
            <div className="relative flex items-center">
              <Icon
                name="search"
                size={15}
                className="pointer-events-none absolute left-3 text-[var(--text-tertiary)]"
              />
              <input
                autoFocus
                value={lib.query}
                onChange={(e) => lib.setQuery(e.target.value)}
                placeholder="Buscar título ou série…"
                className="h-10 w-full rounded-[10px] border border-white/[0.08] bg-[var(--bg-surface-1)] pl-9 pr-9 text-[14.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)] focus:border-[var(--accent)]/60"
              />
              {lib.query && (
                <button
                  onClick={() => lib.setQuery('')}
                  aria-label="Limpar busca"
                  className="absolute right-1 flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-tertiary)] active:bg-white/10"
                >
                  <Icon name="x" size={15} />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Linha 2: Segmented Control estilo iOS */}
        {!lib.openSeries && (
          <div className="px-4 pb-2 pt-1.5 sm:px-6">
            <div
              role="tablist"
              aria-label="Modo de visualização"
              className="grid grid-cols-2 rounded-[10px] border border-white/[0.06] bg-[var(--bg-segmented)] p-[3px]"
            >
              {(['series', 'all'] as const).map((t) => {
                const active = lib.tab === t
                return (
                  <button
                    key={t}
                    role="tab"
                    aria-selected={active}
                    onClick={() => lib.setTab(t)}
                    className={`flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-[7px] text-[13px] font-medium transition-all duration-150 motion-reduce:transition-none ${
                      active
                        ? 'bg-[var(--bg-segmented-active)] text-[var(--text-primary)] shadow-[0_1px_2px_rgba(0,0,0,0.4)]'
                        : 'text-[var(--text-secondary)] active:text-[var(--text-primary)]'
                    }`}
                  >
                    <Icon name={t === 'series' ? 'layers' : 'grid'} size={14} />
                    <span>{t === 'series' ? 'Séries' : 'Todas as edições'}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {/* Linha 3: Chips minimalistas de filtro com traço único limpo (sem ring/borda dupla) */}
        <div className="no-scrollbar flex items-center gap-2 overflow-x-auto px-4 pb-2.5 pt-1 sm:px-6">
          {FILTERS.map((f) => {
            const active = lib.filter === f.id
            return (
              <button
                key={f.id}
                onClick={() => lib.setFilter(f.id)}
                className={`inline-flex h-[32px] shrink-0 items-center justify-center whitespace-nowrap rounded-full border px-3.5 text-[12.5px] font-medium transition-colors duration-150 motion-reduce:transition-none ${
                  active
                    ? 'border-[#F5B400] bg-[rgba(245,180,0,0.14)] text-[#F5B400]'
                    : 'border-white/[0.12] bg-[var(--bg-surface-1)] text-[var(--text-secondary)] active:bg-[var(--bg-surface-2)]'
                }`}
              >
                {f.label}
              </button>
            )
          })}
        </div>
      </header>

      <main className="pb-[max(2.5rem,calc(env(safe-area-inset-bottom)+1.5rem))] pt-4">
        {!lib.openSeries && !lib.query && lib.filter === 'all' && continueList.length > 0 && (
          <ContinueReadingStrip
            items={continueList}
            progress={lib.progress}
            onOpen={(issue) => void openReader(issue)}
          />
        )}

        <div className="px-4 sm:px-6">
          {lib.openSeries && next && (
            <button
              onClick={() => void openReader(next.issue)}
              className="mb-5 flex min-h-12 w-full items-center gap-2.5 rounded-xl bg-[var(--accent)] px-4 py-3 text-left text-[13.5px] font-semibold text-[#0A0A0C] transition-transform duration-150 active:scale-[0.98] sm:w-auto"
            >
              <Icon name={next.kind === 'next' ? 'skip' : 'play'} size={16} />
              <span className="shrink-0">
                {next.kind === 'continue' ? 'Continuar' : next.kind === 'next' ? 'Próxima edição' : 'Começar'}:
              </span>
              <span className="min-w-0 truncate font-medium">{next.issue.title}</span>
            </button>
          )}

          {filtered.length === 0 ? (
            <p className="mt-16 text-center text-sm text-[var(--text-tertiary)]">
              Nada encontrado com esse filtro.
            </p>
          ) : lib.openSeries ? (
            <div className={GRID}>
              {seriesIssues.map((issue, idx) => (
                <IssueCard
                  key={issue.id}
                  issue={issue}
                  progress={lib.progress[issue.id]}
                  onOpen={() => void openReader(issue)}
                  onMenu={() => setMenuIssue(issue)}
                  priority={idx < 9}
                />
              ))}
            </div>
          ) : lib.tab === 'series' ? (
            <div className={GRID}>
              {series.map((s, idx) => (
                <SeriesCard
                  key={s.name}
                  series={s}
                  onOpen={() => lib.setOpenSeries(s.name)}
                  priority={idx < 9}
                />
              ))}
            </div>
          ) : (
            <div className={GRID}>
              {sortedFiltered.map((issue, idx) => (
                <IssueCard
                  key={issue.id}
                  issue={issue}
                  progress={lib.progress[issue.id]}
                  onOpen={() => void openReader(issue)}
                  onMenu={() => setMenuIssue(issue)}
                  priority={idx < 9}
                />
              ))}
            </div>
          )}

          <footer className="mt-10 flex justify-center pb-2">
            <p className="max-w-full rounded-full border border-white/[0.06] bg-[var(--bg-surface-1)]/80 px-4 py-1.5 text-center text-[11px] tabular-nums leading-relaxed text-[var(--text-tertiary)] [text-wrap:balance]">
              {issueCountLabel}
              {displayBytes > 0 ? ` · ${formatBytes(displayBytes)} usados` : ''}
              {lib.storage?.persisted ? ' · Armazenamento protegido' : ''}
            </p>
          </footer>
        </div>
      </main>

      {dragging && (
        <div className="pointer-events-none fixed inset-3 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-[var(--accent)] bg-black/75 text-base font-semibold text-[var(--accent)] backdrop-blur-sm">
          Solte os PDFs para importar
        </div>
      )}
      {overlays}
    </div>
  )
}
