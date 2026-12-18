import { describe, expect, it } from 'vitest'
import { inferSeries, naturalCompare, titleFromFileName } from '../src/db/library'
import { continueReading, filterIssues, findNextIssue, groupBySeries, issueAfter } from '../src/store/selectors'
import type { Issue, ReadingProgress } from '../src/types'

describe('nomes e séries', () => {
  it.each([
    ['Turma da Mônica 012 (2019) [Scan].pdf', 'Turma da Mônica'],
    ['Batman_001.pdf', 'Batman'],
    ['X-Men #12.pdf', 'X-Men'],
    ['Naruto Vol. 3.pdf', 'Naruto'],
    ['One Piece - Cap 1045.pdf', 'One Piece'],
    ['Akira v01.pdf', 'Akira'],
    ['Watchmen.pdf', 'Watchmen'],
    ['2001.pdf', '2001'],
    ['Naruto Vol. 05 Cap. 040.pdf', 'Naruto'],
    ['Naruto v01 c001.pdf', 'Naruto'],
    ['One Piece - Vol 3 - Ch. 21.pdf', 'One Piece'],
    ['Batman v2 001.pdf', 'Batman v2'],
    ['Mac 2.pdf', 'Mac']
  ])('%s → %s', (file, series) => {
    expect(inferSeries(file)).toBe(series)
  })

  it('título sem extensão e sem underscores', () => {
    expect(titleFromFileName('Batman_001.PDF')).toBe('Batman 001')
  })

  it('ordem natural', () => {
    expect(['Vol 10', 'Vol 2', 'Vol 1'].sort(naturalCompare)).toEqual(['Vol 1', 'Vol 2', 'Vol 10'])
  })
})

const issue = (id: string, series = 'S'): Issue => ({
  id,
  fileName: `${series} ${id}.pdf`,
  title: `${series} ${id}`,
  series,
  size: 1,
  pages: 10,
  addedAt: 0
})
const prog = (fileId: string, lastReadAt: number, completed: boolean, currentPage = 5): ReadingProgress => ({
  fileId,
  currentPage,
  totalPages: 10,
  lastReadAt,
  completed,
  readingMode: { view: 'single', fit: 'contain', direction: 'ltr' }
})

describe('seleções da biblioteca', () => {
  const issues = [issue('10'), issue('2'), issue('1'), issue('1', 'Outra')]

  it('agrupa por série em ordem natural', () => {
    const groups = groupBySeries(issues, { '1': prog('1', 1, true) })
    expect(groups.map((g) => g.name)).toEqual(['Outra', 'S'])
    expect(groups[1].issues.map((i) => i.id)).toEqual(['1', '2', '10'])
    expect(groups[1].read).toBe(1)
  })

  it('filtra por estado e busca', () => {
    const p = { '2': prog('2', 1, false), '10': prog('10', 1, true) }
    expect(filterIssues(issues, p, '', 'reading').map((i) => i.id)).toEqual(['2'])
    expect(filterIssues(issues, p, '', 'done').map((i) => i.id)).toEqual(['10'])
    expect(filterIssues(issues, p, 'outra', 'all').map((i) => i.series)).toEqual(['Outra'])
  })

  it('continuar lendo ordena pela leitura mais recente', () => {
    const p = { '2': prog('2', 5, false), '10': prog('10', 9, false), '1': prog('1', 7, true) }
    expect(continueReading(issues, p).map((i) => i.id)).toEqual(['10', '2'])
  })

  it('edição seguinte na série', () => {
    expect(issueAfter(issues, issues[2])?.id).toBe('2')
    expect(issueAfter(issues, issues[0])).toBeNull()
  })
})

describe('próxima edição', () => {
  const list = [issue('1'), issue('2'), issue('3')]
  it('começa pela primeira quando nada foi lido', () => {
    expect(findNextIssue(list, {})).toMatchObject({ kind: 'start', issue: { id: '1' } })
  })
  it('continua a última lida não concluída', () => {
    expect(findNextIssue(list, { '2': prog('2', 5, false) })).toMatchObject({ kind: 'continue', issue: { id: '2' } })
  })
  it('vai para a próxima após concluir', () => {
    expect(findNextIssue(list, { '1': prog('1', 9, true) })).toMatchObject({ kind: 'next', issue: { id: '2' } })
  })
  it('nada quando a última foi concluída', () => {
    expect(findNextIssue(list, { '3': prog('3', 9, true) })).toBeNull()
  })
})
