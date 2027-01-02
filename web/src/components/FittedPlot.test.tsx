// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { FittedPlot } from './FittedPlot'
import { USAGE_FITTING } from '../visualization/fitting'
import { getHandUsageData } from '../visualization/handHistory/handUsage'
import { identityT } from '../test/i18n'

const plot = vi.hoisted(() => ({ mounts: 0, height: 0 }))
vi.mock('./plot', () => ({
  default: function Plot({ layout }: { layout: { height: number } }) {
    useEffect(() => {
      plot.mounts++
    }, [])
    useEffect(() => {
      plot.height = layout.height
    })
    return null
  },
}))

let root: Root
let resize: (width: number) => void

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  plot.mounts = 0
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: (entries: unknown[]) => void) {
        resize = width => act(() => callback([{ contentRect: { width } }]))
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
