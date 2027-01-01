/**
 * Hand usage: what Hero does with each starting hand, by position.
 *
 * One figure per position, each holding up to two 13×13 grids:
 *
 *   all       every hand, whatever happened before Hero acted
 *   foldedTo  only the hands where nobody had entered the pot yet
 *
 * Every cell is split into fixed colours, one per action, so "raises it 40%" and "calls it
 * 40%" no longer look alike, as they did when a cell was a single VPIP shade.
 *
 * ## Why there are two grids
 *
 * The pooled grid mixes situations, and a fold means something different in each. A button
 * hand that is opened every time it is folded to Hero still looks mostly folded in the
 * pooled grid, because most of the time somebody has raised first. The second grid is the
 * one that can be read as an opening range.
 *
 * UTG and the big blind get a single grid, each for its own reason. UTG acts first, so
 * nearly every hand is folded to it and the two grids would match. The big blind is never
 * folded to: when everyone else folds, the hand is over.
 *
 * ## Only the first decision counts
 *
 * `classifyHand` returns every decision in a hand; this takes the first, so each hand lands
 * in its cell exactly once and the cell adds up to 100%. Free checks in the big blind are
 * left out, because there Hero never had to choose between playing and folding.
 */

import type { Data, Layout, Shape } from 'plotly.js'
import type { HandHistory } from '../../types'
import type { PreflopSituation } from '../../analysis/preflopSituation'
import { classifyHand } from '../../analysis/preflopSituation'
import type { Translate, TranslationKey } from '../../i18n'
import { yieldToBrowser } from '../../utils'

/** In drawing order, left to right within a cell. */
export const USAGE_ACTIONS = ['threeBet', 'raise', 'call', 'limp', 'fold'] as const
export type UsageAction = (typeof USAGE_ACTIONS)[number]

/**
 * Checked as a set for colour-vision separation, every pair against every other, since any
 * two can touch inside a cell. Temperature carries the meaning: hot for raising, cool for
 * calling and limping, and a neutral fold so that the hands Hero plays stand out.
 */
const ACTION_STYLE: Record<UsageAction, { color: string; key: TranslationKey }> = {
  threeBet: { color: '#b0102e', key: 'chart.handUsage.action.threeBet' },
  raise: { color: '#eb6834', key: 'chart.handUsage.action.raise' },
  call: { color: '#2a78d6', key: 'chart.handUsage.action.call' },
  limp: { color: '#1baf7a', key: 'chart.handUsage.action.limp' },
  fold: { color: '#e1e0da', key: 'chart.handUsage.action.fold' },
}

/** The actions whose colour is too dark for a dark label. */
const DARK_ACTIONS = new Set<UsageAction>(['threeBet', 'call'])

const halo = (color: string) => `0 0 2px ${color}, 0 0 2px ${color}, 0 0 3px ${color}`

const UTG = -5
const BB = 2

/** Seats where "Folded to me" would repeat "All" or be empty. See the module note. */
const SINGLE_GRID_SEATS = new Set<number | null>([UTG, BB])

/** Every position, as an offset from the button; `null` pools them all. */
const POSITIONS: Array<[offset: number | null, key: TranslationKey]> = [
  [null, 'position.all'],
  [UTG, 'position.utg'],
  [-4, 'position.utg1'],
  [-3, 'position.mp'],
  [-2, 'position.mp1'],
  [-1, 'position.co'],
  [0, 'position.btn'],
  [1, 'position.sb'],
  [BB, 'position.bb'],
]

const RANKS = 'AKQJT98765432'
const SIZE = RANKS.length

/** Cells with fewer hands than this are drawn faded. */
export const MIN_CELL_HANDS = 10

/** A hand counts towards Range once it is played more often than this. */
const RANGE_MIN_VPIP = 0.1

export interface UsageCell {
  total: number
  counts: Record<UsageAction, number>
  /** How many of each action were all-in. */
  allIn: Record<UsageAction, number>
}

export type UsageGrid = UsageCell[][]

export interface PositionUsage {
  all: UsageGrid
  foldedTo: UsageGrid
}

export interface HandUsageFigure {
  /** Offset from the button, or `null` for every position pooled. */
  offset: number | null
  /** The position's translated name. */
  position: string
  traces: Data[]
  layout: Partial<Layout>
  /** How to read the chart; one paragraph per line. */
  caption: string[]
}

