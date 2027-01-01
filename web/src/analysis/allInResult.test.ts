// Runs the real WASM: the point is that results agree with the equities they are scored against.
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { initSync } from '../wasm/pokercraft_wasm'
import { actualShare, showdownEquity } from './allInResult'

beforeAll(() => {
  initSync({ module: readFileSync(join(process.cwd(), 'src/wasm/pokercraft_wasm_bg.wasm')) })
})

const AA = ['As', 'Ah']
const KK = ['Ks', 'Kh']
const QQ = ['Qs', 'Qh']
const BLANK = ['2c', '3d', '7h', '8s', 'Jc']
const KING = ['2c', '3d', '7h', '8s', 'Kc']

describe('actualShare', () => {
  it('is 1 for the best hand and 0 for any other', () => {
    expect(actualShare([AA, KK, QQ], [BLANK])).toBe(1)
    expect(actualShare([KK, AA, QQ], [BLANK])).toBe(0)
  })

  it('splits a tie between everyone tied', () => {
    const royal = ['Tc', 'Jc', 'Qc', 'Kc', 'Ac']
    expect(actualShare([AA, KK], [royal])).toBe(1 / 2)
    expect(actualShare([AA, KK, QQ], [royal])).toBeCloseTo(1 / 3, 12)
  })

  it('averages the boards of a hand run more than once', () => {
    expect(actualShare([AA, KK], [BLANK, KING])).toBe(1 / 2)
    expect(actualShare([AA, KK], [KING, KING])).toBe(0)
  })

  it('refuses a board that is missing or unfinished instead of calling it a loss', () => {
    expect(() => actualShare([AA, KK], [])).toThrow()
    expect(() => actualShare([AA, KK], [BLANK.slice(0, 4)])).toThrow()
    expect(() => actualShare([AA, KK], [BLANK, []])).toThrow()
  })
})

describe('showdownEquity', () => {
  it('averages the results of every river', () => {
    // Kings win on the two kings left in 44 cards.
    expect(showdownEquity([KK, AA], ['2c', '3d', '7h', '8s'])).toBeCloseTo(2 / 44, 12)
  })
})
