import { describe, it, expect } from 'vitest'
import type { HandHistory } from '../../types'
import { getChipHistoriesData } from './chipHistories'
import { getHandUsageHeatmapsData } from './handUsageHeatmaps'
import { createAllInEquityChart } from './allInEquityAsync'
import { identityT } from '../../test/i18n'
import type { Translate } from '../../i18n'

// Helper to create a minimal hand history for testing
function createMockHandHistory(overrides: Partial<HandHistory> = {}): HandHistory {
  const baseHH: HandHistory = {
    id: 'TM00001',
    tournamentId: 1,
    tournamentName: 'Test Tournament',
    level: 1,
    sb: 10,
    bb: 20,
    datetime: new Date('2024-01-01T12:00:00'),
    buttonSeat: 1,
    sbSeat: 2,
    bbSeat: 3,
    maxSeats: 6,
    tableId: '1',
    seats: new Map([
      [1, ['Player1', 1000]],
      [2, ['Player2', 1000]],
      [3, ['Hero', 1000]],
    ]),
    knownCards: new Map([
      ['Hero', ['As', 'Kh']],
    ]),
    wons: new Map(),
    communityCards: [],
    extraBoards: [],
    actionsPreflop: [],
    actionsFlop: [],
    actionsTurn: [],
    actionsRiver: [],
    uncalledReturned: null,
    allIned: new Map(),
  }

  return { ...baseHH, ...overrides }
}

describe('chipHistories', () => {
  it('should return only danger line for empty input', async () => {
    const result = await getChipHistoriesData([], identityT)
    // Should only have the danger line trace when no data
    expect(result.traces.length).toBeLessThanOrEqual(1)
  })

  it('should generate traces for hand histories', async () => {
    const hh1 = createMockHandHistory({
      id: 'TM00001',
      wons: new Map([['Hero', 50]]),
    })
    hh1.actionsPreflop = [
      { playerId: 'Hero', action: 'blind', amount: 20, isAllIn: false },
      { playerId: 'Hero', action: 'raise', amount: 50, isAllIn: false },
    ]

    const hh2 = createMockHandHistory({
      id: 'TM00002',
      datetime: new Date('2024-01-01T12:30:00'),
      wons: new Map([['Hero', 100]]),
    })
    hh2.actionsPreflop = [
      { playerId: 'Hero', action: 'blind', amount: 20, isAllIn: false },
      { playerId: 'Hero', action: 'call', amount: 30, isAllIn: false },
    ]

    const result = await getChipHistoriesData([hh1, hh2], identityT)
    // Should have at least the chip history line + danger line
    expect(result.traces.length).toBeGreaterThan(0)
    expect(result.layout.title).toEqual({ text: 'chart.chipHistories.title' })
  })

  // The per-tournament chip lines are a WebGL trace (`scattergl`) — ~943 lines / ~76k points on
  // real data, the only heavy trace here. The danger line, survival curve, and death-threshold bar
  // stay non-gl: one trace each, and the survival curve needs `fill` (gl's weak spot). The danger
  // line and survival curve also share `mode:'lines'` with the chip lines, so they're identified by
  // name, not mode.
  it('uses WebGL only for the per-tournament chip lines, SVG for the overlays', async () => {
    const hh1 = createMockHandHistory({ id: 'TM00001', tournamentId: 1, wons: new Map([['Hero', 50]]) })
    const hh2 = createMockHandHistory({ id: 'TM00002', tournamentId: 2, wons: new Map([['Hero', 100]]) })

    const { traces } = await getChipHistoriesData([hh1, hh2], identityT)
    const typeOf = (name: string) =>
      (traces.find(tr => (tr as { name?: string }).name === name) as { type?: string } | undefined)
        ?.type

    // Every gl trace is a per-tournament chip line (mode 'lines'), and there is at least one.
    const gl = traces.filter(tr => (tr as { type?: string }).type === 'scattergl')
    expect(gl.length).toBeGreaterThan(0)
    for (const tr of gl) expect((tr as { mode?: string }).mode).toBe('lines')

    // The overlays stay off the WebGL layer.
    expect(typeOf('chart.chipHistories.legend.dangerLine')).toBe('scatter')
    expect(typeOf('chart.chipHistories.legend.survivalRate')).toBe('scatter')
    expect(typeOf('chart.chipHistories.legend.deathThreshold')).toBe('bar')
  })
})