function emptyGrid(): UsageGrid {
  const zeros = () => ({ threeBet: 0, raise: 0, call: 0, limp: 0, fold: 0 })
  return Array.from({ length: SIZE }, () =>
    Array.from({ length: SIZE }, () => ({ total: 0, counts: zeros(), allIn: zeros() }))
  )
}

/** Suited hands sit above the diagonal, offsuit below, pairs on it. */
function cellIndex([a, b]: [string, string]): [row: number, col: number] | null {
  const ia = RANKS.indexOf(a[0])
  const ib = RANKS.indexOf(b[0])
  if (ia < 0 || ib < 0) return null
  const high = Math.min(ia, ib)
  const low = Math.max(ia, ib)
  return a[1] === b[1] ? [high, low] : [low, high]
}

function handName(row: number, col: number): string {
  if (row === col) return RANKS[row] + RANKS[col]
  return row < col ? `${RANKS[row]}${RANKS[col]}s` : `${RANKS[col]}${RANKS[row]}o`
}

/** `null` for a free check, which is not a choice between playing and folding. */
export function usageActionOf(s: PreflopSituation): UsageAction | null {
  if (s.action === 'check') return null
  if (s.action === 'fold') return 'fold'
  const noRaiseYet = s.context === 'unopened' || s.context === 'limped'
  if (s.action === 'call') return noRaiseYet ? 'limp' : 'call'
  return noRaiseYet ? 'raise' : 'threeBet'
}

export async function collectHandUsage(
  handHistories: HandHistory[]
): Promise<Map<number | null, PositionUsage>> {
  const usage = new Map<number | null, PositionUsage>(
    POSITIONS.map(([offset]) => [offset, { all: emptyGrid(), foldedTo: emptyGrid() }])
  )

  for (let i = 0; i < handHistories.length; i++) {
    if ((i + 1) % 1000 === 0) await yieldToBrowser()

    const first = classifyHand(handHistories[i]).at(0)
    if (!first?.cards) continue
    const action = usageActionOf(first)
    const index = cellIndex(first.cards)
    if (action === null || index === null) continue

    for (const offset of [first.heroOffset, null]) {
      const position = usage.get(offset)
      if (!position) continue
      const grids = first.context === 'unopened' ? [position.all, position.foldedTo] : [position.all]
      for (const grid of grids) {
        const cell = grid[index[0]][index[1]]
        cell.total++
        cell.counts[action]++
        if (first.allIn) cell.allIn[action]++
      }
    }
  }

  return usage
}

/** VPIP over the grid, and the share of hand combinations Hero plays there. */
export function summarizeGrid(grid: UsageGrid): { hands: number; vpip: number; range: number } {
  let hands = 0
  let folds = 0
  let combos = 0
  let playedCombos = 0
  grid.forEach((cells, row) =>
    cells.forEach((cell, col) => {
      const weight = row === col ? 6 : row < col ? 4 : 12
      hands += cell.total
      folds += cell.counts.fold
      combos += weight
      if (cell.total > 0 && 1 - cell.counts.fold / cell.total > RANGE_MIN_VPIP) {
        playedCombos += weight
      }
    })
  )
  return { hands, vpip: hands === 0 ? 0 : 1 - folds / hands, range: playedCombos / combos }
}

const percent = (fraction: number) => (fraction * 100).toFixed(1)

function hoverText(cell: UsageCell, name: string, t: Translate): string {
  const lines = USAGE_ACTIONS.filter(action => cell.counts[action] > 0).map(action => {
    const label = t(ACTION_STYLE[action].key)
    const n = cell.counts[action]
    const pct = percent(n / cell.total)
    const allIn = cell.allIn[action]
    return allIn > 0
      ? t('chart.handUsage.hover.actionAllIn', { action: label, pct, n, allIn })
      : t('chart.handUsage.hover.action', { action: label, pct, n })
  })
  return [t('chart.handUsage.hover.hand', { hand: name, n: cell.total }), ...lines].join('<br>')
}

