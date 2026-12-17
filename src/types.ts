export type ViewMode = 'single' | 'double' | 'scroll'
/** contain = página inteira na tela (padrão no celular). */
export type FitMode = 'contain' | 'height' | 'width' | 'original'
export type ReadingDirection = 'ltr' | 'rtl'

export interface ReadingMode {
  view: ViewMode
  fit: FitMode
  direction: ReadingDirection
}

/** Uma edição (PDF) importada e guardada no aparelho. */
export interface Issue {
  id: string
  /** Nome original do arquivo. */
  fileName: string
  /** Título exibido (nome sem extensão). */
  title: string
  /** Série/coleção, deduzida do nome do arquivo e editável. */
  series: string
  size: number
  pages: number
  addedAt: number
}

export interface ReadingProgress {
  fileId: string
  currentPage: number
  totalPages: number
  lastReadAt: number
  readingMode: ReadingMode
  completed: boolean
}

export interface ImportResult {
  imported: Issue[]
  skipped: { name: string; reason: string }[]
}
