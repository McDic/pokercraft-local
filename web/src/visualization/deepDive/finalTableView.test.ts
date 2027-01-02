import { describe, expect, it } from 'vitest'
import type { FinalTableRow } from '../../analysis/finalTable'
import { identityT } from '../../test/i18n'
import { DEFAULT_SORT, getFinalTableView, nextSort, sortRows } from './finalTableView'

function row(
  tournamentId: number,
  name: string,
  day: number,
  entrants: number,
  entryRank: number,
  entryChipRatio: number,
  finish: number
): FinalTableRow {
  return {
    tournamentId, name, entrants, entryRank, entryChipRatio, finish,
    startTime: new Date(2026, 0, day),
    finalTableSize: 9,
    entrySeated: 9,
    reentry: false,
  }
}

// Each column puts these in its own order. Entrants and chip share also differ from text order.
const view = getFinalTableView(
  [
    row(1, 'C', 2, 900, 3, 0.09, 1),
    row(2, 'A', 3, 12000, 2, 0.2, 9),
    row(3, 'B', 1, 1000, 1, 0.1, 5),
  ],
  identityT,
  'en'
)

describe('final table sorting', () => {
  it('starts with the most recent', () => {
    expect(sortRows(view, DEFAULT_SORT).map(r => r.id)).toEqual([2, 1, 3])
  })

  it.each([
    ['date', 0, [2, 1, 3]],
    ['tournament', 1, [2, 3, 1]],
    ['entrants', 2, [2, 3, 1]],
    ['entryRank', 3, [3, 2, 1]],
    ['entryChipRatio', 4, [2, 3, 1]],
    ['finish', 5, [1, 3, 2]],
  ])('sorts %s in its most useful direction first, then reversed', (key, column, ids) => {
    expect(view.columns[column].label).toBe(`deepDive.finalTable.col.${key}`)

    const elsewhere = { column: column === 0 ? 1 : 0, dir: 'asc' as const }
    const first = nextSort(view, elsewhere, column)
    expect(sortRows(view, first).map(r => r.id)).toEqual(ids)
    expect(sortRows(view, nextSort(view, first, column)).map(r => r.id)).toEqual([...ids].reverse())
  })
})
