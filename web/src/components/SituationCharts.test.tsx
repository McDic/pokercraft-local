// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { SituationCharts } from './SituationCharts'
import { makeHandHistory } from '../test/fixtures'
import { EXPECTED_OUTLINE, controlOutline } from '../test/controlOutline'

vi.mock('./plot', () => ({ default: () => null }))

it('hangs each chart from the controls that affect it', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const container = document.createElement('div')
  const root = createRoot(container)
  const hands = [makeHandHistory('h1')]

  await act(async () => root.render(<SituationCharts handHistories={hands} />))
  expect(controlOutline(container)).toEqual(EXPECTED_OUTLINE)

  act(() => root.unmount())
})
