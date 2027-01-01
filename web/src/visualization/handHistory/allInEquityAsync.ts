/**
 * Async version of All-in Equity calculation
 * Uses Web Worker to run WASM off the main thread
 */

import type { Data, Layout } from 'plotly.js'
import type { HandHistory, HandStage } from '../../types'
import {
  getHandHistoryAllInShowdownStreet,
  getHandHistoryShowdownPlayers,
} from '../../types'
import type {
  EquityWorkerInput,
  EquityWorkerOutput,
} from '../../workers/equityWorker'
import type { Translate } from '../../i18n'

export interface AllInHandData {
  handId: string
  tournamentId: number | null
  allInStreet: HandStage
  equity: number
  actualResult: number
  communityAtAllIn: string[]
}

export interface AllInEquityData {
  traces: Data[]
  layout: Partial<Layout>
  /** How to read the chart; one paragraph per line. Shown above the figure and in the export. */
  caption: string[]
}

function getCommunityAtStreet(h: HandHistory, street: HandStage): string[] {
  switch (street) {
    case 'preflop':
      return []
    case 'flop':
      return h.communityCards.slice(0, 3)
    case 'turn':
      return h.communityCards.slice(0, 4)
    case 'river':
      return h.communityCards.slice(0, 5)
  }
}

function getActualResult(h: HandHistory): number {
  const heroWon = h.wons.get('Hero') ?? 0
  const showdownPlayers = getHandHistoryShowdownPlayers(h)

  if (heroWon === 0) {
    return 0
  }

  const winners = Array.from(h.wons.entries())
    .filter(([pid, amount]) => showdownPlayers.has(pid) && amount > 0)

  const maxWin = Math.max(...winners.map(([, amount]) => amount))
  const numWinners = winners.filter(([, amount]) => amount === maxWin).length

  if (heroWon === maxWin) {
    return 1.0 / numWinners
  }

  return 0
}

interface EligibleHand {
  handId: string
  tournamentId: number | null
  allInStreet: HandStage
  heroCards: [string, string]
  opponents: string[][]
  communityAtAllIn: string[]
  actualResult: number
}

/**
 * Filter eligible hands (fast, runs on main thread)
 */
function filterEligibleHands(handHistories: HandHistory[]): EligibleHand[] {
  const eligible: EligibleHand[] = []

  for (const h of handHistories) {
    const allInStreet = getHandHistoryAllInShowdownStreet(h, 'Hero')

    if (allInStreet !== 'preflop' && allInStreet !== 'flop' && allInStreet !== 'turn') {
      continue
    }

    const showdownPlayers = getHandHistoryShowdownPlayers(h)
    if (showdownPlayers.size < 2 || !showdownPlayers.has('Hero')) {
      continue
    }

    const heroCards = h.knownCards.get('Hero')
    if (!heroCards) continue

    const opponents: string[][] = []
    for (const playerId of showdownPlayers) {
      if (playerId === 'Hero') continue
      const cards = h.knownCards.get(playerId)
      if (cards) {
        opponents.push([cards[0], cards[1]])
      }
    }

    if (opponents.length === 0) continue

    const communityAtAllIn = getCommunityAtStreet(h, allInStreet)

    eligible.push({
      handId: h.id,
      tournamentId: h.tournamentId,
      allInStreet,
      heroCards: [heroCards[0], heroCards[1]],
      opponents,
      communityAtAllIn,
      actualResult: getActualResult(h),
    })
  }

  return eligible
}

/**
 * How long a worker may go without saying anything before it is presumed dead.
 *
 * Generous: it has to load a 686 KB preflop cache and instantiate WASM before its first
 * message, and a hand on a slow machine is nowhere near this. What it bounds is silence,
 * not work — the timer restarts on every message.
 */
const WORKER_SILENCE_LIMIT_MS = 60_000

/**
 * Calculate equity using multiple parallel Web Workers
 */
