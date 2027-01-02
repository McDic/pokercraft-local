/**
 * React hook for managing the analysis Web Workers.
 *
 * Two workers, so parsing and the bankroll simulation run independently: after tournament results
 * are uploaded the bankroll sim runs on the analyze worker, and hand histories dropped in during it
 * are parsed on the parse worker at the same time (each worker has its own WASM instance) — the
 * hand-history charts and all-in equity then start without waiting for the sim to finish. Within a
 * worker, tasks that arrive while it is busy queue and post when it frees.
 */

import { useState, useCallback, useRef, useEffect } from 'react'
import type { TournamentSummary, HandHistory, LoadResult } from '../types'
import type {
  WorkerMessage,
  WorkerProgress,
  WorkerResult,
  BankrollWorkerResult,
} from '../workers/analysisWorker'
import i18n from '../i18n'
import type { TranslationKey } from '../i18n'

export interface AnalysisProgress {
  stage: WorkerProgress['stage']
  current: number
  total: number
  /** Rendered by the consumer with `t()`, so it follows a mid-analysis language switch. */
  messageKey: TranslationKey
  messageParams?: Record<string, string | number>
  percentage: number
}

export interface AnalysisState {
  /** Files are being read/parsed. The uploader blocks during this (short) phase. */
  isParsing: boolean
  /** The bankroll simulation is running. Runs on its own worker, so the uploader stays usable. */
  isAnalyzing: boolean
  /** Progress of the current parse — shown in the uploader. */
  parseProgress: AnalysisProgress | null
  /** Progress of the bankroll sim — shown in the tournament tab, like equity in the HH tab. */
  analyzeProgress: AnalysisProgress | null
  tournaments: TournamentSummary[]
  handHistories: HandHistory[]
  bankrollResults: BankrollWorkerResult[]
  errors: string[]
  wasmVersion: string
}

/**
 * The items of `newItems` whose ID is not in `existing`, each ID once. The first copy wins, so
 * uploading files together gives the same result as uploading them one by one in the same order.
 *
 * An ID identifies a result only within one player's files. Two players who entered the same
 * tournament have different results under one ID, and only the first is kept: the app shows one
 * player at a time.
 */
function withoutDuplicates<T extends { id: string | number }>(existing: T[], newItems: T[]): T[] {
  const seen = new Set(existing.map(item => item.id))
  return newItems.filter(item => {
    if (seen.has(item.id)) return false
    seen.add(item.id)
    return true
  })
}

/**
 * Merge tournaments, deduplicating by tournament ID and sorting by start time.
 * Returns `existing` itself when nothing new was added, so consumers can treat a
 * changed array identity as "the data really changed".
 */
