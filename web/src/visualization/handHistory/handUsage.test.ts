import { describe, it, expect } from 'vitest'
import type { BetAction, CardString, HandHistory } from '../../types'
import { makeHandHistory } from '../../test/fixtures'
import { identityT } from '../../test/i18n'
import { classifyHandHistories } from '../../analysis/preflopSituation'
import type { UsageCell } from './handUsage'
import {
  MIN_CELL_HANDS,
  buildPositionUsage,
  getHandUsageData,
  shouldStackGrids,
  summarizeGrid,
  fitHandUsage,
  tallyHandUsage,
} from './handUsage'

const BTN = 0
const BB = 2

const act = (
  playerId: string,
  action: BetAction['action'],
  amount = 0,
  isAllIn = false
): BetAction => ({ playerId, action, amount, isAllIn })

/** Three-handed. V1 acts first of the villains, V2 second. */
function hand(
  seat: 'BTN' | 'SB' | 'BB',
  cards: [CardString, CardString],
  actions: BetAction[]
): HandHistory {
  const players = ['V1', 'V2']
  players.splice(['BTN', 'SB', 'BB'].indexOf(seat), 0, 'Hero')
  return makeHandHistory('h', {
    seats: new Map(players.map((id, i) => [i + 1, [id, 2000] as [string, number]])),
    knownCards: new Map([['Hero', cards]]),
    actionsPreflop: [act(players[1], 'blind', 10), act(players[2], 'blind', 20), ...actions],
  })
}

const AKs: [CardString, CardString] = ['Ah', 'Kh']
const open = hand('BTN', AKs, [act('Hero', 'raise', 50)])
const jam = hand('BTN', AKs, [act('Hero', 'raise', 2000, true)])
const fold = hand('BTN', AKs, [act('Hero', 'fold')])
const limp = hand('BTN', AKs, [act('Hero', 'call', 20)])
const flat = hand('BB', AKs, [act('V1', 'raise', 50), act('V2', 'fold'), act('Hero', 'call', 30)])
const threeBet = hand('BB', AKs, [act('V1', 'raise', 50), act('V2', 'fold'), act('Hero', 'raise', 160)])
const freeCheck = hand('BB', AKs, [act('V1', 'call', 20), act('V2', 'fold'), act('Hero', 'check')])

const tally = async (hands: HandHistory[]) =>
  tallyHandUsage((await classifyHandHistories(hands)).firstDecisions)

const usageOf = async (hands: HandHistory[], offset: number | null) =>
  buildPositionUsage(await tally(hands), offset)

const figureOf = async (hands: HandHistory[], offset: number | null) =>
  getHandUsageData(await tally(hands), offset, identityT)

/** AKs: row A, column K. */
const aks = (grid: UsageCell[][]) => grid[0][1]

describe('buildPositionUsage', () => {
  it('sorts each first decision into its action', async () => {
    const hands = [open, jam, fold, limp, flat, threeBet]

    expect(aks((await usageOf(hands, BTN)).all)).toEqual({
      total: 4,
      counts: { raise: 2, limp: 1, fold: 1, call: 0, threeBet: 0 },
      allIn: { raise: 1, limp: 0, fold: 0, call: 0, threeBet: 0 },
    })
    expect(aks((await usageOf(hands, BB)).all).counts).toMatchObject({ call: 1, threeBet: 1 })
    expect(aks((await usageOf(hands, null)).all).total).toBe(6)
  })

  it('tells a limped pot from a raised one', async () => {
    const isoRaise = hand('BB', AKs, [act('V1', 'call', 20), act('V2', 'fold'), act('Hero', 'raise', 80)])
    const overLimp = hand('SB', AKs, [act('V1', 'call', 20), act('Hero', 'call', 10)])
    const { all, foldedTo } = await usageOf([isoRaise, overLimp], null)

    expect(aks(all).counts).toEqual({ raise: 1, limp: 1, call: 0, threeBet: 0, fold: 0 })
    expect(aks(foldedTo).total).toBe(0)
  })

  it('keeps only unopened pots in the folded-to grid', async () => {
    const hands = [open, flat, threeBet]
    expect(aks((await usageOf(hands, BTN)).foldedTo).total).toBe(1)
    expect(aks((await usageOf(hands, BB)).foldedTo).total).toBe(0)
    expect(aks((await usageOf(hands, null)).foldedTo).total).toBe(1)
  })

  it('counts a hand once, by its first decision, when Hero acts twice', async () => {
    const openThenFold = hand('BTN', AKs, [
      act('Hero', 'raise', 50),
      act('V1', 'raise', 160),
      act('V2', 'fold'),
      act('Hero', 'fold'),
    ])
    const cell = aks((await usageOf([openThenFold], BTN)).all)

    expect(cell.total).toBe(1)
    expect(cell.counts.raise).toBe(1)
  })

  it('leaves out free checks', async () => {
    expect(aks((await usageOf([freeCheck], BB)).all).total).toBe(0)
  })

  it('puts suited above the diagonal, offsuit below, pairs on it', async () => {
    const raise = [act('Hero', 'raise', 50)]
    const { all } = await usageOf(
      [
        hand('BTN', ['Kh', 'Ah'], raise),
        hand('BTN', ['Ah', 'Kd'], raise),
        hand('BTN', ['Ah', 'Ad'], raise),
      ],
      BTN
    )
    expect([all[0][1].total, all[1][0].total, all[0][0].total]).toEqual([1, 1, 1])
  })
})

