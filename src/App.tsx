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

  if (!loaded) {
    return (
      <div className="flex h-full items-center justify-center">
        <span className="h-8 w-8 animate-spin rounded-full border-2 border-accent border-t-transparent" />
      </div>
    )
  }

  return (
    <>
      <div className={readerOpen ? 'hidden' : 'h-full'}>
        <LibraryView />
      </div>
      {readerOpen && <ReaderView />}
    </>
  )
}
