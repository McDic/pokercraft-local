/**
 * Keeping uploads in this browser between visits.
 *
 * Nothing is saved unless the user says so, and they are asked on the first upload after every page
 * load. The answer is deliberately not stored: on a shared computer, one person's answer must not
 * decide for the next.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { TranslationKey } from '../i18n'
import {
  countSavedFiles,
  deleteSavedFiles,
  loadSavedFiles,
  saveFiles,
} from '../storage/savedFiles'
import { reloadPage } from '../utils/reload'

/**
 * - `checking`: looking for saved files.
 * - `offer`: there are some, and the user has yet to choose between restoring and starting fresh.
 * - `restoring`: reading them.
 * - `ready`: uploads are open.
 * - `unavailable`: uploads are open, but this browser will not let us save anything.
 */
export type SavedFilesStatus = 'checking' | 'offer' | 'restoring' | 'ready' | 'unavailable'

/** What keeping an upload would do to the files saved before. */
export type KeepEffect = 'first' | 'add' | 'replace'

export interface UseSavedFilesReturn {
  status: SavedFilesStatus
  savedCount: number
  error: TranslationKey | null
  /** The user has to answer "keep these files?" before the next upload is processed. */
  mustAsk: boolean
  keepEffect: KeepEffect
  answer: (keep: boolean) => void
  /** The saved files, or null if they could not be read. */
  restore: () => Promise<File[] | null>
  startFresh: () => void
  /** Saves files that brought new data, if the user chose to keep their uploads. */
  save: (files: File[]) => void
  /** Deletes the saved files and returns the app to its empty state. */
  clear: () => Promise<void>
}

export function useSavedFiles(): UseSavedFilesReturn {
  const [status, setStatus] = useState<SavedFilesStatus>('checking')
  const [savedCount, setSavedCount] = useState(0)
  const [error, setError] = useState<TranslationKey | null>(null)
  const [answered, setAnswered] = useState(false)
  const [startedFresh, setStartedFresh] = useState(false)

  const keepRef = useRef(false)
  /** Set by "Start fresh" until the first successful save, which is the one that replaces. */
  const replaceRef = useRef(false)
  const restoredRef = useRef(new WeakSet<File>())
  /** Writes run one at a time: a replacing save must finish before a later one adds to it. */
  const writesRef = useRef<Promise<void>>(Promise.resolve())

  useEffect(() => {
    let cancelled = false
    countSavedFiles().then(
      count => {
        if (cancelled) return
        setSavedCount(count)
        setStatus(count > 0 ? 'offer' : 'ready')
      },
      reason => {
        console.warn('Browser storage is unavailable:', reason)
        if (!cancelled) setStatus('unavailable')
      }
    )
    return () => {
      cancelled = true
    }
  }, [])

  const answer = useCallback((keep: boolean) => {
    keepRef.current = keep
    setAnswered(true)
  }, [])

  const restore = useCallback(async () => {
    setStatus('restoring')
    setError(null)
    try {
      const files = await loadSavedFiles()
      for (const file of files) restoredRef.current.add(file)
      setStatus('ready')
      return files
    } catch (reason) {
      console.error('Reading the saved files failed:', reason)
      setError('storage.error.restore')
      setStatus('offer')
      return null
    }
  }, [])

  const startFresh = useCallback(() => {
    replaceRef.current = true
    setStartedFresh(true)
    setError(null)
    setStatus('ready')
  }, [])

  const save = useCallback((files: File[]) => {
    const unsaved = files.filter(file => !restoredRef.current.has(file))
    if (!keepRef.current || unsaved.length === 0) return
    writesRef.current = writesRef.current.then(async () => {
      try {
        const count = await saveFiles(unsaved, replaceRef.current)
        replaceRef.current = false
        setSavedCount(count)
        setError(null)
      } catch (reason) {
        console.error('Saving the files failed:', reason)
        setError('storage.error.save')
      }
    })
  }, [])

  const clear = useCallback(async () => {
    // An upload still being parsed must not be saved after the deletion below.
    const kept = keepRef.current
    keepRef.current = false
    await writesRef.current
    try {
      await deleteSavedFiles()
    } catch (reason) {
      // Without storage there was nothing to delete, and the loaded data can still be cleared.
      if (status !== 'unavailable') {
        console.error('Deleting the saved files failed:', reason)
        keepRef.current = kept
        setError('storage.error.clear')
        return
      }
    }
    // Reloading, rather than resetting state piece by piece, also stops every worker, so nothing
    // that was still running can bring the old data back.
    reloadPage()
  }, [status])

  return {
    status,
    savedCount,
    error,
    mustAsk: status === 'ready' && !answered,
    keepEffect: savedCount === 0 ? 'first' : startedFresh ? 'replace' : 'add',
    answer,
    restore,
    startFresh,
    save,
    clear,
  }
}
