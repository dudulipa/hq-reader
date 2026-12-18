import type { ImportResult, Issue, ReadingProgress } from '../types'
import { deleteKey, get, getAll, putMany, type PutEntry } from './db'

// ---------------------------------------------------------------- Nomes e séries

const collator = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' })
/** Ordem natural: "Vol 2" antes de "Vol 10". */
export const naturalCompare = (a: string, b: string): number => collator.compare(a, b)

export function titleFromFileName(name: string): string {
  return name
    .replace(/\.pdf$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const ISSUE_SUFFIX =
  /^(.*?)[\s\-–—_.,]*(?:#|n[º°o]\.?\s*|vol(?:ume)?\.?\s*|v\.?\s*|cap(?:[ií]tulo)?\.?\s*|ch(?:apter)?\.?\s*|ed(?:i[çc][ãa]o)?\.?\s*|issue\s*|parte\s*|part\s*)?\d+(?:[.,]\d+)?\s*$/i

/** Capítulo no fim do nome, com prefixo ("Cap. 040", "Ch 12", "c001"). */
const CHAPTER_END = /[\s\-–—_.,]+(?:cap(?:[ií]tulo)?|ch(?:apter)?|c)\.?\s*\d+(?:[.,]\d+)?$/i
/** Volume no fim do nome ("Vol. 05", "v01"). */
const VOLUME_END = /[\s\-–—_.,]+(?:vol(?:ume)?|v)\.?\s*\d+(?:[.,]\d+)?$/i

/**
 * Deduz a série pelo nome do arquivo removendo tags entre colchetes/parênteses e o número
 * final da edição: "Turma da Mônica 012 (2019) [Scan].pdf" → "Turma da Mônica".
 */
export function inferSeries(fileName: string): string {
  const base = titleFromFileName(fileName)
  const clean = base.replace(/\s*[[(][^\])]*[\])]\s*/g, ' ').replace(/\s+/g, ' ').trim() || base
  // Mangá com volume e capítulo ("Naruto Vol. 05 Cap. 040"): tira os dois para não virar uma série por volume.
  if (CHAPTER_END.test(clean)) {
    const rest = clean.replace(CHAPTER_END, '').replace(VOLUME_END, '').replace(/[\s\-–—_.,:]+$/, '').trim()
    if (rest) return rest
  }
  const m = ISSUE_SUFFIX.exec(clean)
  const series = (m && m[1].trim() ? m[1] : clean).replace(/[\s\-–—_.,:]+$/, '').trim()
  return series || clean
}

export function newId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 10)}`
  )
}

// ---------------------------------------------------------------- Importação

export async function looksLikePdf(file: Blob): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer())
  for (let i = 0; i + 4 < head.length; i++) {
    // "%PDF-"
    if (head[i] === 0x25 && head[i + 1] === 0x50 && head[i + 2] === 0x44 && head[i + 3] === 0x46 && head[i + 4] === 0x2d) {
      return true
    }
  }
  return false
}

export function describePdfError(e: unknown): string {
  const name = (e as { name?: string } | null)?.name
  if (name === 'PasswordException') return 'PDF protegido por senha'
  if (name === 'InvalidPDFException') return 'PDF corrompido ou inválido'
  if (name === 'QuotaExceededError') return 'sem espaço disponível no aparelho'
  if (name === 'NotReadableError' || name === 'NotFoundError') return 'não foi possível ler o arquivo'
  return e instanceof Error ? e.message : String(e)
}

export interface PdfAnalysis {
  pages: number
  cover: Blob | null
}
/** Abre o PDF, conta páginas e gera a capa (injetado para os testes não dependerem do PDF.js). */
export type Analyzer = (file: Blob) => Promise<PdfAnalysis>

export async function importFiles(
  files: File[],
  analyze: Analyzer,
  onProgress?: (done: number, total: number, current: string) => void
): Promise<ImportResult> {
  const existing = await getAll<Issue>('issues')
  const seen = new Set(existing.map((i) => `${i.fileName}|${i.size}`))
  const result: ImportResult = { imported: [], skipped: [] }

  for (const [index, file] of files.entries()) {
    onProgress?.(index, files.length, file.name)
    const skip = (reason: string) => result.skipped.push({ name: file.name, reason })
    const dedupeKey = `${file.name}|${file.size}`
    if (seen.has(dedupeKey)) {
      skip('já está na biblioteca')
      continue
    }
    try {
      // Ler o arquivo pode falhar (ex.: arquivo da nuvem que não baixou): pula só ele.
      if (!(await looksLikePdf(file))) {
        skip('não é um arquivo PDF')
        continue
      }
      const analysis = await analyze(file)
      const issue: Issue = {
        id: newId(),
        fileName: file.name,
        title: titleFromFileName(file.name),
        series: inferSeries(file.name),
        size: file.size,
        pages: analysis.pages,
        addedAt: Date.now()
      }
      const entries: PutEntry[] = [
        { store: 'issues', value: issue },
        { store: 'files', value: file, key: issue.id }
      ]
      if (analysis.cover) entries.push({ store: 'covers', value: analysis.cover, key: issue.id })
      await putMany(entries)
      seen.add(dedupeKey)
      result.imported.push(issue)
    } catch (e) {
      skip(describePdfError(e))
    }
  }
  onProgress?.(files.length, files.length, '')
  return result
}

// ---------------------------------------------------------------- Consultas e edição

export const listIssues = (): Promise<Issue[]> => getAll<Issue>('issues')
export const getPdf = (id: string): Promise<Blob | undefined> => get<Blob>('files', id)
export const getCover = (id: string): Promise<Blob | undefined> => get<Blob>('covers', id)

export function deleteIssue(id: string): Promise<void> {
  return deleteKey(['issues', 'files', 'covers', 'progress'], id)
}

export function saveIssues(issues: Issue[]): Promise<void> {
  return putMany(issues.map((value) => ({ store: 'issues' as const, value })))
}

export const getProgress = (id: string): Promise<ReadingProgress | undefined> =>
  get<ReadingProgress>('progress', id)
export const getAllProgress = (): Promise<ReadingProgress[]> => getAll<ReadingProgress>('progress')

/** Uma edição concluída continua concluída ao ser relida, a menos que `force` seja usado. */
export async function saveProgress(p: ReadingProgress, force = false): Promise<ReadingProgress> {
  const prev = force ? undefined : await getProgress(p.fileId)
  const next = { ...p, completed: p.completed || Boolean(prev?.completed) }
  await putMany([{ store: 'progress', value: next }])
  return next
}
