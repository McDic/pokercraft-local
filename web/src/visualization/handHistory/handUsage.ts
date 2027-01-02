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
 * The classifier returns every decision in a hand; this takes the first, so each hand lands in
 * its cell exactly once and the cell adds up to 100%. Free checks in the big blind are
 * left out, because there Hero never had to choose between playing and folding.
 *
 * ## Tallies
 *
 * The grids need folds, which the exported file otherwise leaves out because they are most of
 * its bytes. So hands are first counted by everything a grid can be split by, and
 * both the app and the exported file draw from those counts.
 */

import type { Data, Layout, LayoutAxis, Shape } from 'plotly.js'
import type { PreflopSituation } from '../../analysis/preflopSituation'
import type { Translate, TranslationKey } from '../../i18n'
import { legendHeight, textWidth } from '../textFit'
import { SCOPE_POSITION_KEYS } from './handClassProfit'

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

const OFFSETS = SCOPE_POSITION_KEYS.flatMap(([offset]) => (offset === null ? [] : [offset]))

/**
 * Hands that look the same to the grids, counted: `[code, hands]`.
 *
 * The code packs the fields below into one integer, so that the exported file can carry every
 * fold without growing much.
 */
export type UsageTally = [code: number, hands: number]

/** How many values each packed field can take, in packing order. */
const RADICES = [OFFSETS.length, SIZE, SIZE, USAGE_ACTIONS.length, 2, 2]

function encode(fields: number[]): number {
  return fields.reduce((code, field, i) => code * RADICES[i] + field, 0)
}

function decode(code: number): number[] {
  const fields: number[] = []
  for (let i = RADICES.length - 1; i >= 0; i--) {
    fields[i] = code % RADICES[i]
    code = Math.floor(code / RADICES[i])
  }
  return fields
}

/** Count each hand's first decision. See `Classification.firstDecisions`. */
export function tallyHandUsage(firstDecisions: PreflopSituation[]): UsageTally[] {
  const tallies = new Map<number, number>()
  for (const s of firstDecisions) {
    const action = usageActionOf(s)
    const index = s.cards && cellIndex(s.cards)
    const offset = OFFSETS.indexOf(s.heroOffset)
    if (action === null || index === null || offset < 0) continue

    const code = encode([
      offset,
      ...index,
      USAGE_ACTIONS.indexOf(action),
      s.context === 'unopened' ? 1 : 0,
      s.allIn ? 1 : 0,
    ])
    tallies.set(code, (tallies.get(code) ?? 0) + 1)
  }
  return [...tallies]
}

/** One position's two grids; a `null` offset pools every position. */
export function buildPositionUsage(
  tallies: UsageTally[],
  heroOffset: number | null
): PositionUsage {
  const usage: PositionUsage = { all: emptyGrid(), foldedTo: emptyGrid() }

  for (const [code, hands] of tallies) {
    const [offset, row, col, action, unopened, allIn] = decode(code)
    if (heroOffset !== null && OFFSETS[offset] !== heroOffset) continue

    for (const grid of unopened ? [usage.all, usage.foldedTo] : [usage.all]) {
      const cell = grid[row][col]
      cell.total += hands
      cell.counts[USAGE_ACTIONS[action]] += hands
      if (allIn) cell.allIn[USAGE_ACTIONS[action]] += hands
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

export function getHandUsageData(
  tallies: UsageTally[],
  offset: number | null,
  t: Translate
): HandUsageFigure {
  const usage = buildPositionUsage(tallies, offset)
  const position = t(
    SCOPE_POSITION_KEYS.find(([o]) => o === offset)?.[1] ?? 'position.all'
  )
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
    traces,
    layout: {
      title: { text: t('chart.handUsage.title', { position }) },
      height: 720,
      margin: { l: 20, r: 20, t: 90, b: 50 },
      barmode: 'overlay',
      // There is nothing to zoom, and on a phone a finger on the grid has to scroll the page.
      dragmode: false,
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

/** Below this plot width, two grids side by side are too small for their labels. */
const STACK_BELOW_PX = 830

/** Whether a plot this wide has its grids one above the other. Zero means not on screen. */
export function shouldStackGrids(width: number): boolean {
  return width > 0 && width < STACK_BELOW_PX
}

/**
 * The figure as it should be drawn in a plot `width` pixels wide.
 *
 * The cells are square, so the height has to follow the width, or the grids would leave a blank
 * area below them.
 */
export function fitHandUsage(figure: HandUsageFigure, width: number): HandUsageFigure {
  if (width === 0) return figure
  return shouldStackGrids(width) ? stackGrids(figure, width) : shrinkToGrids(figure, width)
}

/** Side by side, and no taller than the grids are. */
function shrinkToGrids(figure: HandUsageFigure, width: number): HandUsageFigure {
  const { layout } = figure
  const { l = 0, r = 0, t = 0, b = 0 } = layout.margin ?? {}
  const domain = (layout.xaxis2 ?? layout.xaxis)!.domain!
  const side = (domain[1] - domain[0]) * (width - l - r)
  const height = Math.min(layout.height!, Math.round(side + t + b))
  return height === layout.height ? figure : { ...figure, layout: { ...layout, height } }
}

/** A grid's axis, its title shrunk where it would be wider than the plot. */
function fitGridTitle(axis: Partial<LayoutAxis>, width: number): Partial<LayoutAxis> {
  const size = axis.title!.font!.size!
  const shrink = Math.min(1, width / textWidth(axis.title!.text!, size))
  return { ...axis, title: { ...axis.title, font: { size: size * shrink } } }
}

/** One above the other. */
function stackGrids(figure: HandUsageFigure, width: number): HandUsageFigure {
  const { traces, layout } = figure
  const sides = 8
  const side = width - 2 * sides
  const margin = { l: sides, r: sides, t: 80, b: 20 + legendHeight(traces, side) }
  const gap = 50 // room for the second grid's title
  const source = layout as Record<string, object | undefined>
  const isPair = source.xaxis2 !== undefined
  const plotHeight = isPair ? 2 * side + gap : side
  const fontSize = Math.max(8, Math.min(12, Math.floor((side / SIZE) * 0.4)))

  return {
    ...figure,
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
      xaxis: { ...fitGridTitle(layout.xaxis!, side), domain: [0, 1] },
      yaxis: { ...source.yaxis, domain: [1 - side / plotHeight, 1] },
      ...(isPair && {
        xaxis2: { ...fitGridTitle(layout.xaxis2!, side), domain: [0, 1] },
        yaxis2: { ...source.yaxis2, domain: [0, side / plotHeight] },
      }),
    },
  }
}
