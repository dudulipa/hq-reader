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

const GRID = 'grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-[repeat(auto-fill,minmax(140px,1fr))] sm:gap-x-5'

const isStandalone = (): boolean =>
  window.matchMedia?.('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true

// ---------------------------------------------------------------- Cartões

/**
 * Toque longo pelo próprio app: o Safari do iPhone não avisa o toque longo como o Android
 * (evento contextmenu), então sem isso o menu da edição só abria pelo botão ⋮.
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
      // Só cancela se o dedo andar de verdade (rolar a lista), não num tremidinho.
      onTouchMove: (e: TouchEvent) => {
        const p = start.current
        const t = e.touches[0]
        if (!p || !t || Math.hypot(t.clientX - p.x, t.clientY - p.y) > 10) cancel()
      },
      onTouchEnd: cancel,
      onTouchCancel: cancel
    },
    /** true se o toque foi longo (o menu já abriu e a edição não deve abrir). */
    consumeClick: (): boolean => {
      const was = fired.current
      fired.current = false
      return was
    }
  }
}

function ProgressBar({ value }: { value: number }) {
  return (
    <div className="h-1 overflow-hidden rounded bg-white/10">
      <div className="h-full bg-accent" style={{ width: `${Math.round(value * 100)}%` }} />
    </div>
  )
}

function IssueCard({ issue, progress, onOpen, onMenu }: {
  issue: Issue
  progress?: ReadingProgress
  onOpen(): void
  onMenu(): void
}) {
  const reading = progress && !progress.completed && progress.currentPage > 1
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
        className="block w-full text-left active:opacity-80"
      >
        <div className="relative aspect-[2/3] overflow-hidden rounded-lg bg-panel-2 shadow-lg ring-1 ring-white/10">
          <Cover id={issue.id} title={issue.title} />
          {progress?.completed && (
            <span className="absolute left-1.5 top-1.5 flex items-center gap-0.5 rounded bg-emerald-600/90 px-1.5 py-0.5 text-[10px] font-semibold text-white">
              <Icon name="check" size={11} /> Lida
            </span>
          )}
          {reading && (
            <div className="absolute inset-x-0 bottom-0 h-1 bg-black/60">
              <div className="h-full bg-accent" style={{ width: `${(progress.currentPage / progress.totalPages) * 100}%` }} />
            </div>
          )}
        </div>
        <div className="mt-1.5 line-clamp-2 text-[13px] leading-snug text-neutral-200">{issue.title}</div>
        <div className="text-[11px] text-neutral-500">
          {reading ? `Pág. ${progress.currentPage} de ${progress.totalPages}` : `${issue.pages} págs.`}
        </div>
      </button>
      <button
        onClick={onMenu}
        aria-label="Opções"
        className="absolute right-1 top-1 rounded-full bg-black/55 p-1 text-white/90 backdrop-blur active:bg-black/80"
      >
        <Icon name="dots" size={16} />
      </button>
    </div>
  )
}

function SeriesCard({ series, onOpen }: { series: Series; onOpen(): void }) {
  const total = series.issues.length
  return (
    <button onClick={onOpen} className="block w-full text-left active:opacity-80">
      <div className="relative aspect-[2/3]">
        {total > 1 && <div className="absolute inset-0 translate-x-1 -translate-y-1 rounded-lg bg-panel-2 ring-1 ring-white/10" />}
        <div className="relative h-full overflow-hidden rounded-lg bg-panel-2 shadow-lg ring-1 ring-white/10">
          <Cover id={series.coverId} title={series.name} />
          <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[11px] font-semibold text-white">
            {total}
          </span>
        </div>
      </div>
      <div className="mt-1.5 line-clamp-2 text-[13px] font-medium leading-snug text-neutral-100">{series.name}</div>
      <div className="mt-1">
        <ProgressBar value={series.read / total} />
      </div>
      <div className="mt-0.5 text-[11px] text-neutral-500">
        {series.read} de {total} lidas
      </div>
    </button>
  )
}

// ---------------------------------------------------------------- Tela de importação (biblioteca vazia)

