/**
 * The uploaded files a user chose to keep, in the browser's IndexedDB.
 *
 * The files themselves are kept, not what was parsed from them: the parsed form is several times
 * larger, and would go stale whenever the parser changes. They are kept in upload order, because
 * when two files hold the same tournament the first one wins.
 */

const DB_NAME = 'pokercraft-local'
const STORE = 'files'

/** Opening can hang rather than fail in some browsers, and the app must not wait on it forever. */
const OPEN_TIMEOUT_MS = 3000

interface SavedFile {
  name: string
  data: ArrayBuffer
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    const timer = setTimeout(
      () => reject(new Error('Opening the browser storage timed out')),
      OPEN_TIMEOUT_MS
    )
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { autoIncrement: true })
    request.onsuccess = () => {
      clearTimeout(timer)
      resolve(request.result)
    }
    request.onerror = () => {
      clearTimeout(timer)
      reject(request.error)
    }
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
export async function saveFiles(files: File[], replace: boolean): Promise<number> {
  // Read up front: a transaction closes itself as soon as it is left waiting for anything else.
  const records: SavedFile[] = await Promise.all(
    files.map(async file => ({ name: file.name, data: await file.arrayBuffer() }))
  )
  return withStore('readwrite', store => {
    if (replace) store.clear()
    for (const record of records) store.add(record)
    return store.count()
  })
}

export async function deleteSavedFiles(): Promise<void> {
  await withStore('readwrite', store => store.clear())
}
