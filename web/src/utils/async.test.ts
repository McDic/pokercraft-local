import { afterEach, expect, it, vi } from 'vitest'
import { createTimeSlicer } from './async'

afterEach(() => vi.restoreAllMocks())

it('gives way only once enough work has gone by, then starts a new stretch', async () => {
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const giveWay = createTimeSlicer()

  now = 5
  expect(giveWay()).toBeNull()

  now = 50
  const pause = giveWay()
  expect(pause).toBeInstanceOf(Promise)
  now = 500 // time spent waiting is not work
  await pause
  expect(giveWay()).toBeNull()

  now = 550
  expect(giveWay()).toBeInstanceOf(Promise)
})
