import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HandHistory } from '../../types'
import type { EquityWorkerInput } from '../../workers/equityWorker'
import { makeHandHistory } from '../../test/fixtures'
import { collectAllInDataAsync } from './allInEquityAsync'

/** Collects the hands it is sent and answers with no results. */
let sent: EquityWorkerInput['hands'] = []
class RecordingWorker {
  onmessage: ((e: MessageEvent) => void) | null = null
  postMessage(input: EquityWorkerInput) {
    sent.push(...input.hands)
    queueMicrotask(() => this.onmessage?.({ data: { type: 'result', data: [] } } as MessageEvent))
  }
  terminate() {}
}

async function handsSent(h: HandHistory) {
  sent = []
  vi.stubGlobal('Worker', RecordingWorker)
  await collectAllInDataAsync([h])
  return sent
}

const allIn = (overrides: Partial<HandHistory>) =>
  makeHandHistory('h1', {
    seats: new Map([[1, ['Hero', 1000]], [2, ['short', 200]], [3, ['big', 2000]]]),
    knownCards: new Map([['Hero', ['As', 'Ah']], ['short', ['Ks', 'Kh']], ['big', ['Qs', 'Qh']]]),
    allIned: new Map([['Hero', 'preflop'], ['short', 'preflop']]),
    communityCards: ['2c', '3d', '7h', '8s', 'Kc'],
    ...overrides,
  })

afterEach(() => vi.unstubAllGlobals())

describe('the all-in hands sent to the equity workers', () => {
  // Hero loses the main pot to the short stack and collects the larger side pot. The chips
  // alone read as a win, so the boards have to go along for the worker to score.
  it('carry the final board rather than a result guessed from the chips', async () => {
    const [hand] = await handsSent(allIn({ wons: new Map([['Hero', 1600], ['short', 600]]) }))
    expect(hand.boards).toEqual([['2c', '3d', '7h', '8s', 'Kc']])
    expect(hand).not.toHaveProperty('actualResult')
  })

  it('carry every board of a hand run more than once', async () => {
    const second = ['4c', '5d', '9h', 'Ts', 'Jc']
    const [hand] = await handsSent(allIn({ extraBoards: [second] }))
    expect(hand.boards).toEqual([['2c', '3d', '7h', '8s', 'Kc'], second])
  })

  it('leave out a hand with an unfinished board', async () => {
    expect(await handsSent(allIn({ communityCards: ['2c', '3d', '7h', '8s'] }))).toEqual([])
    expect(await handsSent(allIn({ extraBoards: [['2c', '3d', '7h']] }))).toEqual([])
  })

  it('leave out a hand where somebody never showed', async () => {
    const knownCards: HandHistory['knownCards'] = new Map([['Hero', ['As', 'Ah']], ['short', ['Ks', 'Kh']]])
    expect(await handsSent(allIn({ knownCards }))).toEqual([])
  })
})
