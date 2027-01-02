import type { Data } from 'plotly.js'
import { expect, it } from 'vitest'
import { legendHeight } from './textFit'

const entries = (legendgroup?: string) =>
  ['Beat folding', 'Lost to folding', 'Inconclusive'].map(name => ({ name, legendgroup }) as Data)

it('grows the legend as it wraps, and leaves out entries it does not show', () => {
  const [wide, medium, narrow] = [1000, 300, 100].map(width => legendHeight(entries(), width))
  expect(wide).toBeLessThan(medium)
  expect(medium).toBeLessThan(narrow)

  const hidden = { name: 'A name long enough to wrap any legend', showlegend: false } as Data
  expect(legendHeight([...entries(), hidden], 1000)).toBe(wide)
})

it('allows for the gap between groups only where there are groups', () => {
  expect(legendHeight(entries('a'), 100)).toBeGreaterThan(legendHeight(entries(), 100))
  expect(legendHeight(entries('a'), 1000)).toBe(legendHeight(entries(), 1000))
})