export function mergeTournaments(
  existing: TournamentSummary[],
  newItems: TournamentSummary[]
): TournamentSummary[] {
  const uniqueNew = withoutDuplicates(existing, newItems)
  if (uniqueNew.length === 0) return existing
  return [...existing, ...uniqueNew].sort(
    (a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime()
  )
}

/**
 * Merge hand histories, deduplicating by hand ID and sorting by time.
 * Preserves the existing array's identity when nothing new was added.
 */
export function mergeHandHistories(
  existing: HandHistory[],
  newItems: HandHistory[]
): HandHistory[] {
  const uniqueNew = withoutDuplicates(existing, newItems)
  if (uniqueNew.length === 0) return existing
  return [...existing, ...uniqueNew].sort(
    (a, b) => new Date(a.datetime).getTime() - new Date(b.datetime).getTime()
  )
}

/** The files that brought at least one tournament or hand not loaded before, by an earlier file or upload. */
export function filesWithNewData(
  files: File[],
  parsed: LoadResult,
  existing: { tournaments: TournamentSummary[]; handHistories: HandHistory[] }
): File[] {
  const newTournaments = new Set(withoutDuplicates(existing.tournaments, parsed.tournaments))
  const newHands = new Set(withoutDuplicates(existing.handHistories, parsed.handHistories))
  let tournamentEnd = 0
  let handEnd = 0
  return files.filter((_, i) => {
    const counts = parsed.countsByFile[i]
    const tournaments = parsed.tournaments.slice(tournamentEnd, (tournamentEnd += counts.tournaments))
    const hands = parsed.handHistories.slice(handEnd, (handEnd += counts.handHistories))
    return tournaments.some(t => newTournaments.has(t)) || hands.some(h => newHands.has(h))
  })
}

export interface UseAnalysisWorkerReturn extends AnalysisState {
  /** Derived: any worker task in flight (parse or analyze). Kept for consumers that mean "busy". */
  isLoading: boolean
  parseFiles: (files: FileList | File[], allowFreerolls?: boolean) => void
  runAnalysis: () => void
}

const initialState: AnalysisState = {
  isParsing: false,
  isAnalyzing: false,
  parseProgress: null,
  analyzeProgress: null,
  tournaments: [],
  handHistories: [],
  bankrollResults: [],
  errors: [],
  wasmVersion: '',
}

const STARTING_PROGRESS = (messageKey: TranslationKey): AnalysisProgress => ({
  stage: 'init',
  current: 0,
  total: 1,
  messageKey,
  percentage: 0,
})

function toProgress(p: WorkerProgress): AnalysisProgress {
  return {
    stage: p.stage,
    current: p.current,
    total: p.total,
    messageKey: p.messageKey,
    messageParams: p.messageParams,
    percentage: p.total > 0 ? (p.current / p.total) * 100 : 0,
  }
}

function newWorker(): Worker {
  return new Worker(new URL('../workers/analysisWorker.ts', import.meta.url), { type: 'module' })
}

/** `onNewData` gets the uploaded files that brought new data, once they have been parsed. */
export function useAnalysisWorker(onNewData?: (files: File[]) => void): UseAnalysisWorkerReturn {
  const [state, setState] = useState<AnalysisState>(initialState)

  // Two independent workers. Each serializes its own tasks; the two run concurrently.
  const parseWorkerRef = useRef<Worker | null>(null)
  const analyzeWorkerRef = useRef<Worker | null>(null)

  // Parse worker: files that arrive mid-parse queue here and post when it frees.
  const parseBusyRef = useRef(false)
  const pendingFilesRef = useRef<File[]>([])
  const parsingFilesRef = useRef<File[]>([])
  const pendingAllowFreerollsRef = useRef(false)

  // Analyze worker: a re-analyze requested mid-run is collapsed to one pending flag and re-run
  // with the latest tournaments when the current sim finishes.
  const analyzeBusyRef = useRef(false)
  const reanalyzePendingRef = useRef(false)
  const tournamentsRef = useRef<TournamentSummary[]>([])

  // Everything loaded so far. Parse results are merged here rather than in a state updater, which
  // has to be pure and so could not report the files that brought new data.
  const loadedRef = useRef<{ tournaments: TournamentSummary[]; handHistories: HandHistory[] }>({
    tournaments: [],
    handHistories: [],
  })
  const onNewDataRef = useRef(onNewData)
  useEffect(() => {
    onNewDataRef.current = onNewData
  }, [onNewData])

  // The set a queued analyze posts — kept current with the merged state.
  useEffect(() => {
    tournamentsRef.current = state.tournaments
  }, [state.tournaments])

  // Both pumps close over only refs and `setState`, all of which are stable for the life of the
  // component, so there is nothing render-specific to capture and one binding serves forever.
  // These used to be reassigned into a ref on every render — the "latest ref" pattern — which is
  // a ref write during render, unsafe under concurrent rendering and flagged by react-hooks/refs.
  // The indirection bought nothing precisely because the closures were already render-invariant.
  const pumpParse = useCallback(() => {
    const worker = parseWorkerRef.current
    if (!worker || parseBusyRef.current || pendingFilesRef.current.length === 0) return
    const files = pendingFilesRef.current
    const allowFreerolls = pendingAllowFreerollsRef.current
    pendingFilesRef.current = []
    parsingFilesRef.current = files
    parseBusyRef.current = true
    setState(prev => ({
      ...prev,
      isParsing: true,
      parseProgress: STARTING_PROGRESS('progress.starting'),
      errors: [],
    }))
    worker.postMessage({ type: 'parse', files, allowFreerolls } as WorkerMessage)
  }, [])

  const pumpAnalyze = useCallback(() => {
    const worker = analyzeWorkerRef.current
    if (!worker || analyzeBusyRef.current || !reanalyzePendingRef.current) return
    // Checked before the flag is consumed, so a request that finds nothing to analyse leaves
    // "pending" set for whatever pump comes next, rather than being silently swallowed by a pump
    // that did no work.
    //
    // Note what this deliberately does *not* do: nothing pumps this queue when tournaments
    // arrive — the parse-result branch calls only pumpParse — so preserving the flag is not by
    // itself a delivery mechanism. Wiring one into the tournamentsRef sync effect would deliver
    // it, but in App's shape it turns one analysis into two: the arrival pump posts, App's
    // auto-run effect re-sets the flag, and the result triggers an identical re-run. Preserving
    // the flag without wiring delivery is the deliberate stopping point.
    if (tournamentsRef.current.length === 0) return
    reanalyzePendingRef.current = false
    analyzeBusyRef.current = true
    setState(prev => ({
      ...prev,
      isAnalyzing: true,
      analyzeProgress: STARTING_PROGRESS('progress.startingAnalysis'),
    }))
    worker.postMessage({ type: 'analyze', tournaments: tournamentsRef.current } as WorkerMessage)
  }, [])

  useEffect(() => {
    const parseWorker = newWorker()
    const analyzeWorker = newWorker()
    parseWorkerRef.current = parseWorker
    analyzeWorkerRef.current = analyzeWorker

    parseWorker.onmessage = (event: MessageEvent<WorkerProgress | WorkerResult>) => {
      const data = event.data
      if (data.type === 'progress') {
        setState(prev => ({ ...prev, parseProgress: toProgress(data as WorkerProgress) }))
      } else if (data.type === 'result') {
        const result = data as WorkerResult
        const files = parsingFilesRef.current
        parsingFilesRef.current = []
        parseBusyRef.current = false
        if (result.error) {
          setState(prev => ({
            ...prev,
            isParsing: false,
            parseProgress: null,
            errors: [...prev.errors, result.error!],
          }))
        } else if (result.parseResult) {
          const parsed = result.parseResult
          const existing = loadedRef.current
          const loaded = {
            tournaments: mergeTournaments(existing.tournaments, parsed.tournaments),
            handHistories: mergeHandHistories(existing.handHistories, parsed.handHistories),
          }
          loadedRef.current = loaded
          setState(prev => ({
            ...prev,
            ...loaded,
            isParsing: false,
            parseProgress: null,
            errors: [...prev.errors, ...parsed.errors],
            wasmVersion: result.wasmVersion || prev.wasmVersion,
          }))
          const added = filesWithNewData(files, parsed, existing)
          if (added.length > 0) onNewDataRef.current?.(added)
        }
        pumpParse() // next queued parse, if any
      }
    }

    parseWorker.onerror = error => {
      parseBusyRef.current = false
      setState(prev => ({
        ...prev,
        isParsing: false,
        parseProgress: null,
        errors: [...prev.errors, i18n.t('errors.worker', { message: error.message })],
      }))
      pumpParse()
    }

    analyzeWorker.onmessage = (event: MessageEvent<WorkerProgress | WorkerResult>) => {
      const data = event.data
      if (data.type === 'progress') {
        setState(prev => ({ ...prev, analyzeProgress: toProgress(data as WorkerProgress) }))
      } else if (data.type === 'result') {
        const result = data as WorkerResult
        analyzeBusyRef.current = false
        if (result.error) {
          setState(prev => ({
            ...prev,
            isAnalyzing: false,
            analyzeProgress: null,
            errors: [...prev.errors, result.error!],
          }))
        } else {
          setState(prev => ({
            ...prev,
            isAnalyzing: false,
            analyzeProgress: null,
            bankrollResults: result.bankrollResults || prev.bankrollResults,
          }))
        }
        pumpAnalyze() // re-run if the set changed mid-sim
      }
    }

    analyzeWorker.onerror = error => {
      analyzeBusyRef.current = false
      setState(prev => ({
        ...prev,
        isAnalyzing: false,
        analyzeProgress: null,
        errors: [...prev.errors, i18n.t('errors.worker', { message: error.message })],
      }))
      pumpAnalyze()
    }

    // Flush anything queued before the workers existed.
    pumpParse()
    pumpAnalyze()

    return () => {
      parseWorker.terminate()
      analyzeWorker.terminate()
      // Reset coordination refs so a real mid-work remount can't leave a pump wedged against a
      // terminated worker. (StrictMode's init-time remount has nothing in flight, so this is
      // insurance rather than a fix for a live bug.)
      parseBusyRef.current = false
      analyzeBusyRef.current = false
      pendingFilesRef.current = []
      reanalyzePendingRef.current = false
    }
    // Both pumps are `useCallback(…, [])`, so these deps never change and the workers are still
    // created exactly once. Listing them keeps the dependency honest rather than silenced.
  }, [pumpParse, pumpAnalyze])

  const parseFiles = useCallback(
    (files: FileList | File[], allowFreerolls = false) => {
      pendingFilesRef.current = [...pendingFilesRef.current, ...Array.from(files)]
      pendingAllowFreerollsRef.current = allowFreerolls
      pumpParse()
    },
    [pumpParse]
  )

  // Only run bankroll simulation for tournaments.
  // Hand history equity is handled independently by HandHistoryCharts.
  const runAnalysis = useCallback(() => {
    reanalyzePendingRef.current = true
    pumpAnalyze()
  }, [pumpAnalyze])

  return {
    ...state,
    isLoading: state.isParsing || state.isAnalyzing,
    parseFiles,
    runAnalysis,
  }
}
