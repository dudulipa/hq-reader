/**
 * Wrapper mínimo de IndexedDB. Tudo fica só no aparelho:
 *  - issues:   metadados das edições
 *  - files:    o PDF (Blob), lido em fatias sob demanda
 *  - covers:   capa (JPEG) gerada na importação
 *  - progress: progresso de leitura por edição
 */
export type StoreName = 'issues' | 'files' | 'covers' | 'progress'

const DB_NAME = 'hq-reader'
const DB_VERSION = 1

let dbPromise: Promise<IDBDatabase> | null = null

export function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('issues')) db.createObjectStore('issues', { keyPath: 'id' })
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files')
      if (!db.objectStoreNames.contains('covers')) db.createObjectStore('covers')
      if (!db.objectStoreNames.contains('progress')) db.createObjectStore('progress', { keyPath: 'fileId' })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return dbPromise
}

export async function closeDb(): Promise<void> {
  if (dbPromise) (await dbPromise).close()
  dbPromise = null
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function completion(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('Transação cancelada.'))
  })
}

export async function get<T>(store: StoreName, key: IDBValidKey): Promise<T | undefined> {
  const db = await openDb()
  return request(db.transaction(store).objectStore(store).get(key)) as Promise<T | undefined>
}

export async function getAll<T>(store: StoreName): Promise<T[]> {
  const db = await openDb()
  return request(db.transaction(store).objectStore(store).getAll()) as Promise<T[]>
}

export interface PutEntry {
  store: StoreName
  value: unknown
  /** Só para stores sem keyPath (files, covers). */
  key?: IDBValidKey
}

/** Grava várias entradas numa única transação (tudo ou nada). */
export async function putMany(entries: PutEntry[]): Promise<void> {
  const db = await openDb()
  const tx = db.transaction([...new Set(entries.map((e) => e.store))], 'readwrite')
  for (const e of entries) {
    const store = tx.objectStore(e.store)
    if (e.key === undefined) store.put(e.value)
    else store.put(e.value, e.key)
  }
  await completion(tx)
}

/** Apaga a mesma chave em várias stores numa única transação. */
export async function deleteKey(stores: StoreName[], key: IDBValidKey): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(stores, 'readwrite')
  for (const s of stores) tx.objectStore(s).delete(key)
  await completion(tx)
}
