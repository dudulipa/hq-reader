import { useEffect } from 'react'
import { LibraryView } from './components/LibraryView'
import { ReaderView } from './components/ReaderView'
import { useLibraryStore } from './store/useLibraryStore'
import { useReaderStore } from './store/useReaderStore'

export default function App() {
  const loaded = useLibraryStore((s) => s.loaded)
  const readerOpen = useReaderStore((s) => s.issue !== null)

  useEffect(() => {
    void useLibraryStore.getState().init()
  }, [])

  // Força #000000 no html, body e theme-color enquanto o leitor estiver aberto (OLED uniforme no iOS).
  useEffect(() => {
    const root = document.documentElement
    const themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    if (readerOpen) {
      root.classList.add('reader-oled')
      themeMeta?.setAttribute('content', '#000000')
    } else {
      root.classList.remove('reader-oled')
      themeMeta?.setAttribute('content', '#0A0A0C')
    }
    return () => {
      root.classList.remove('reader-oled')
      themeMeta?.setAttribute('content', '#0A0A0C')
    }
  }, [readerOpen])

  // Garante persistência imediata ao minimizar o app ou fechar a aba no iPhone/Safari.
  useEffect(() => {
    if (!readerOpen) return
    const flush = () => useReaderStore.getState().flushProgress()
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', flush)
    }
  }, [readerOpen])

  if (!loaded) {
    return (
      <div className="flex h-full items-center justify-center bg-[var(--bg-primary)]">
        <span className="h-7 w-7 animate-spin rounded-full border-2 border-[var(--accent)] border-t-transparent" />
      </div>
    )
  }

  return (
    <>
      <div className={readerOpen ? 'hidden' : 'h-full bg-[var(--bg-primary)]'}>
        <LibraryView />
      </div>
      {readerOpen && <ReaderView />}
    </>
  )
}