function ImportScreen({ onPick, children }: { onPick(): void; children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-col items-center justify-center px-6 py-[max(2rem,env(safe-area-inset-top))] text-center">
      <img src="./icons/icon-192.png" alt="" className="mb-5 h-20 w-20 rounded-2xl shadow-lg" />
      <h1 className="text-2xl font-bold tracking-tight text-white">HQ Reader</h1>
      <p className="mt-2 max-w-sm text-[15px] leading-relaxed text-neutral-400">
        Importe suas HQs e mangás em PDF. Eles ficam guardados só neste aparelho e abrem mesmo sem internet.
      </p>
      <button
        onClick={onPick}
        className="mt-8 inline-flex w-full max-w-xs items-center justify-center gap-2 rounded-2xl bg-accent px-6 py-4 text-lg font-semibold text-ink shadow-lg active:brightness-90"
      >
        <Icon name="upload" size={22} />
        Importar PDFs
      </button>
      <p className="mt-4 max-w-sm text-xs leading-relaxed text-neutral-500">
        Escolha um ou vários arquivos de Arquivos, Downloads, iCloud, Google Drive ou qualquer app de arquivos do celular.
      </p>
      {!isStandalone() && (
        <div className="mt-8 max-w-sm rounded-xl bg-white/5 p-4 text-left text-xs leading-relaxed text-neutral-400 ring-1 ring-white/10">
          <strong className="text-neutral-200">Instale na tela inicial</strong> para abrir como app e ler offline:
          <br />
          iPhone (Safari): <em>Compartilhar → Adicionar à Tela de Início</em>.
          <br />
          Android (Chrome): <em>menu ⋮ → Instalar app</em>.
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
  // O filtro escolhe quais séries aparecem, mas o "X de Y lidas" conta a série inteira.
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
  const next = useMemo(
    () => (lib.openSeries ? findNextIssue(lib.issues.filter((i) => i.series === lib.openSeries), lib.progress) : null),
    [lib.issues, lib.progress, lib.openSeries]
  )
  const continueList = useMemo(() => continueReading(lib.issues, lib.progress), [lib.issues, lib.progress])
  const allSeriesNames = useMemo(() => [...new Set(lib.issues.map((i) => i.series))], [lib.issues])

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
        <div className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 mx-auto max-w-md rounded-xl bg-neutral-800 p-3 shadow-2xl ring-1 ring-white/10">
          <div className="flex items-center gap-2 text-sm text-neutral-100">
            <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-accent border-t-transparent" />
            Importando {Math.min(lib.importing.done + 1, lib.importing.total)} de {lib.importing.total}
          </div>
          <div className="mt-1 truncate text-xs text-neutral-400">{lib.importing.current}</div>
          <div className="mt-2">
            <ProgressBar value={lib.importing.done / lib.importing.total} />
          </div>
        </div>
      )}
      {lib.lastImport && (
        <div className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 mx-auto max-w-md rounded-xl bg-neutral-800 p-3 text-sm shadow-2xl ring-1 ring-white/10">
          <div className="flex items-start gap-2">
            <div className="flex-1 text-neutral-100">
              {lib.lastImport.imported.length > 0
                ? `${lib.lastImport.imported.length} ${lib.lastImport.imported.length === 1 ? 'edição importada' : 'edições importadas'}.`
                : 'Nenhuma edição importada.'}
              {lib.lastImport.skipped.length > 0 && (
                <ul className="mt-1 max-h-28 overflow-y-auto text-xs text-amber-200/90">
                  {lib.lastImport.skipped.map((s) => (
                    <li key={s.name} className="truncate">
                      {s.name}: {s.reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <button onClick={lib.dismissImport} aria-label="Fechar" className="text-neutral-400 active:text-white">
              <Icon name="x" size={18} />
            </button>
          </div>
        </div>
      )}
      {menuIssue && (
        <Sheet title={menuIssue.title} onClose={() => setMenuIssue(null)}>
          {lib.progress[menuIssue.id]?.completed ? (
            <SheetItem icon="undo" label="Marcar como não lida" onClick={() => (void lib.setCompleted(menuIssue.id, false), setMenuIssue(null))} />
          ) : (
            <SheetItem icon="check" label="Marcar como lida" onClick={() => (void lib.setCompleted(menuIssue.id, true), setMenuIssue(null))} />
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
    return <div className="flex h-full items-center justify-center p-6 text-center text-red-300">{lib.error}</div>
  }

  if (lib.issues.length === 0) {
    return (
      <div className="h-full overflow-y-auto" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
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
      className="flex h-full flex-col"
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      {fileInput}
      <header className="shrink-0 border-b border-white/10 bg-panel/95 px-3 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="flex h-14 items-center gap-1">
          {lib.openSeries ? (
            <>
              <button onClick={() => lib.setOpenSeries(null)} aria-label="Voltar" className="rounded-full p-2 active:bg-white/10">
                <Icon name="arrowLeft" size={22} />
              </button>
              <h1 className="min-w-0 flex-1 truncate text-lg font-semibold text-white">{lib.openSeries}</h1>
              <button
                aria-label="Renomear série"
                className="rounded-full p-2 text-neutral-300 active:bg-white/10"
                onClick={() => {
                  const name = window.prompt('Novo nome da série', lib.openSeries ?? '')
                  if (name && lib.openSeries) void lib.renameSeries(lib.openSeries, name)
                }}
              >
                <Icon name="pencil" size={20} />
              </button>
            </>
          ) : (
            <>
              <img src="./icons/icon-192.png" alt="" className="ml-1 h-8 w-8 rounded-lg" />
              <h1 className="ml-2 flex-1 text-lg font-bold tracking-tight text-white">HQ Reader</h1>
            </>
          )}
          <button
            aria-label="Buscar"
            onClick={() => {
              if (showSearch) lib.setQuery('')
              setSearchOpen(!showSearch)
            }}
            className={`rounded-full p-2 active:bg-white/10 ${showSearch ? 'text-accent' : 'text-neutral-300'}`}
          >
            <Icon name="search" size={21} />
          </button>
          <button
            onClick={pick}
            disabled={Boolean(lib.importing)}
            className="ml-1 inline-flex items-center gap-1.5 rounded-full bg-accent px-3.5 py-2 text-sm font-semibold text-ink active:brightness-90 disabled:opacity-50"
          >
            <Icon name="plus" size={17} />
            Importar
          </button>
        </div>
        {showSearch && (
          <div className="pb-2">
            <input
              autoFocus
              value={lib.query}
              onChange={(e) => lib.setQuery(e.target.value)}
              placeholder="Buscar título ou série…"
              className="w-full rounded-xl bg-white/5 px-4 py-2.5 text-[15px] outline-none ring-1 ring-white/10 placeholder:text-neutral-500 focus:ring-accent/60"
            />
          </div>
        )}
        {!lib.openSeries && (
          <div className="flex gap-1 pb-2">
            {(['series', 'all'] as const).map((t) => (
              <button
                key={t}
                onClick={() => lib.setTab(t)}
                className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm ${
                  lib.tab === t ? 'bg-white text-ink' : 'text-neutral-300 active:bg-white/10'
                }`}
              >
                <Icon name={t === 'series' ? 'layers' : 'grid'} size={15} />
                {t === 'series' ? 'Séries' : 'Todas as edições'}
              </button>
            ))}
          </div>
        )}
        <div className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-2.5">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              onClick={() => lib.setFilter(f.id)}
              className={`shrink-0 rounded-full px-3 py-1 text-xs ring-1 ${
                lib.filter === f.id ? 'bg-accent/15 text-accent ring-accent/50' : 'text-neutral-400 ring-white/15'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </header>

      <main className="flex-1 overflow-y-auto px-3 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-4 sm:px-6">
        {!lib.openSeries && !lib.query && lib.filter === 'all' && continueList.length > 0 && (
          <section className="mb-6">
            <h2 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-neutral-400">Continuar lendo</h2>
            <div className="-mx-3 flex gap-3 overflow-x-auto px-3 pb-1 sm:-mx-6 sm:px-6">
              {continueList.map((issue) => (
                <div key={issue.id} className="w-28 shrink-0">
                  <IssueCard
                    issue={issue}
                    progress={lib.progress[issue.id]}
                    onOpen={() => void openReader(issue)}
                    onMenu={() => setMenuIssue(issue)}
                  />
                </div>
              ))}
            </div>
          </section>
        )}

        {lib.openSeries && next && (
          <button
            onClick={() => void openReader(next.issue)}
            className="mb-5 flex w-full items-center gap-2 rounded-xl bg-accent px-4 py-3 text-left text-sm font-semibold text-ink active:brightness-90 sm:w-auto"
          >
            <Icon name={next.kind === 'next' ? 'skip' : 'play'} size={18} />
            <span className="shrink-0">
              {next.kind === 'continue' ? 'Continuar' : next.kind === 'next' ? 'Próxima Edição' : 'Começar a ler'}:
            </span>
            <span className="truncate font-normal">{next.issue.title}</span>
          </button>
        )}

        {filtered.length === 0 ? (
          <p className="mt-16 text-center text-sm text-neutral-500">Nada encontrado com esse filtro.</p>
        ) : lib.openSeries ? (
          <div className={GRID}>
            {seriesIssues.map((issue) => (
              <IssueCard
                key={issue.id}
                issue={issue}
                progress={lib.progress[issue.id]}
                onOpen={() => void openReader(issue)}
                onMenu={() => setMenuIssue(issue)}
              />
            ))}
          </div>
        ) : lib.tab === 'series' ? (
          <div className={GRID}>
            {series.map((s) => (
              <SeriesCard key={s.name} series={s} onOpen={() => lib.setOpenSeries(s.name)} />
            ))}
          </div>
        ) : (
          <div className={GRID}>
            {sortIssues(filtered).map((issue) => (
              <IssueCard
                key={issue.id}
                issue={issue}
                progress={lib.progress[issue.id]}
                onOpen={() => void openReader(issue)}
                onMenu={() => setMenuIssue(issue)}
              />
            ))}
          </div>
        )}

        {lib.storage && (
          <p className="mt-10 text-center text-[11px] text-neutral-600">
            {lib.issues.length} edições · {formatBytes(lib.storage.usage)} usados de ~{formatBytes(lib.storage.quota)} disponíveis
            {lib.storage.persisted ? ' · armazenamento protegido' : ''}
          </p>
        )}
      </main>

      {dragging && (
        <div className="pointer-events-none fixed inset-3 z-30 flex items-center justify-center rounded-2xl border-2 border-dashed border-accent bg-black/60 text-lg font-semibold text-accent">
          Solte os PDFs para importar
        </div>
      )}
      {overlays}
    </div>
  )
}
