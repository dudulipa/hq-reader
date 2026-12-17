import { describe, expect, it } from 'vitest'
import {
  buildSpreads,
  clampZoom,
  computeScale,
  CSS_UNITS,
  keyToAction,
  spreadIndexOf,
  visualOrder
} from '../src/pdf/layout'

describe('spreads', () => {
  it('página única', () => {
    expect(buildSpreads(3, false)).toEqual([[1], [2], [3]])
  })

  it('página dupla mantém a capa isolada', () => {
    expect(buildSpreads(6, true)).toEqual([[1], [2, 3], [4, 5], [6]])
    expect(buildSpreads(5, true)).toEqual([[1], [2, 3], [4, 5]])
  })

  it('localiza o spread da página', () => {
    const s = buildSpreads(6, true)
    expect(spreadIndexOf(s, 3)).toBe(1)
    expect(spreadIndexOf(s, 99)).toBe(0)
  })

  it('mangá inverte a ordem visual', () => {
    expect(visualOrder([2, 3], 'rtl')).toEqual([3, 2])
    expect(visualOrder([2, 3], 'ltr')).toEqual([2, 3])
  })
})

describe('escala', () => {
  const page = { w: 600, h: 900 }
  it('página inteira usa o menor entre altura e largura (tela de celular em pé)', () => {
    expect(computeScale([page], { w: 390, h: 800 }, 'contain', 1)).toBe(0.65)
  })
  it('ajusta à altura', () => {
    expect(computeScale([page], { w: 2000, h: 900 }, 'height', 1)).toBe(1)
  })
  it('ajusta à largura somando o spread', () => {
    expect(computeScale([page, page], { w: 1200, h: 100 }, 'width', 1)).toBe(1)
  })
  it('tamanho original = 96/72 vezes o zoom', () => {
    expect(computeScale([page], { w: 1, h: 1 }, 'original', 2)).toBeCloseTo(CSS_UNITS * 2, 2)
  })
  it('limita o zoom', () => {
    expect(clampZoom(100)).toBe(5)
    expect(clampZoom(0.01)).toBe(0.25)
  })
})

describe('atalhos de teclado', () => {
  it('setas seguem a direção de leitura', () => {
    expect(keyToAction('ArrowRight', 'ltr')).toBe('next')
    expect(keyToAction('ArrowLeft', 'rtl')).toBe('next')
    expect(keyToAction('ArrowRight', 'rtl')).toBe('prev')
  })
  it('espaço, F e zoom', () => {
    expect(keyToAction(' ', 'ltr')).toBe('next')
    expect(keyToAction(' ', 'ltr', { shift: true })).toBe('prev')
    expect(keyToAction('f', 'ltr')).toBe('fullscreen')
    expect(keyToAction('+', 'ltr')).toBe('zoomIn')
    expect(keyToAction('-', 'ltr')).toBe('zoomOut')
  })
})
