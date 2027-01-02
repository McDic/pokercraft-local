/**
 * Keeping uploads in this browser between visits.
 *
 * Nothing is saved unless the user says so, and they are asked on the first upload after every page
 * load. The answer is deliberately not stored: on a shared computer, one person's answer must not
 * decide for whoever opens the page next.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { TranslationKey } from '../i18n'
import {
  countSavedFiles,
  deleteSavedFiles,
  isStorageRefused,
  loadSavedFiles,
  saveFiles,
} from '../storage/savedFiles'
import { reloadPage } from '../utils/reload'

/**
 * - `checking`: looking for saved files.
 * - `offer`: there are some, and the user has yet to choose between restoring and starting fresh.
 * - `restoring`: reading them.
 * - `ready`: uploads are open.
 * - `unavailable`: uploads are open, but the browser's storage does not work, or not yet.
 */
export type SavedFilesStatus = 'checking' | 'offer' | 'restoring' | 'ready' | 'unavailable'

/** What keeping an upload would do to the files saved before. */
export type KeepEffect = 'first' | 'add' | 'replace'

/** Browser storage can hang rather than fail, and the app must not wait for it forever. */
const CHECK_LIMIT_MS = 3_000
const CLEAR_LIMIT_MS = 10_000
const RESTORE_LIMIT_MS = 30_000

function withDeadline<T>(work: Promise<T>, limitMs: number): Promise<T> {
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error(`No answer within ${limitMs} ms`)), limitMs)
    }),
  ])
}

export interface UseSavedFilesReturn {
  status: SavedFilesStatus
  savedCount: number
  /** This visit has saved files, so the saved ones are not only an earlier visit's. */
  savedThisVisit: boolean
  isClearing: boolean
  error: TranslationKey | null
  /** The user has to answer "keep these files?" before the next upload is processed. */
  mustAsk: boolean
  keepEffect: KeepEffect
  /** Brings `savedCount` up to date: another tab may have saved or deleted files. */
  recount: () => Promise<void>
  answer: (keep: boolean) => void
  /** The saved files; empty if there are none any more or they could not be read. */
  restore: () => Promise<File[]>
  startFresh: () => void
  /** Saves files that brought new data, if the user chose to keep their uploads. */
  save: (files: File[]) => void
  /** Deletes the saved files and returns the app to its empty state. */
  clear: () => Promise<void>
}

export function useSavedFiles(): UseSavedFilesReturn {
  const [status, setStatus] = useState<SavedFilesStatus>('checking')
  const [savedCount, setSavedCount] = useState(0)
  const [savedThisVisit, setSavedThisVisit] = useState(false)
  const [isClearing, setIsClearing] = useState(false)
  const [error, setError] = useState<TranslationKey | null>(null)
  const [answered, setAnswered] = useState(false)
  const [startedFresh, setStartedFresh] = useState(false)

  const keepRef = useRef(false)
  /** Set by "Start fresh" until the first successful save, which is the one that replaces. */
  const replaceRef = useRef(false)
  /**
   * Files to save that are not saved yet. A failed save leaves its files here for the next one:
   * uploading them again would not save them, because by then they bring no new data.
   */
  const unsavedRef = useRef<File[]>([])
  const clearedRef = useRef(false)
  /** Writes run one at a time: a replacing save must finish before a later one adds to it. */
  const writesRef = useRef<Promise<void>>(Promise.resolve())

  useEffect(() => {
    let cancelled = false
    // An answer that comes later than this still counts when it arrives.
    const timer = setTimeout(() => setStatus('unavailable'), CHECK_LIMIT_MS)
    countSavedFiles().then(
      count => {
        if (cancelled) return
        clearTimeout(timer)
        setSavedCount(count)
        setStatus(count > 0 ? 'offer' : 'ready')
      },
      reason => {
        if (cancelled) return
        clearTimeout(timer)
        console.warn('Browser storage is unavailable:', reason)
        setStatus('unavailable')
      }
    )
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [])

  const recount = useCallback(async () => {
    try {
      setSavedCount(await withDeadline(countSavedFiles(), CHECK_LIMIT_MS))
    } catch (reason) {
      // Not worth stopping an upload for. If storage is broken, saving will fail and say so.
      console.warn('Counting the saved files failed:', reason)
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
      const files = await withDeadline(loadSavedFiles(), RESTORE_LIMIT_MS)
      setSavedCount(files.length)
      if (files.length === 0) setError('storage.error.gone')
      setStatus('ready')
      return files
    } catch (reason) {
      console.error('Reading the saved files failed:', reason)
      setError('storage.error.restore')
      setStatus('offer')
      return []
    }
  }, [])

  const startFresh = useCallback(() => {
    replaceRef.current = true
    setStartedFresh(true)
    setError(null)
    setStatus('ready')
  }, [])

  const save = useCallback((files: File[]) => {
    if (!keepRef.current) return
    unsavedRef.current = [...unsavedRef.current, ...files]
    writesRef.current = writesRef.current.then(async () => {
      const batch = unsavedRef.current
      if (clearedRef.current || batch.length === 0) return
      try {
        const count = await saveFiles(batch, replaceRef.current)
        replaceRef.current = false
        unsavedRef.current = unsavedRef.current.slice(batch.length)
        setSavedCount(count)
        setSavedThisVisit(true)
        setError(null)
      } catch (reason) {
        console.error('Saving the files failed:', reason)
        setError('storage.error.save')
      }
    })
  }, [])

  const clear = useCallback(async () => {
    setIsClearing(true)
    setError(null)
    let gaveUp = false
    const deletion = writesRef.current.then(async () => {
      if (gaveUp) return
      await deleteSavedFiles()
      // Set here, and not after the wait below, so that a save queued behind this cannot start.
      clearedRef.current = !gaveUp
    })
    writesRef.current = deletion.catch(() => {})
    try {
      await withDeadline(deletion, CLEAR_LIMIT_MS)
    } catch (reason) {
      gaveUp = true
      const nothingSaved = isStorageRefused(reason) || (status === 'ready' && savedCount === 0)
      if (!nothingSaved) {
        console.error('Deleting the saved files failed:', reason)
        setError('storage.error.clear')
        setIsClearing(false)
        return
      }
    }
    // Reloading, rather than resetting state piece by piece, also stops every worker, so nothing
    // that was still running can bring the old data back.
    reloadPage()
  }, [status, savedCount])

  return {
    status,
    savedCount,
    savedThisVisit,
    isClearing,
    error,
    mustAsk: status === 'ready' && !answered,
    keepEffect: savedCount === 0 ? 'first' : startedFresh ? 'replace' : 'add',
    recount,
    answer,
    restore,
    startFresh,
    save,
    clear,
  }
}
