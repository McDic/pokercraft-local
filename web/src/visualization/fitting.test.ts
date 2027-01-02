// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { keepLabelsOnTap } from './fitting'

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
