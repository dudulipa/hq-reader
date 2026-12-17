import type { FitMode, ReadingDirection } from '../types'

/** 100% no PDF.js = 96/72 (pontos PDF → pixels CSS). */
export const CSS_UNITS = 96 / 72

export interface PageSize {
  w: number
  h: number
}

/**
 * Agrupa páginas para exibição. Página dupla mantém a capa isolada:
 * [1], [2,3], [4,5], ... e a última sozinha se sobrar.
 */
export function buildSpreads(numPages: number, double: boolean): number[][] {
  if (numPages <= 0) return []
  if (!double) return Array.from({ length: numPages }, (_, i) => [i + 1])
  const spreads: number[][] = [[1]]
  for (let p = 2; p <= numPages; p += 2) spreads.push(p + 1 <= numPages ? [p, p + 1] : [p])
  return spreads
}

export function spreadIndexOf(spreads: number[][], page: number): number {
  const i = spreads.findIndex((s) => s.includes(page))
  return i < 0 ? 0 : i
}

/** Ordem visual (esquerda → direita na tela). No mangá a página seguinte fica à esquerda. */
export function visualOrder(spread: number[], direction: ReadingDirection): number[] {
  return direction === 'rtl' ? [...spread].reverse() : spread
}

/** Escala única para todas as páginas de um spread, conforme o modo de ajuste e o zoom. */
export function computeScale(
  sizes: PageSize[],
  container: PageSize,
  fit: FitMode,
  zoom: number,
  gap = 0
): number {
  if (sizes.length === 0 || container.w <= 0 || container.h <= 0) return 1
  const sumW = sizes.reduce((s, p) => s + p.w, 0)
  const maxH = Math.max(...sizes.map((p) => p.h))
  let base: number
  const byHeight = container.h / maxH
  const byWidth = (container.w - gap * (sizes.length - 1)) / sumW
  if (fit === 'contain') base = Math.min(byHeight, byWidth)
  else if (fit === 'height') base = byHeight
  else if (fit === 'width') base = byWidth
  else base = CSS_UNITS
  return Math.round(Math.max(0.05, base * zoom) * 1000) / 1000
}

export type ReaderAction =
  | 'next'
  | 'prev'
  | 'first'
  | 'last'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomReset'
  | 'fullscreen'
  | 'close'

/** Atalhos: ←/→ respeitam a direção (no mangá ← avança), Espaço avança, F tela cheia, +/- zoom. */
export function keyToAction(
  key: string,
  direction: ReadingDirection,
  opts: { shift?: boolean; ctrl?: boolean } = {}
): ReaderAction | null {
  switch (key) {
    case 'ArrowRight':
      return direction === 'ltr' ? 'next' : 'prev'
    case 'ArrowLeft':
      return direction === 'ltr' ? 'prev' : 'next'
    case ' ':
      return opts.shift ? 'prev' : 'next'
    case 'PageDown':
      return 'next'
    case 'PageUp':
      return 'prev'
    case 'Home':
      return 'first'
    case 'End':
      return 'last'
    case '+':
    case '=':
      return 'zoomIn'
    case '-':
    case '_':
      return 'zoomOut'
    case '0':
      return opts.ctrl ? 'zoomReset' : null
    case 'f':
    case 'F':
      return 'fullscreen'
    case 'Escape':
      return 'close'
    default:
      return null
  }
}

export const ZOOM_MIN = 0.25
export const ZOOM_MAX = 5
export const clampZoom = (z: number): number =>
  Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 100) / 100))
