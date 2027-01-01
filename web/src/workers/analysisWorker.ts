/**
 * Web Worker for heavy computation
 * Handles file parsing and the bankroll simulation off the main thread
 */

import init, { simulate, version } from '../wasm/pokercraft_wasm'
import { loadAndParseFiles, CurrencyRateConverter } from '../parser'
import type { TournamentSummary, ParseResult } from '../types'
import {
  getTournamentRRs,
  getTournamentBuyIn,
} from '../types'
import type { TranslationKey } from '../i18n'

// Message types
export interface WorkerMessage {
  type: 'parse' | 'analyze'
  files?: File[]
  tournaments?: TournamentSummary[]
  allowFreerolls?: boolean
}

export interface WorkerProgress {
  type: 'progress'
  stage: 'init' | 'parsing' | 'bankroll' | 'complete'
  current: number
  total: number
  /**
   * A translation key plus its values, rather than a rendered sentence: a worker
   * has no access to the language the user picked, and posting prose here would
   * freeze the progress bar in whatever language was current when the message was
   * sent. The main thread renders this with `t()`, so it also re-renders on the
   * fly when the language changes mid-analysis.
   */
  messageKey: TranslationKey
  messageParams?: Record<string, string | number>
}

export interface WorkerResult {
  type: 'result'
  parseResult?: ParseResult
  bankrollResults?: BankrollWorkerResult[]
  wasmVersion?: string
  error?: string
}

export interface BankrollWorkerResult {
  initialCapital: number
  bankruptcyRate: number
  survivalRate: number
}

let wasmInitialized = false

async function ensureWasmInit(): Promise<void> {
  if (!wasmInitialized) {
    await init()
    wasmInitialized = true
  }
}

function postProgress(
  stage: WorkerProgress['stage'],
  current: number,
  total: number,
  messageKey: TranslationKey,
  messageParams?: Record<string, string | number>
): void {
  self.postMessage({
    type: 'progress',
    stage,
    current,
    total,
    messageKey,
    messageParams,
  } as WorkerProgress)
}

/**
 * Run bankroll simulation
 */
async function runBankrollSimulation(tournaments: TournamentSummary[]): Promise<BankrollWorkerResult[]> {
  await ensureWasmInit()

  const relativeReturns: number[] = []
  for (const t of tournaments) {
    const buyIn = getTournamentBuyIn(t)
    if (buyIn > 0) {
      relativeReturns.push(...getTournamentRRs(t))
    }
  }

  if (relativeReturns.length === 0) return []

  const initialCapitals = [10, 20, 50, 100, 200, 500]
  const maxIterations = Math.max(40000, tournaments.length * 10)
  const results: BankrollWorkerResult[] = []

  for (let i = 0; i < initialCapitals.length; i++) {
    const initialCapital = initialCapitals[i]
    postProgress('bankroll', i + 1, initialCapitals.length, 'progress.bankroll', {
      capital: initialCapital,
    })

    try {
      const result = simulate(
        initialCapital,
        new Float64Array(relativeReturns),
        maxIterations,
        0.0,
        25000
      )
      results.push({
        initialCapital,
        bankruptcyRate: result.bankruptcyRate,
        survivalRate: result.survivalRate,
      })
      result.free()
    } catch {
      // Simulation failed
    }
  }

  return results
}

// Handle messages from main thread
self.onmessage = async (event: MessageEvent<WorkerMessage>) => {
  const { type, files, tournaments, allowFreerolls } = event.data

  try {
    if (type === 'parse' && files) {
      postProgress('init', 0, 1, 'progress.init')
      await ensureWasmInit()
      const wasmVer = version()

      postProgress('parsing', 0, files.length, 'progress.parsing')
      const rateConverter = new CurrencyRateConverter()
      const parseResult = await loadAndParseFiles(files, rateConverter, allowFreerolls ?? false)

      postProgress('parsing', files.length, files.length, 'progress.parsingComplete')

      self.postMessage({
        type: 'result',
        parseResult,
        wasmVersion: wasmVer,
      } as WorkerResult)
    }

    if (type === 'analyze') {
      await ensureWasmInit()

      let bankrollResults: BankrollWorkerResult[] = []

      // Run bankroll simulation
      if (tournaments && tournaments.length > 0) {
        postProgress('bankroll', 0, 1, 'progress.bankrollStart')
        bankrollResults = await runBankrollSimulation(tournaments)
      }

      postProgress('complete', 1, 1, 'progress.complete')

      self.postMessage({
        type: 'result',
        bankrollResults,
      } as WorkerResult)
    }
  } catch (error) {
    self.postMessage({
      type: 'result',
      error: error instanceof Error ? error.message : String(error),
    } as WorkerResult)
  }
}