describe('handUsageHeatmaps', () => {
  it('should return empty traces for empty input', async () => {
    const result = await getHandUsageHeatmapsData([], identityT)
    // Even with empty input, we still generate the 9 heatmaps (just with no data)
    expect(result.traces).toHaveLength(9)
  })

  it('should generate heatmaps with hand data', async () => {
    const hh = createMockHandHistory()
    hh.actionsPreflop = [
      { playerId: 'Hero', action: 'blind', amount: 20, isAllIn: false },
      { playerId: 'Hero', action: 'raise', amount: 60, isAllIn: false },
    ]

    const result = await getHandUsageHeatmapsData([hh], identityT)
    expect(result.traces).toHaveLength(9) // 8 positions + all
    expect(result.layout.title).toEqual({ text: 'chart.handUsage.title' })
  })
})

// Note: allInEquity tests require WASM initialization which isn't available in unit tests.
// The functionality is tested through integration tests. (createAllInEquityChart itself is pure —
// it draws pre-computed data — so it can be exercised directly below.)

// Every hand-history chart carries its own explanatory caption, shown above the figure and in the
// export, present both with data and on the no-data path.
describe('every hand-history chart ships a caption', () => {
  const hh = createMockHandHistory({ id: 'X1', tournamentId: 1 })

  it('chip histories: caption present with data and empty', async () => {
    expect((await getChipHistoriesData([hh], identityT)).caption.length).toBeGreaterThan(0)
    expect((await getChipHistoriesData([], identityT)).caption.length).toBeGreaterThan(0)
  })

  it('hand usage: caption present with data and empty', async () => {
    expect((await getHandUsageHeatmapsData([hh], identityT)).caption.length).toBeGreaterThan(0)
    expect((await getHandUsageHeatmapsData([], identityT)).caption.length).toBeGreaterThan(0)
  })

  it('all-in equity: caption present with data and empty', () => {
    const withData = createAllInEquityChart(
      [
        {
          handId: 'h',
          tournamentId: 1,
          allInStreet: 'preflop',
          equity: 0.5,
          actualResult: 1,
          communityAtAllIn: [],
        },
      ],
      { lower: -0.31, middle: 0, upper: 0.31, tail: 0.5 },
      identityT
    )
    expect(withData.caption.length).toBeGreaterThan(0)
    expect(createAllInEquityChart([], 'no-data', identityT).caption.length).toBeGreaterThan(0)
  })
})

describe('all-in equity luck score text', () => {
  const allIn = {
    handId: 'h',
    tournamentId: 1,
    allInStreet: 'preflop' as const,
    equity: 0.8,
    actualResult: 1,
    communityAtAllIn: [],
  }
  /** The values the luck line and the range line were built from, and the annotation. */
  const luckValues = (scores: Parameters<typeof createAllInEquityChart>[1]) => {
    const values: Record<string, Record<string, unknown> | undefined> = {}
    const t = ((key: string, v?: Record<string, unknown>) => {
      values[key] = v
      return key
    }) as unknown as Translate
    const { layout } = createAllInEquityChart([allIn], scores, t)
    return {
      score: values['chart.allInEquity.luck.score'],
      range: values['chart.allInEquity.luck.range'],
      text: layout.annotations?.[0]?.text,
    }
  }

  it('shows the middle score, with the range it sits in on a line of its own', () => {
    // One all-in won at 80%: the upper end is infinite, the middle is not.
    const won = luckValues({ lower: -0.8416, middle: 0.2533, upper: Infinity, tail: 0.4 })
    expect(won.score).toEqual({ score: '0.25', tail: '40.0' })
    expect(won.range).toEqual({ lower: '-0.84', upper: '∞' })
    // An annotation does not wrap: the range is a second line, not more of the first.
    expect(won.text).toBe('chart.allInEquity.annotation.summary<br>chart.allInEquity.luck.range')
    expect(luckValues({ lower: -Infinity, middle: -0.1257, upper: 1.2816, tail: 0.55 }).range).toEqual({
      lower: '-∞',
      upper: '1.28',
    })
  })

  it('reads a score a hair below 0 as 0.00, not -0.00', () => {
    // A result right on expectation comes out of the core at about -3e-16.
    const onExpectation = luckValues({ lower: -0.004, middle: -2.78e-16, upper: 0.3, tail: 0.5 })
    expect(onExpectation.score).toEqual({ score: '0.00', tail: '50.0' })
    expect(onExpectation.range).toEqual({ lower: '0.00', upper: '0.30' })
    expect(luckValues({ lower: -0.3, middle: -0.006, upper: 0.3, tail: 0.5024 }).score?.score).toBe('-0.01')
  })

  it('shows no score and no range when there is none', () => {
    for (const none of ['no-data', 'failed'] as const) {
      const { score, range, text } = luckValues(none)
      expect(score).toBeUndefined()
      expect(range).toBeUndefined()
      expect(text).toBe('chart.allInEquity.annotation.summary')
    }
  })
})
