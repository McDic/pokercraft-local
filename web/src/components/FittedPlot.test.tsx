// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { FittedPlot } from './FittedPlot'
import { DELTA_FITTING, SETTLE_MS, USAGE_FITTING } from '../visualization/fitting'
import { buildDeltaFigure } from '../visualization/handHistory/deltaFigure'
import { getHandUsageData } from '../visualization/handHistory/handUsage'
import { identityT } from '../test/i18n'

const plot = vi.hoisted(() => ({ mounts: 0, height: 0, layouts: new Set<object>() }))
vi.mock('./plot', () => ({
  default: function Plot({ layout }: { layout: { height: number; xaxis2?: { domain: number[] } } }) {
    useEffect(() => {
      plot.mounts++
    }, [])
    useEffect(() => {
      plot.height = layout.height
      plot.layouts.add(layout)
      // As Plotly does, to keep the cells square.
      if (layout.xaxis2) layout.xaxis2.domain = [0.6, 0.9]
    })
    return null
  },
}))

let root: Root
let resize: (width: number) => void

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  plot.mounts = 0
  plot.layouts.clear()
  vi.useFakeTimers()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: (entries: unknown[]) => void) {
        resize = width =>
          act(() => {
            callback([{ contentRect: { width } }])
            vi.advanceTimersByTime(SETTLE_MS)
          })
      }
      observe() {}
      disconnect() {}
    }
  )
  root = createRoot(document.createElement('div'))
})

afterEach(() => {
  act(() => root.unmount())
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('stacks when narrow, and is not rebuilt by its tab being hidden and shown', () => {
  const figure = getHandUsageData([], null, identityT)
  act(() => root.render(<FittedPlot figure={figure} fitting={USAGE_FITTING} />))
  expect(plot.height).toBe(figure.layout.height)

  resize(340)
  const stacked = plot.height
  expect(stacked).not.toBe(figure.layout.height)
  expect(plot.mounts).toBe(2)

  resize(0)
  resize(340)
  expect(plot.height).toBe(stacked)
  expect(plot.mounts).toBe(2)

  resize(1300)
  expect(plot.height).toBe(figure.layout.height)
})

it('gives each width the same height every time, whatever Plotly writes into the layout', () => {
  const figure = getHandUsageData([], null, identityT)
  act(() => root.render(<FittedPlot figure={figure} fitting={USAGE_FITTING} />))
  const heights = [1500, 1100, 900, 1100, 1500].map(width => {
    resize(width)
    return plot.height
  })
  expect(heights).toEqual([...heights].reverse())
  expect(new Set(heights).size).toBe(3)
})

it('does not redraw a chart that the new width leaves as it is', () => {
  const row = { label: 'Open raise', n: 40, mean: 1, ci95: 0.5, total: 40 }
  const figure = buildDeltaFigure([row], { title: '', caption: [], leftMargin: 300 }, identityT)
  act(() => root.render(<FittedPlot figure={figure} fitting={DELTA_FITTING} />))
  for (const width of [1500, 1200, 900]) resize(width)
  expect(plot.layouts.size).toBe(1)
})
