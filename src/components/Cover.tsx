import { useEffect, useRef, useState } from 'react'
import { getCover } from '../db/library'

const MAX_COVER_URLS = 150
const urls = new Map<string, Promise<string | null>>()

function touchCover(id: string, p: Promise<string | null>) {
  urls.delete(id)
  urls.set(id, p)
}

function evictOldCovers() {
  while (urls.size > MAX_COVER_URLS) {
    const oldest = urls.keys().next().value
    if (!oldest) break
    const p = urls.get(oldest)
    urls.delete(oldest)
    void p?.then((u) => u && URL.revokeObjectURL(u)).catch(() => undefined)
  }
}

function coverUrl(id: string): Promise<string | null> {
  let p = urls.get(id)
  if (p) {
    touchCover(id, p)
    return p
  }
  p = getCover(id)
    .then((blob) => (blob ? URL.createObjectURL(blob) : null))
    .catch(() => {
      urls.delete(id)
      return null
    })
  urls.set(id, p)
  evictOldCovers()
  return p
}

export function forgetCover(id: string): void {
  const p = urls.get(id)
  urls.delete(id)
  void p?.then((u) => u && URL.revokeObjectURL(u)).catch(() => undefined)
}

export function Cover({ id, title, priority = false }: { id: string; title: string; priority?: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [shouldLoad, setShouldLoad] = useState(priority)
  const [url, setUrl] = useState<string | null | undefined>(undefined)

  useEffect(() => {
    if (shouldLoad || priority) return
    const el = containerRef.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setShouldLoad(true)
      return
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setShouldLoad(true)
          io.disconnect()
        }
      },
      { rootMargin: '300px 0px' }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [shouldLoad, priority])

  useEffect(() => {
    if (!shouldLoad && !priority) return
    let alive = true
    void coverUrl(id).then((u) => {
      if (alive) setUrl(u)
    })
    return () => {
      alive = false
    }
  }, [id, shouldLoad, priority])

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden bg-[var(--bg-surface-2)]">
      {url ? (
        <img
          src={url}
          alt=""
          draggable={false}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          className="h-full w-full object-cover"
        />
      ) : (
        <div
          className={`flex h-full w-full items-center justify-center bg-gradient-to-br from-[#1E1E24] to-[#0E0E12] p-2 text-center text-[11px] leading-tight text-[var(--text-tertiary)] ${
            url === undefined ? 'animate-pulse motion-reduce:animate-none' : ''
          }`}
        >
          {url === null ? title : ''}
        </div>
      )}
    </div>
  )
}
