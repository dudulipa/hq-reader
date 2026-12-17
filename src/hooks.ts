import { useEffect, useRef, useState, type RefObject } from 'react'

export function useElementSize(ref: RefObject<HTMLElement | null>, enabled = true): { w: number; h: number } {
  const [size, setSize] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el || !enabled) return
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setSize((s) =>
        Math.abs(s.w - width) < 1 && Math.abs(s.h - height) < 1 ? s : { w: Math.floor(width), h: Math.floor(height) }
      )
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref, enabled])
  return size
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

/**
 * Integra uma "camada" (série aberta, leitor) com o botão/gesto Voltar do celular:
 * enquanto ativa, existe uma entrada no histórico; Voltar chama onBack.
 */
export function useBackLayer(active: boolean, onBack: () => void): void {
  const onBackRef = useRef(onBack)
  onBackRef.current = onBack
  useEffect(() => {
    if (!active) return
    const token = Math.random().toString(36).slice(2)
    history.pushState({ layer: token }, '')
    let popped = false
    const onPop = () => {
      // Só reage se a entrada desta camada saiu do topo do histórico.
      if ((history.state as { layer?: string } | null)?.layer === token) return
      popped = true
      onBackRef.current()
    }
    window.addEventListener('popstate', onPop)
    return () => {
      window.removeEventListener('popstate', onPop)
      if (!popped && (history.state as { layer?: string } | null)?.layer === token) history.back()
    }
  }, [active])
}