/** One grid: a bar trace per action, the hand names, and an invisible layer to hover. */
function gridTraces(grid: UsageGrid, axis: string, t: Translate): Data[] {
  const axes = { xaxis: `x${axis}`, yaxis: `y${axis}` }
  const bars = USAGE_ACTIONS.map(action => ({
    action,
    x: [] as number[],
    y: [] as number[],
    base: [] as number[],
    opacity: [] as number[],
  }))
  const labels = { x: [] as number[], y: [] as number[], text: [] as string[] }
  const labelColors: string[] = []
  const labelShadows: string[] = []

  grid.forEach((cells, row) =>
    cells.forEach((cell, col) => {
      labels.x.push(col + 0.5)
      labels.y.push(row)
      labels.text.push(handName(row, col))

      const faded = cell.total < MIN_CELL_HANDS
      let left = col
      let onDark = false
      for (const bar of bars) {
        if (cell.counts[bar.action] === 0) continue
        const width = cell.counts[bar.action] / cell.total
        bar.x.push(width)
        bar.y.push(row)
        bar.base.push(left)
        bar.opacity.push(faded ? 0.4 : 1)
        // The label is centred, so what matters is the colour behind the middle of the cell.
        if (left <= col + 0.5 && col + 0.5 < left + width) {
          onDark = !faded && DARK_ACTIONS.has(bar.action)
        }
        left += width
      }
      labelColors.push(onDark ? '#fff' : '#191919')
      labelShadows.push(halo(onDark ? '#191919' : '#fff'))
    })
  )

  return [
    // Bars cannot carry the hover: a cell would answer differently depending on which
    // colour the pointer was over, and a 2% sliver could not be hit at all.
    {
      type: 'heatmap',
      x: Array.from({ length: SIZE }, (_, i) => i + 0.5),
      y: Array.from({ length: SIZE }, (_, i) => i),
      z: grid.map(cells => cells.map(() => 0)),
      text: grid.map((cells, row) =>
        cells.map((cell, col) => hoverText(cell, handName(row, col), t))
      ) as unknown as string[],
      hovertemplate: '%{text}<extra></extra>',
      colorscale: [
        [0, '#f7f7f5'],
        [1, '#f7f7f5'],
      ],
      showscale: false,
      ...axes,
    } as Data,
    ...bars
      .filter(bar => bar.x.length > 0)
      .map(
        bar =>
          ({
            type: 'bar',
            orientation: 'h',
            name: bar.action,
            x: bar.x,
            y: bar.y,
            base: bar.base,
            width: 1,
            marker: {
              color: ACTION_STYLE[bar.action].color,
              opacity: bar.opacity,
              line: { width: 0 },
            },
            hoverinfo: 'skip',
            showlegend: false,
            ...axes,
          }) as Data
      ),
    {
      type: 'scatter',
      mode: 'text',
      ...labels,
      textfont: { size: 12, color: labelColors, shadow: labelShadows },
      hoverinfo: 'skip',
      showlegend: false,
      ...axes,
    } as Data,
  ]
}

/** The gaps between cells. Drawn as shapes because axis gridlines sit beneath the bars. */
function gridLines(axis: string): Partial<Shape>[] {
  return Array.from({ length: SIZE + 1 }, (_, i) => i).flatMap(i => {
    const line = {
      type: 'line' as const,
      xref: `x${axis}` as Shape['xref'],
      yref: `y${axis}` as Shape['yref'],
      line: { color: '#fff', width: 2 },
    }
    return [
      { ...line, x0: i, x1: i, y0: -0.5, y1: SIZE - 0.5 },
      { ...line, x0: 0, x1: SIZE, y0: i - 0.5, y1: i - 0.5 },
    ]
  })
}