export async function collectAllInDataAsync(
  handHistories: HandHistory[],
  onProgress?: (current: number, total: number) => void
): Promise<{ data: AllInHandData[] }> {
  // Filter eligible hands on main thread (fast)
  const eligible = filterEligibleHands(handHistories)

  if (eligible.length === 0) {
    return { data: [] }
  }

  // Determine number of workers (use available cores, max 8)
  const numWorkers = Math.min(
    navigator.hardwareConcurrency || 4,
    8,
    eligible.length // Don't spawn more workers than hands
  )

  onProgress?.(0, eligible.length)

  // Split hands across workers
  const chunksPerWorker = Math.ceil(eligible.length / numWorkers)
  const chunks: EligibleHand[][] = []
  for (let i = 0; i < numWorkers; i++) {
    const start = i * chunksPerWorker
    const end = Math.min(start + chunksPerWorker, eligible.length)
    if (start < eligible.length) {
      chunks.push(eligible.slice(start, end))
    }
  }

  // Track progress across all workers
  const progressPerWorker = new Array(chunks.length).fill(0)
  const updateProgress = () => {
    const total = progressPerWorker.reduce((a, b) => a + b, 0)
    onProgress?.(total, eligible.length)
  }

  // Spawn workers and collect results
  const workerPromises = chunks.map((chunk, workerIndex) => {
    return new Promise<AllInHandData[]>((resolve, reject) => {
      const worker = new Worker(
        new URL('../../workers/equityWorker.ts', import.meta.url),
        { type: 'module' }
      )

      // A worker that dies without a word — the browser OOM-killing one of eight, each
      // holding a 686 KB cache and a WASM instance, is the realistic way — fires neither
      // `message` nor `onerror`. Without this, its promise simply never settles: no
      // result, no rejection, no error to catch, and the progress bar spins for the rest
      // of the session. So treat a long enough silence as death.
      let watchdog: ReturnType<typeof setTimeout>
      const die = (reason: string) => {
        clearTimeout(watchdog)
        worker.terminate()
        reject(new Error(reason))
      }
      const settle = () => clearTimeout(watchdog)
      // Reset on every sign of life, so the limit is on *silence*, not on total runtime —
      // a genuinely long batch keeps reporting progress and is never mistaken for dead.
      const heardFrom = () => {
        clearTimeout(watchdog)
        watchdog = setTimeout(
          () => die(`Equity worker ${workerIndex} stopped responding`),
          WORKER_SILENCE_LIMIT_MS
        )
      }
      heardFrom()

      worker.onmessage = (event: MessageEvent<EquityWorkerOutput>) => {
        const msg = event.data
        heardFrom()

        if (msg.type === 'progress') {
          progressPerWorker[workerIndex] = msg.current
          updateProgress()
        } else if (msg.type === 'result') {
          settle()
          worker.terminate()
          // `msg.stats` (cache hits/misses, full calcs) stays part of the worker
          // protocol for ad-hoc profiling, but nothing consumes it here — the
          // aggregation that used to live at this point fed a debug log that is
          // gone, so it accumulated into variables no one read.
          resolve(msg.data.map(d => ({
            ...d,
            allInStreet: d.allInStreet as HandStage,
          })))
        } else if (msg.type === 'error') {
          settle()
          worker.terminate()
          reject(new Error(msg.message))
        }
      }

      worker.onerror = (error) => {
        settle()
        worker.terminate()
        reject(error)
      }

      worker.postMessage({
        type: 'calculate',
        hands: chunk,
      } as EquityWorkerInput)
    })
  })

  // Wait for all workers to complete
  const results = await Promise.all(workerPromises)
  const allData = results.flat()

  return { data: allData }
}

/**
 * Calculate the luck score from a full set of all-in data.
 *
 * Recomputes from the entire data set so incremental updates reflect every
 * loaded hand, not just the most recently added batch.
 *
 * Returns the scores, or a sentinel string for the unavailable cases:
 * `'no-data'` when there are no all-in hands and `'failed'` when the WASM
 * calculation errored. Both are distinct from a valid neutral score of 0 —
 * callers must not treat them as neutral luck.
 */
export type LuckScore = LuckScoreRange | 'no-data' | 'failed'

/**
 * The luck scores the core works out, copied out of the WASM module's `LuckScores` object (which
 * has to be freed) as plain numbers. The win count is a whole number, so many runs of the cards
 * tie with any result: `lower` counts every tie as having beaten you, `upper` none of them (the
 * only score this chart showed before), and `middle`, the one to show, half of them. Any of them
 * can be infinite: `lower` when nothing could have done worse, `upper` when nothing could have
 * done better, and all three for a result rarer than about 1 in 10^15.
 */
export interface LuckScoreRange {
  lower: number
  middle: number
  upper: number
  /** The "top X%" that goes with `middle`, from 0 to 1. */
  tail: number
}

export async function calculateLuckScore(allInData: AllInHandData[]): Promise<LuckScore> {
  if (allInData.length === 0) return 'no-data'
  const wasmModule = await import('../../wasm/pokercraft_wasm')
  await wasmModule.default()  // Initialize WASM
  const luckCalc = new wasmModule.LuckCalculator()
  try {
    for (const data of allInData) {
      try {
        luckCalc.addResult(data.equity, data.actualResult)
      } catch {
        // Skip individual invalid results
      }
    }
    const scores = luckCalc.luckScores()
    try {
      return { lower: scores.lower, middle: scores.middle, upper: scores.upper, tail: scores.tail }
    } finally {
      scores.free()
    }
  } catch (error) {
    console.warn('Luck score calculation failed:', error)
    return 'failed'
  } finally {
    luckCalc.free()
  }
}

