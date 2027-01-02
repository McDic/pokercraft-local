// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { SituationCharts, type SituationChartsRef } from './SituationCharts'
import type { HandHistory } from '../types'
import { classifyHandHistories, type Classification } from '../analysis/preflopSituation'
import en from '../i18n/locales/en.json'
import { makeHandHistory } from '../test/fixtures'
import { EXPECTED_OUTLINE, controlOutline } from '../test/controlOutline'

vi.mock('./plot', () => ({ default: () => null }))
vi.mock('../analysis/preflopSituation', async original => {
  const real = await original<typeof import('../analysis/preflopSituation')>()
  return { ...real, classifyHandHistories: vi.fn(real.classifyHandHistories) }
})

let container: HTMLElement
let root: Root
const ref = createRef<SituationChartsRef>()
const show = (hands: HandHistory[]) =>
  act(async () => root.render(<SituationCharts ref={ref} handHistories={hands} />))

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  vi.restoreAllMocks()
})

it('hangs each chart from the controls that affect it', async () => {
  await show([makeHandHistory('h1')])
  expect(controlOutline(container)).toEqual(EXPECTED_OUTLINE)
})

it('shows progress instead of bare controls until the hands are classified', async () => {
  let report: (done: number) => void = () => {}
  let finish: (result: Classification) => void = () => {}
  vi.mocked(classifyHandHistories).mockImplementationOnce((_, onProgress) => {
    report = onProgress!
    return new Promise(resolve => (finish = resolve))
  })

  await show([makeHandHistory('h1'), makeHandHistory('h2')])
  act(() => report(1))
  expect(container.querySelector('.progress-message')!.textContent).toContain('1/2')
  expect(container.querySelector('select')).toBeNull()
  expect(ref.current!.isComputing()).toBe(true)

  await act(async () => finish({ situations: [], firstDecisions: [], droppedHands: 0 }))
  expect(container.querySelector('.chart-loading')).toBeNull()
  expect(controlOutline(container)).toEqual(EXPECTED_OUTLINE)
})

it('says so when classifying fails, and recovers on the next upload', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.mocked(classifyHandHistories).mockRejectedValueOnce(new Error('broken hand'))

  await show([makeHandHistory('h1')])
  expect(container.querySelector('[role=alert]')!.textContent).toBe(en['chart.situation.failed'])
  expect(container.querySelector('.chart-loading')).toBeNull()
  expect(ref.current!.isComputing()).toBe(false)

  await show([makeHandHistory('h1'), makeHandHistory('h2')])
  expect(container.querySelector('[role=alert]')).toBeNull()
  expect(controlOutline(container)).toEqual(EXPECTED_OUTLINE)
})

it('does not pass off the charts of an earlier upload after a failure', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await show([makeHandHistory('h1')])
  expect(ref.current!.getExportPayload()).not.toBeNull()

  vi.mocked(classifyHandHistories).mockRejectedValueOnce(new Error('broken hand'))
  await show([makeHandHistory('h1'), makeHandHistory('h2')])
  expect(container.querySelector('[role=alert]')).not.toBeNull()
  expect(container.querySelector('select')).toBeNull()
  expect(ref.current!.getExportPayload()).toBeNull()
})
