import { describe, it, expect } from 'vitest'
import { filesWithNewData, mergeTournaments, mergeHandHistories } from './useAnalysisWorker'
import { makeTournament, makeHandHistory } from '../test/fixtures'

const at = (day: number) => new Date(2026, 0, day)

describe('mergeTournaments', () => {
  it('appends new tournaments and keeps them sorted by start time', () => {
    const existing = [makeTournament(1, { startTime: at(1) })]
    const merged = mergeTournaments(existing, [
      makeTournament(3, { startTime: at(3) }),
      makeTournament(2, { startTime: at(2) }),
    ])

    expect(merged.map(t => t.id)).toEqual([1, 2, 3])
  })

  it('drops tournaments whose ID is already present', () => {
    const existing = [makeTournament(1)]
    const merged = mergeTournaments(existing, [makeTournament(1), makeTournament(2)])

    expect(merged.map(t => t.id)).toEqual([1, 2])
  })

  it('drops repeats within one batch, keeping the first copy', () => {
    const merged = mergeTournaments([], [
      makeTournament(1, { myRank: 10 }),
      makeTournament(2),
      makeTournament(1, { myRank: 20 }),
    ])

    expect(merged.map(t => t.id)).toEqual([1, 2])
    expect(merged[0].myRank).toBe(10)
  })

  it('gives the same result for files uploaded together and one by one', () => {
    const first = [makeTournament(1, { myRank: 10, startTime: at(2) }), makeTournament(2, { startTime: at(2) })]
    const second = [makeTournament(1, { myRank: 20, startTime: at(1) }), makeTournament(3, { startTime: at(2) })]

    const together = mergeTournaments([], [...first, ...second])
    expect(together).toEqual([first[0], first[1], second[1]])
    expect(mergeTournaments(mergeTournaments([], first), second)).toEqual(together)
  })

  // TournamentCharts treats a changed array identity as "the data changed", so a
  // merge that adds nothing must not hand back a fresh array.
  it('returns the existing array itself when nothing new is added', () => {
    const existing = [makeTournament(1)]

    expect(mergeTournaments(existing, [])).toBe(existing)
    expect(mergeTournaments(existing, [makeTournament(1)])).toBe(existing)
  })

  it('returns a new array, leaving the existing one untouched, when something is added', () => {
    const existing = [makeTournament(1)]
    const merged = mergeTournaments(existing, [makeTournament(2)])

    expect(merged).not.toBe(existing)
    expect(existing).toHaveLength(1)
  })
})

describe('mergeHandHistories', () => {
  it('appends new hands and keeps them sorted by time', () => {
    const existing = [makeHandHistory('TM1', { datetime: at(1) })]
    const merged = mergeHandHistories(existing, [
      makeHandHistory('TM3', { datetime: at(3) }),
      makeHandHistory('TM2', { datetime: at(2) }),
    ])

    expect(merged.map(h => h.id)).toEqual(['TM1', 'TM2', 'TM3'])
  })

  it('drops repeats within one batch, keeping the first copy', () => {
    const merged = mergeHandHistories([], [
      makeHandHistory('TM1', { level: 1 }),
      makeHandHistory('TM2'),
      makeHandHistory('TM1', { level: 2 }),
    ])

    expect(merged.map(h => h.id)).toEqual(['TM1', 'TM2'])
    expect(merged[0].level).toBe(1)
  })

  it('gives the same result for files uploaded together and one by one', () => {
    const first = [makeHandHistory('TM1', { level: 1, datetime: at(2) }), makeHandHistory('TM2', { datetime: at(2) })]
    const second = [makeHandHistory('TM1', { level: 2, datetime: at(1) }), makeHandHistory('TM3', { datetime: at(2) })]

    const together = mergeHandHistories([], [...first, ...second])
    expect(together).toEqual([first[0], first[1], second[1]])
    expect(mergeHandHistories(mergeHandHistories([], first), second)).toEqual(together)
  })

  it('returns the existing array itself when nothing new is added', () => {
    const existing = [makeHandHistory('TM1')]

    expect(mergeHandHistories(existing, [])).toBe(existing)
    expect(mergeHandHistories(existing, [makeHandHistory('TM1')])).toBe(existing)
  })
})

describe('filesWithNewData', () => {
  const files = ['both', 'nothing', 'known', 'hand', 'repeat'].map(name => new File([], name))

  it('matches tournaments and hands to the file they came from', () => {
    const parsed = {
      tournaments: [makeTournament(1), makeTournament(2), makeTournament(1), makeTournament(2)],
      handHistories: [makeHandHistory('TM1'), makeHandHistory('TM2'), makeHandHistory('TM2')],
      errors: [],
      countsByFile: [
        { tournaments: 2, handHistories: 1 },
        { tournaments: 0, handHistories: 0 },
        { tournaments: 1, handHistories: 0 },
        { tournaments: 0, handHistories: 1 },
        { tournaments: 1, handHistories: 1 },
      ],
    }
    const existing = { tournaments: [makeTournament(1)], handHistories: [makeHandHistory('TM1')] }

    const names = filesWithNewData(files, parsed, existing).map(f => f.name)
    expect(names).toEqual(['both', 'hand'])
  })
})
