/**
 * The uploaded files a user chose to keep, in the browser's IndexedDB.
 *
 * The files themselves are kept, not what was parsed from them: the parsed form is several times
 * larger, and would go stale whenever the parser changes. They are kept in upload order, because
 * when two files hold the same tournament the first one wins.
 */

const DB_NAME = 'pokercraft-local'
const STORE = 'files'

export interface SavedFile {
  name: string
  data: ArrayBuffer
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { autoIncrement: true })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

/** Runs `work` in one transaction: either all of it is stored, or none of it. */
async function withStore<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openDatabase()
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode)
      transaction.onabort = () => reject(transaction.error)
      try {
        const request = work(transaction.objectStore(STORE))
        transaction.oncomplete = () => resolve(request.result)
      } catch (error) {
        reject(error)
        transaction.abort()
      }
    })
  } finally {
    db.close()
  }
}

export function countSavedFiles(): Promise<number> {
  return withStore('readonly', store => store.count())
}

/** Every saved file, in the order they were uploaded. */
export async function loadSavedFiles(): Promise<File[]> {
  const saved: SavedFile[] = await withStore('readonly', store => store.getAll())
  return saved.map(({ name, data }) => new File([data], name))
}

/**
 * Saves `files` after the ones already there or, with `replace`, instead of them. Returns how many
 * files are saved now. If it fails, what was saved before is untouched.
 */
export function saveFiles(files: SavedFile[], replace: boolean): Promise<number> {
  return withStore('readwrite', store => {
    if (replace) store.clear()
    for (const file of files) store.add(file)
    return store.count()
  })
}

export async function deleteSavedFiles(): Promise<void> {
  await withStore('readwrite', store => store.clear())
}
