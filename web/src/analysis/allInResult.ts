/**
 * What an all-in was worth, and what it turned out to be: both read off the cards.
 *
 * They share one yardstick on purpose, the chance (or fact) of holding the best hand among
 * *everyone* at showdown, so a result is always one of the outcomes its equity averages over.
 *
 * The result is not read off the chips collected. Those also hold side pots and uncontested
 * money: a player who loses to a short all-in can still collect the most, and one who beats
 * everybody can collect less than the winner of a side pot they had no stake in. Even a plain
 * chop hands one player the odd chip.
 */

import { EquityResult } from '../wasm/pokercraft_wasm'

/** `hands[0]`'s share of the pot over every way to complete `community`. WASM must be loaded. */
export function showdownEquity(hands: string[][], community: string[]): number {
  const result = new EquityResult(hands, community)
  try {
    return result.getEquity(0)
  } finally {
    result.free()
  }
}

/**
 * The share `hands[0]` actually took: 1 for the best hand, 1/k for a k-way tie, 0 otherwise,
 * averaged over `boards` when the hand was run more than once.
 */
export function actualShare(hands: string[][], boards: string[][]): number {
  if (boards.length === 0 || boards.some(board => board.length !== 5)) {
    throw new Error('An all-in result needs complete boards')
  }
  const total = boards.reduce((sum, board) => sum + showdownEquity(hands, board), 0)
  return total / boards.length
}
