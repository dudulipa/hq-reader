import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import * as library from '../src/db/library'
import type { ReadingProgress } from '../src/types'

const pdfFile = (name: string, body = 'conteudo') => new File([`%PDF-1.4\n${body}`], name, { type: 'application/pdf' })
const analyzer: library.Analyzer = async () => ({ pages: 24, cover: new Blob(['jpg'], { type: 'image/jpeg' }) })

describe('importação para o IndexedDB', () => {
  it('importa PDFs, guarda arquivo e capa, e deduz a série', async () => {
    const progress: number[] = []
    const res = await library.importFiles([pdfFile('Batman 001.pdf'), pdfFile('Batman 002.pdf', 'outro')], analyzer, (d) =>
      progress.push(d)
    )
    expect(res.imported.map((i) => [i.title, i.series, i.pages])).toEqual([
      ['Batman 001', 'Batman', 24],
      ['Batman 002', 'Batman', 24]
    ])
    expect(progress.at(-1)).toBe(2)
    const id = res.imported[0].id
    const blob = await library.getPdf(id)
    expect(await blob!.text()).toContain('%PDF-1.4')
    expect(await (await library.getCover(id))!.text()).toBe('jpg')
  })

  it('ignora duplicados, não-PDFs e PDFs que falham na análise', async () => {
    const failing: library.Analyzer = async (f) => {
      if ((f as File).name.startsWith('Senha')) throw Object.assign(new Error('x'), { name: 'PasswordException' })
      return analyzer(f)
    }
    const res = await library.importFiles(
      [pdfFile('Batman 001.pdf'), new File(['oi'], 'foto.pdf'), pdfFile('Senha.pdf', 'z'), pdfFile('Novo 1.pdf', 'n')],
      failing
    )
    expect(res.imported.map((i) => i.fileName)).toEqual(['Novo 1.pdf'])
    expect(res.skipped).toEqual([
      { name: 'Batman 001.pdf', reason: 'já está na biblioteca' },
      { name: 'foto.pdf', reason: 'não é um arquivo PDF' },
      { name: 'Senha.pdf', reason: 'PDF protegido por senha' }
    ])
  })

  it('arquivo que não pode ser lido é pulado, sem travar a importação', async () => {
    const bad = pdfFile('Nuvem 1.pdf', 'q')
    bad.slice = () =>
      ({
        arrayBuffer: () => Promise.reject(Object.assign(new Error('x'), { name: 'NotReadableError' }))
      }) as unknown as Blob
    const res = await library.importFiles([bad], analyzer)
    expect(res.imported).toEqual([])
    expect(res.skipped).toEqual([{ name: 'Nuvem 1.pdf', reason: 'não foi possível ler o arquivo' }])
  })

  it('progresso: concluída continua concluída ao reler, exceto com force', async () => {
    const [issue] = await library.listIssues()
    const p: ReadingProgress = {
      fileId: issue.id,
      currentPage: 24,
      totalPages: 24,
      lastReadAt: 1,
      completed: true,
      readingMode: { view: 'single', fit: 'contain', direction: 'ltr' }
    }
    await library.saveProgress(p)
    expect((await library.saveProgress({ ...p, currentPage: 2, completed: false })).completed).toBe(true)
    expect((await library.saveProgress({ ...p, currentPage: 1, completed: false }, true)).completed).toBe(false)
  })

  it('excluir remove edição, arquivo, capa e progresso', async () => {
    const [issue] = await library.listIssues()
    await library.deleteIssue(issue.id)
    expect((await library.listIssues()).some((i) => i.id === issue.id)).toBe(false)
    expect(await library.getPdf(issue.id)).toBeUndefined()
    expect(await library.getCover(issue.id)).toBeUndefined()
    expect(await library.getProgress(issue.id)).toBeUndefined()
  })
})
