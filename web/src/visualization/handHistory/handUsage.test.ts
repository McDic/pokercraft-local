import { describe, it, expect } from 'vitest'
import type { BetAction, CardString, HandHistory } from '../../types'
import { makeHandHistory } from '../../test/fixtures'
import { identityT } from '../../test/i18n'
import type { UsageCell } from './handUsage'
import { MIN_CELL_HANDS, collectHandUsage, getHandUsageData, stackGrids, summarizeGrid } from './handUsage'

const BTN = 0
const BB = 2

const act = (
  playerId: string,
  action: BetAction['action'],
  amount = 0,
  isAllIn = false
): BetAction => ({ playerId, action, amount, isAllIn })

/** Three-handed, with Hero on the button or in the big blind. */
function hand(
  seat: 'BTN' | 'BB',
  cards: [CardString, CardString],
  actions: BetAction[]
): HandHistory {
  const players = seat === 'BTN' ? ['Hero', 'V1', 'V2'] : ['V1', 'V2', 'Hero']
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

/** AKs: row A, column K. */
const aks = (grid: UsageCell[][]) => grid[0][1]

describe('collectHandUsage', () => {
  it('sorts each first decision into its action', async () => {
    const usage = await collectHandUsage([open, jam, fold, limp, flat, threeBet])

    expect(aks(usage.get(BTN)!.all)).toMatchObject({
      total: 4,
      counts: { raise: 2, limp: 1, fold: 1, call: 0, threeBet: 0 },
      allIn: { raise: 1 },
    })
    expect(aks(usage.get(BB)!.all).counts).toMatchObject({ call: 1, threeBet: 1 })
    expect(aks(usage.get(null)!.all).total).toBe(6)
  })

  it('keeps only unopened pots in the folded-to grid', async () => {
    const usage = await collectHandUsage([open, flat, threeBet])

    expect(aks(usage.get(BTN)!.foldedTo).total).toBe(1)
    expect(aks(usage.get(BB)!.foldedTo).total).toBe(0)
    expect(aks(usage.get(null)!.foldedTo).total).toBe(1)
  })

  it('counts a hand once, by its first decision, when Hero acts twice', async () => {
    const openThenFold = hand('BTN', AKs, [
      act('Hero', 'raise', 50),
      act('V1', 'raise', 160),
      act('V2', 'fold'),
      act('Hero', 'fold'),
    ])
    const cell = aks((await collectHandUsage([openThenFold])).get(BTN)!.all)

    expect(cell.total).toBe(1)
    expect(cell.counts.raise).toBe(1)
  })

  it('leaves out free checks', async () => {
    expect(aks((await collectHandUsage([freeCheck])).get(BB)!.all).total).toBe(0)
  })

  it('puts suited above the diagonal, offsuit below, pairs on it', async () => {
    const raise = [act('Hero', 'raise', 50)]
    const { all } = (
      await collectHandUsage([
        hand('BTN', ['Kh', 'Ah'], raise),
        hand('BTN', ['Ah', 'Kd'], raise),
        hand('BTN', ['Ah', 'Ad'], raise),
      ])
    ).get(BTN)!

    expect([all[0][1].total, all[1][0].total, all[0][0].total]).toEqual([1, 1, 1])
  })
})

describe('summarizeGrid', () => {
  it('reports VPIP and the combo-weighted range', async () => {
    const { all } = (await collectHandUsage([open, fold])).get(BTN)!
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
    const figure = (await getHandUsageData(hands, identityT)).find(f => f.offset === offset)!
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

  it('has a captioned figure per position, with or without hands', async () => {
    for (const hands of [[], [open]]) {
      const figures = await getHandUsageData(hands, identityT)
      expect(figures.map(f => f.offset)).toEqual([null, -5, -4, -3, -2, -1, 0, 1, 2])
      for (const f of figures) expect(f.caption.length).toBeGreaterThan(0)
    }
  })

  const xAxes = (layout: object) => Object.keys(layout).filter(key => key.startsWith('xaxis'))

  it('gives UTG and the big blind a single grid, and everyone else two', async () => {
    const figures = await getHandUsageData([open, flat], identityT)
    const single = figures.filter(f => xAxes(f.layout).length === 1).map(f => f.offset)
    expect(single).toEqual([-5, BB])
  })

  it('stacks the grids with square cells when narrow', async () => {
    const figures = await getHandUsageData([open, flat], identityT)
    for (const offset of [BTN, BB]) {
      const figure = figures.find(f => f.offset === offset)!
      const { layout } = stackGrids(figure, 340)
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
})