function buildFigure(
  offset: number | null,
  position: string,
  usage: PositionUsage,
  t: Translate
): HandUsageFigure {
  const title = (name: string, grid: UsageGrid) => {
    const { hands, vpip, range } = summarizeGrid(grid)
    return t('chart.handUsage.gridTitle', {
      name,
      hands,
      vpip: percent(vpip),
      range: percent(range),
    })
  }

  const all = { axis: '', grid: usage.all, name: t('chart.handUsage.grid.all') }
  const foldedTo = { axis: '2', grid: usage.foldedTo, name: t('chart.handUsage.grid.foldedTo') }
  // A lone grid is centred at the size it would have had beside another.
  const panels = SINGLE_GRID_SEATS.has(offset)
    ? [{ ...all, domain: [0.255, 0.745] }]
    : [
        { ...all, domain: [0, 0.49] },
        { ...foldedTo, domain: [0.51, 1] },
      ]

  const traces: Data[] = USAGE_ACTIONS.map(
    action =>
      ({
        type: 'bar',
        name: t(ACTION_STYLE[action].key),
        // Legend only, so every action is always listed whether or not this position has it.
        x: [null],
        y: [null],
        marker: { color: ACTION_STYLE[action].color },
      }) as unknown as Data
  )
  const shapes: Partial<Shape>[] = []
  const annotations: NonNullable<Layout['annotations']>[number][] = []
  const axes: Record<string, unknown> = {}

  for (const { axis, domain, grid, name } of panels) {
    const isEmpty = summarizeGrid(grid).hands === 0
    const base = { ticks: '', showticklabels: false, showgrid: false, zeroline: false, fixedrange: true }

    axes[`xaxis${axis}`] = {
      ...base,
      domain,
      range: [0, SIZE],
      // Or the title sits above the first grid, wherever this one is.
      anchor: `y${axis}`,
      constrain: 'domain',
      side: 'top',
      title: { text: isEmpty ? name : title(name, grid), font: { size: 13 }, standoff: 8 },
    }
    axes[`yaxis${axis}`] = {
      ...base,
      range: [SIZE - 0.5, -0.5],
      anchor: `x${axis}`,
      scaleanchor: `x${axis}`,
      constrain: 'domain',
      constraintoward: 'top',
    }

    if (isEmpty) {
      annotations.push({
        text: t('chart.handUsage.empty.noHands'),
        xref: `x${axis}`,
        yref: `y${axis}`,
        x: SIZE / 2,
        y: (SIZE - 1) / 2,
        showarrow: false,
        font: { size: 13 },
      } as (typeof annotations)[number])
      // Annotations alone do not make Plotly draw a cartesian subplot.
      traces.push({
        type: 'scatter',
        x: [null],
        y: [null],
        xaxis: `x${axis}`,
        yaxis: `y${axis}`,
        showlegend: false,
      } as unknown as Data)
      continue
    }
    traces.push(...gridTraces(grid, axis, t))
    shapes.push(...gridLines(axis))
  }

  return {
    offset,
    position,
    traces,
    layout: {
      title: { text: t('chart.handUsage.title', { position }) },
      height: 720,
      margin: { l: 20, r: 20, t: 90, b: 50 },
      barmode: 'overlay',
      legend: {
        orientation: 'h',
        x: 0.5,
        xanchor: 'center',
        y: -0.02,
        yanchor: 'top',
        // Hiding one action would leave holes in the cells, not rescale them.
        itemclick: false,
        itemdoubleclick: false,
      },
      shapes,
      annotations,
      ...axes,
    },
    caption: [
      t('chart.handUsage.caption.cells'),
      t('chart.handUsage.caption.grids'),
      t('chart.handUsage.caption.counting', { min: MIN_CELL_HANDS }),
      t('chart.handUsage.caption.header'),
    ],
  }
}

/** Below this window width, two grids side by side are too small for their labels. */
export const STACK_BELOW_PX = 900

/**
 * The same figure with its grids one above the other, for a plot `width` pixels wide.
 *
 * The height has to follow the width, because the cells are square.
 */
export function stackGrids(
  { traces, layout }: HandUsageFigure,
  width: number
): { traces: Data[]; layout: Partial<Layout> } {
  const margin = { l: 8, r: 8, t: 80, b: 100 }
  const gap = 50 // room for the second grid's title
  const side = width - margin.l - margin.r
  const source = layout as Record<string, object | undefined>
  const isPair = source.xaxis2 !== undefined
  const plotHeight = isPair ? 2 * side + gap : side
  const fontSize = Math.max(8, Math.min(12, Math.floor((side / SIZE) * 0.4)))

  return {
    traces: traces.map(trace =>
      (trace as { mode?: string }).mode === 'text'
        ? ({
            ...trace,
            textfont: { ...(trace as { textfont?: object }).textfont, size: fontSize },
          } as Data)
        : trace
    ),
    layout: {
      ...layout,
      margin,
      height: plotHeight + margin.t + margin.b,
      legend: { ...layout.legend, y: -10 / plotHeight },
      xaxis: { ...source.xaxis, domain: [0, 1] },
      yaxis: { ...source.yaxis, domain: [1 - side / plotHeight, 1] },
      ...(isPair && {
        xaxis2: { ...source.xaxis2, domain: [0, 1] },
        yaxis2: { ...source.yaxis2, domain: [0, side / plotHeight] },
      }),
    },
  }
}

/** One figure per position, pooled first — the order the position buttons are shown in. */
export async function getHandUsageData(
  handHistories: HandHistory[],
  t: Translate
): Promise<HandUsageFigure[]> {
  const usage = await collectHandUsage(handHistories)
  return POSITIONS.map(([offset, key]) => buildFigure(offset, t(key), usage.get(offset)!, t))
}