/**
 * A luck score to two decimals; it can be infinite. A score a hair below 0 reads 0.00, not -0.00:
 * floating-point noise leaves a result right on expectation at about -3e-16.
 */
function formatLuck(score: number): string {
  if (!Number.isFinite(score)) return score > 0 ? '∞' : '-∞'
  const text = score.toFixed(2)
  return text === '-0.00' ? '0.00' : text
}

/**
 * Create the chart from pre-computed all-in data
 */
export function createAllInEquityChart(
  allInData: AllInHandData[],
  luckScore: LuckScore,
  t: Translate
): AllInEquityData {
  const caption = [
    t('chart.allInEquity.caption.scope'),
    t('chart.allInEquity.caption.diagonal'),
    t('chart.allInEquity.caption.luck'),
  ]

  if (allInData.length === 0) {
    return {
      traces: [],
      caption,
      layout: {
        title: { text: t('chart.allInEquity.title') },
        annotations: [
          {
            text: t('chart.allInEquity.noData'),
            xref: 'paper',
            yref: 'paper',
            x: 0.5,
            y: 0.5,
            showarrow: false,
            font: { size: 16 },
          },
        ],
      },
    }
  }

  // Create histogram bins
  const bins = 20
  const binSize = 1.0 / bins
  const winCounts = new Array(bins).fill(0)
  const chopCounts = new Array(bins).fill(0)
  const loseCounts = new Array(bins).fill(0)

  for (const data of allInData) {
    const binIndex = Math.min(Math.floor(data.equity / binSize), bins - 1)
    if (data.actualResult >= 0.99) {
      winCounts[binIndex]++
    } else if (data.actualResult > 0.01) {
      chopCounts[binIndex]++
    } else {
      loseCounts[binIndex]++
    }
  }

  const binCenters = Array.from({ length: bins }, (_, i) => (i + 0.5) * binSize)
  const binWidths = Array.from({ length: bins }, () => binSize)
  const binRanges = Array.from({ length: bins }, (_, i) =>
    `${(i * binSize * 100).toFixed(1)}% ~ ${((i + 1) * binSize * 100).toFixed(1)}%`
  )

  const OPACITY_GREEN = 'rgba(52,203,59,0.8)'
  const OPACITY_YELLOW = 'rgba(204,198,53,0.8)'
  const OPACITY_RED = 'rgba(206,37,37,0.8)'

  const totalCounts = winCounts.map((w, i) => w + chopCounts[i] + loseCounts[i])
  const winPcts = winCounts.map((w, i) => totalCounts[i] > 0 ? w / totalCounts[i] : 0)
  const chopPcts = chopCounts.map((c, i) => totalCounts[i] > 0 ? c / totalCounts[i] : 0)
  const losePcts = loseCounts.map((l, i) => totalCounts[i] > 0 ? l / totalCounts[i] : 0)

  const traces: Data[] = [
    {
      type: 'bar',
      x: binCenters,
      y: winCounts,
      width: binWidths,
      customdata: binRanges.map((range, i) => [range, winCounts[i]]),
      name: t('chart.allInEquity.legend.won'),
      marker: { color: OPACITY_GREEN },
      hovertemplate: t('chart.allInEquity.hover.won'),
      legendgroup: 'won',
      base: chopCounts.map(c => c / 2),
    } as Data,
    {
      type: 'bar',
      x: binCenters,
      y: chopCounts,
      width: binWidths,
      customdata: binRanges.map((range, i) => [range, chopCounts[i]]),
      name: t('chart.allInEquity.legend.chopped'),
      marker: { color: OPACITY_YELLOW },
      hovertemplate: t('chart.allInEquity.hover.chopped'),
      legendgroup: 'chop',
      base: chopCounts.map(c => -c / 2),
    } as Data,
    {
      type: 'bar',
      x: binCenters,
      y: loseCounts,
      width: binWidths,
      customdata: binRanges.map((range, i) => [range, loseCounts[i]]),
      name: t('chart.allInEquity.legend.lost'),
      marker: { color: OPACITY_RED },
      hovertemplate: t('chart.allInEquity.hover.lost'),
      legendgroup: 'lost',
      base: chopCounts.map((c, i) => -(c / 2 + loseCounts[i])),
    } as Data,
    {
      type: 'bar',
      x: binCenters,
      y: winPcts,
      width: binWidths,
      customdata: binRanges.map((range, i) => [range, (winPcts[i] * 100).toFixed(1)]),
      name: t('chart.allInEquity.legend.won'),
      marker: { color: OPACITY_GREEN },
      hovertemplate: t('chart.allInEquity.hover.winRate'),
      legendgroup: 'won',
      showlegend: false,
      xaxis: 'x2',
      yaxis: 'y2',
      base: losePcts.map((l, i) => l + chopPcts[i]),
    } as Data,
    {
      type: 'bar',
      x: binCenters,
      y: chopPcts,
      width: binWidths,
      customdata: binRanges.map((range, i) => [range, (chopPcts[i] * 100).toFixed(1)]),
      name: t('chart.allInEquity.legend.chopped'),
      marker: { color: OPACITY_YELLOW },
      hovertemplate: t('chart.allInEquity.hover.chopRate'),
      legendgroup: 'chop',
      showlegend: false,
      xaxis: 'x2',
      yaxis: 'y2',
      base: losePcts,
    } as Data,
    {
      type: 'bar',
      x: binCenters,
      y: losePcts,
      width: binWidths,
      customdata: binRanges.map((range, i) => [range, (losePcts[i] * 100).toFixed(1)]),
      name: t('chart.allInEquity.legend.lost'),
      marker: { color: OPACITY_RED },
      hovertemplate: t('chart.allInEquity.hover.lossRate'),
      legendgroup: 'lost',
      showlegend: false,
      xaxis: 'x2',
      yaxis: 'y2',
    } as Data,
  ]

  // Sentinel scores are unavailable cases, distinct from a neutral 0
  const luckText =
    luckScore === 'no-data'
      ? t('chart.allInEquity.luck.noData')
      : luckScore === 'failed'
        ? t('chart.allInEquity.luck.failed')
        : t('chart.allInEquity.luck.score', {
            score: formatLuck(luckScore.middle),
            tail: (100 * luckScore.tail).toFixed(1),
          })
  // On a line of its own: an annotation does not wrap, and with the range in it the line runs
  // off both edges of a phone-width chart.
  const rangeText =
    typeof luckScore === 'object'
      ? t('chart.allInEquity.luck.range', {
          lower: formatLuck(luckScore.lower),
          upper: formatLuck(luckScore.upper),
        })
      : null

  const layout: Partial<Layout> = {
    title: { text: t('chart.allInEquity.title') },
    height: 700,
    barmode: 'overlay',
    grid: {
      rows: 2,
      columns: 1,
      pattern: 'independent',
    },
    xaxis: {
      tickformat: '.0%',
      range: [0, 1],
      fixedrange: true,
      domain: [0, 1],
      anchor: 'y',
      matches: 'x2',
    },
    yaxis: {
      title: { text: t('chart.allInEquity.axis.count') },
      fixedrange: true,
      domain: [0.58, 1],
      anchor: 'x',
      zeroline: false,
      showticklabels: false,
    },
    xaxis2: {
      title: { text: t('chart.allInEquity.axis.heroEquity') },
      tickformat: '.0%',
      range: [0, 1],
      fixedrange: true,
      domain: [0, 1],
      anchor: 'y2',
    },
    yaxis2: {
      title: { text: t('chart.allInEquity.axis.winChopLossRate') },
      tickformat: '.0%',
      range: [0, 1],
      fixedrange: true,
      domain: [0, 0.42],
      anchor: 'x2',
    },
    legend: {
      orientation: 'h',
      xanchor: 'center',
      x: 0.5,
      yanchor: 'top',
      y: -0.15,
    },
    annotations: [
      {
        text:
          t('chart.allInEquity.annotation.summary', {
            total: allInData.length,
            luck: luckText,
          }) + (rangeText ? `<br>${rangeText}` : ''),
        xref: 'paper',
        yref: 'paper',
        x: 0.5,
        // Anchored by its bottom at the top of the upper panel, so the second line grows up into
        // the space under the title instead of down onto the tallest bar.
        y: 1,
        yanchor: 'bottom',
        showarrow: false,
        font: { size: 14 },
      },
    ],
    shapes: [
      {
        type: 'line',
        xref: 'x2',
        x0: 0,
        x1: 1,
        yref: 'y2',
        y0: 1,
        y1: 0,
        line: { color: 'rgba(0,0,0,0.25)', dash: 'dash' },
      },
    ],
  }

  return { traces, layout, caption }
}
