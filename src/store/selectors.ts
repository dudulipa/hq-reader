import { naturalCompare } from '../db/library'
import type { Issue, ReadingProgress } from '../types'

export type ProgressMap = Record<string, ReadingProgress>
export type LibraryFilter = 'all' | 'reading' | 'unread' | 'done'

export interface Series {
  name: string
  issues: Issue[]
  read: number
  /** Edição usada como capa da série (a primeira). */
  coverId: string
  lastReadAt: number
}

export const sortIssues = (issues: Issue[]): Issue[] =>
  [...issues].sort((a, b) => naturalCompare(a.title, b.title))

export function issueState(p: ReadingProgress | undefined): 'unread' | 'reading' | 'done' {
  if (!p) return 'unread'
  if (p.completed) return 'done'
  return p.currentPage > 1 ? 'reading' : 'unread'
}

export function filterIssues(issues: Issue[], progress: ProgressMap, query: string, filter: LibraryFilter): Issue[] {
  const q = query.trim().toLocaleLowerCase('pt-BR')
  return issues.filter((i) => {
    if (filter !== 'all' && issueState(progress[i.id]) !== filter) return false
    if (!q) return true
    return `${i.title} ${i.series}`.toLocaleLowerCase('pt-BR').includes(q)
  })
}

export function groupBySeries(issues: Issue[], progress: ProgressMap): Series[] {
  const map = new Map<string, Issue[]>()
  for (const i of issues) map.set(i.series, [...(map.get(i.series) ?? []), i])
  return [...map.entries()]
    .map(([name, list]) => {
      const sorted = sortIssues(list)
      return {
        name,
        issues: sorted,
        read: sorted.filter((i) => progress[i.id]?.completed).length,
        coverId: sorted[0].id,
        lastReadAt: Math.max(0, ...sorted.map((i) => progress[i.id]?.lastReadAt ?? 0))
      }
    })
    .sort((a, b) => naturalCompare(a.name, b.name))
}

/** Edições começadas e não terminadas, da leitura mais recente para a mais antiga. */
export function continueReading(issues: Issue[], progress: ProgressMap, limit = 12): Issue[] {
  return issues
    .filter((i) => issueState(progress[i.id]) === 'reading')
    .sort((a, b) => progress[b.id].lastReadAt - progress[a.id].lastReadAt)
    .slice(0, limit)
}

export type NextIssue = { issue: Issue; kind: 'start' | 'continue' | 'next' }

/**
 * "Próxima Edição" de uma série: continua a última lida se não terminou; senão, a próxima
 * não concluída depois dela; se nada foi lido, a primeira.
 */
export function findNextIssue(seriesIssues: Issue[], progress: ProgressMap): NextIssue | null {
  const list = sortIssues(seriesIssues)
  if (list.length === 0) return null
  let lastIdx = -1
  let lastAt = -1
  list.forEach((issue, i) => {
    const p = progress[issue.id]
    if (p && p.lastReadAt > lastAt) {
      lastAt = p.lastReadAt
      lastIdx = i
    }
  })
  if (lastIdx < 0) return { issue: list[0], kind: 'start' }
  if (!progress[list[lastIdx].id].completed) return { issue: list[lastIdx], kind: 'continue' }
  const next = list.slice(lastIdx + 1).find((i) => !progress[i.id]?.completed)
  return next ? { issue: next, kind: 'next' } : null
}

/** Edição seguinte na mesma série (ordem natural dos títulos). */
export function issueAfter(all: Issue[], current: Issue): Issue | null {
  const list = sortIssues(all.filter((i) => i.series === current.series))
  const idx = list.findIndex((i) => i.id === current.id)
  return idx >= 0 ? (list[idx + 1] ?? null) : null
}
