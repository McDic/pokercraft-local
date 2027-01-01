// Drives the worker's message handler with the real WASM, on this thread.
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EquityWorkerInput, EquityWorkerOutput } from './equityWorker'

vi.mock('../wasm/pokercraft_wasm', async importOriginal => {
  const wasm = await importOriginal<typeof import('../wasm/pokercraft_wasm')>()
  const file = join(process.cwd(), 'src/wasm/pokercraft_wasm_bg.wasm')
  return { ...wasm, default: async () => wasm.initSync({ module: readFileSync(file) }) }
})

const posted: EquityWorkerOutput[] = []

beforeAll(async () => {
  vi.stubGlobal('self', { location: { origin: 'http://localhost' }, postMessage: (m: EquityWorkerOutput) => posted.push(m) })
  vi.stubGlobal('fetch', async () => ({ ok: false })) // no preflop cache
  await import('./equityWorker')
})

afterAll(() => vi.unstubAllGlobals())

it('scores each hand by its own boards, and drops one it cannot score', async () => {
  const TURN = ['2c', '3d', '7h', '8s']
  const hand = (handId: string, boards: string[][]): EquityWorkerInput['hands'][number] => ({
    handId,
    tournamentId: 1,
    allInStreet: 'turn',
    heroCards: ['As', 'Ah'],
    opponents: [['Ks', 'Kh']],
    communityAtAllIn: TURN,
    boards,
  })
  const win = [...TURN, 'Jc']
  const loss = [...TURN, 'Kc']
  const data: EquityWorkerInput = {
    type: 'calculate',
    hands: [hand('won', [win]), hand('lost', [loss]), hand('twice', [win, loss]), hand('unfinished', [TURN])],
  }
  await self.onmessage!({ data } as MessageEvent)

  const result = posted.find(m => m.type === 'result')
  expect(result?.data.map(d => [d.handId, d.actualResult])).toEqual([['won', 1], ['lost', 0], ['twice', 0.5]])
  for (const d of result!.data) expect(d.equity).toBeCloseTo(42 / 44, 12)
})
