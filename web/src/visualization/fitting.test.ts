// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { SETTLE_MS, keepLabelsOnTap, watchWidth } from './fitting'

it('cancels the browser follow-up to a tap on the plot area only', () => {
  const box = document.createElement('div')
  box.innerHTML = '<i class="nsewdrag"></i><i class="legend"></i>'
  const [plotArea, legend] = box.children
  /** Whether the event was cancelled. */
  const touchEnd = (target: Element, cancelable = true) =>
    !target.dispatchEvent(new Event('touchend', { bubbles: true, cancelable }))

  const stop = keepLabelsOnTap(box)
  expect(touchEnd(plotArea)).toBe(true)
  expect(touchEnd(legend)).toBe(false)
  expect(touchEnd(plotArea, false)).toBe(false) // the end of a scroll

  stop()
  expect(touchEnd(plotArea)).toBe(false)
})

it('reports the first width at once, then only widths that settle', () => {
  let tell: (width: number) => void = () => {}
  vi.useFakeTimers()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: (entries: unknown[]) => void) {
        tell = width => callback([{ contentRect: { width } }])
      }
      observe() {}
      disconnect() {}
    }
  )
  try {
    const seen: number[] = []
    const stop = watchWidth(document.createElement('div'), width => seen.push(width))
    tell(0)
    tell(1000)
    expect(seen).toEqual([1000])

    for (const width of [990, 980, 970]) tell(width)
    expect(seen).toEqual([1000])
    vi.advanceTimersByTime(SETTLE_MS)
    expect(seen).toEqual([1000, 970])

    tell(960)
    tell(970) // back where it was
    vi.advanceTimersByTime(SETTLE_MS)
    expect(seen).toEqual([1000, 970])

    tell(900)
    stop()
    vi.advanceTimersByTime(SETTLE_MS)
    expect(seen).toEqual([1000, 970])
  } finally {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})