describe('summarizeGrid', () => {
  it('reports VPIP and the combo-weighted range', async () => {
    const { all } = await usageOf([open, fold], BTN)
    expect(summarizeGrid(all)).toEqual({ hands: 2, vpip: 0.5, range: 4 / 1326 })
  })
})

describe('getHandUsageData', () => {
  interface Bar {
    type: string
    name: string
    x: number[]
    base?: number[]
    marker: { opacity: number[] }
  }
  const cellBars = async (hands: HandHistory[], offset: number) => {
    const figure = await figureOf(hands, offset)
    const isFirstGrid = (trace: unknown) => (trace as { xaxis?: string }).xaxis === 'x'
    return (figure.traces.filter(isFirstGrid) as unknown as Bar[]).filter(t => t.type === 'bar')
  }

  it('fills a cell exactly, with the segments end to end', async () => {
    const bars = await cellBars([open, limp, fold, fold], BTN)

    expect(bars.map(b => [b.name, b.base![0], b.x[0]])).toEqual([
      ['raise', 1, 0.25],
      ['limp', 1.25, 0.25],
      ['fold', 1.5, 0.5],
    ])
  })

  it('fades a cell until it has enough hands', async () => {
    const opacity = async (n: number) =>
      (await cellBars(Array<HandHistory>(n).fill(open), BTN))[0].marker.opacity[0]

    expect(await opacity(MIN_CELL_HANDS - 1)).toBeLessThan(1)
    expect(await opacity(MIN_CELL_HANDS)).toBe(1)
  })

  it('is captioned with or without hands', async () => {
    for (const hands of [[], [open]]) {
      expect((await figureOf(hands, null)).caption.length).toBeGreaterThan(0)
    }
  })

  const xAxes = (layout: object) => Object.keys(layout).filter(key => key.startsWith('xaxis'))

  it('gives UTG and the big blind a single grid, and everyone else two', async () => {
    for (const offset of [null, -5, -4, -3, -2, -1, 0, 1, BB]) {
      const { layout } = await figureOf([open, flat], offset)
      expect(xAxes(layout), String(offset)).toHaveLength(offset === -5 || offset === BB ? 1 : 2)
    }
  })

  it('stacks the grids with square cells when narrow', async () => {
    for (const offset of [BTN, BB]) {
      const figure = await figureOf([open, flat], offset)
      const { layout } = fitHandUsage(figure, 340)
      const margin = layout.margin as { l: number; r: number; t: number; b: number }
      const plotWidth = 340 - margin.l - margin.r
      const plotHeight = layout.height! - margin.t - margin.b

      // Each grid's title is drawn on its own x axis, which has to follow its own grid.
      expect(layout.xaxis!.anchor).toBe('y')
      if (layout.xaxis2) expect(layout.xaxis2.anchor).toBe('y2')
      expect(xAxes(layout)).toEqual(xAxes(figure.layout))
      const spans = [layout.yaxis, layout.yaxis2].flatMap(axis => (axis ? [axis.domain!] : []))
      for (const [low, high] of spans) expect((high - low) * plotHeight).toBeCloseTo(plotWidth)
      // First grid on top, with room between for the second one's title.
      if (spans.length === 2) expect(spans[0][0]).toBeGreaterThan(spans[1][1])
    }
  })

  it('leaves no blank area under side-by-side grids', async () => {
    for (const offset of [BTN, BB]) {
      const figure = await figureOf([open, flat], offset)
      for (const width of [850, 1000, 1200]) {
        const { layout } = fitHandUsage(figure, width)
        const margin = layout.margin as { l: number; r: number; t: number; b: number }
        const [from, to] = (layout.xaxis2 ?? layout.xaxis)!.domain!
        const gridSide = (to - from) * (width - margin.l - margin.r)
        expect(Math.abs(layout.height! - margin.t - margin.b - gridSide)).toBeLessThan(1)
      }
      expect(fitHandUsage(figure, 1600)).toBe(figure)
    }
  })

  it('makes room for more legend lines only where the legend wraps', async () => {
    const figure = await figureOf([open, flat], BTN)
    const bottom = (width: number) => fitHandUsage(figure, width).layout.margin!.b!
    expect(bottom(340)).toBeGreaterThan(bottom(800))
  })

  it('leaves dragging to the page, which a finger has to scroll', async () => {
    const figure = await figureOf([open, flat], BTN)
    for (const width of [0, 340, 1000]) expect(fitHandUsage(figure, width).layout.dragmode).toBe(false)
  })

  it('stacks only where there is some room, but not enough', () => {
    expect([0, 340, 1300].map(shouldStackGrids)).toEqual([false, true, false])
  })
})
