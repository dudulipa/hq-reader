import { useEffect, useState } from 'react'
import { getCover } from '../db/library'

const urls = new Map<string, Promise<string | null>>()

function coverUrl(id: string): Promise<string | null> {
  let p = urls.get(id)
  if (!p) {
    p = getCover(id).then((blob) => (blob ? URL.createObjectURL(blob) : null))
    urls.set(id, p)
  }
  return p
}

export function forgetCover(id: string): void {
  void urls.get(id)?.then((u) => u && URL.revokeObjectURL(u))
  urls.delete(id)
}

export function Cover({ id, title }: { id: string; title: string }) {
  const [url, setUrl] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let alive = true
    void coverUrl(id).then((u) => alive && setUrl(u))
    return () => {
      alive = false
    }
  }, [id])

  if (url) return <img src={url} alt="" draggable={false} className="h-full w-full object-cover" />
  return (
    <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-panel-2 to-ink p-2 text-center text-[11px] leading-tight text-neutral-500">
      {url === null ? title : ''}
    </div>
  )
}
