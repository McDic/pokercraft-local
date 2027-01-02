// @vitest-environment jsdom
/** Deep Dive as it runs inside the downloaded file, against what the app shows. */
import { act, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DeepDiveCharts, type DeepDiveChartsRef } from '../components/DeepDiveCharts'
import { makeHandHistory, makeTournament } from '../test/fixtures'
import { mount, type DeepDiveExport } from './deepDiveRuntime'

vi.mock('../components/plot', () => ({ default: () => null }))

const react = vi.fn(() => Promise.resolve())
let container: HTMLDivElement
let root: Root
let ref: React.RefObject<DeepDiveChartsRef | null>

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  react.mockClear()
  ;(window as unknown as { Plotly: unknown }).Plotly = { react, purge: vi.fn() }
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  ref = createRef()

  // Three final tables. Every column orders them differently from at least one other.
  const specs = [
    { id: 100, name: 'Beta', day: 1, rank: 8, field: 1000, hero: 500, myEntries: 1 },
    { id: 200, name: 'Alpha <b>', day: 2, rank: 3, field: 500, hero: 50, myEntries: 1 },
    { id: 300, name: 'Gamma', day: 3, rank: 1, field: 12000, hero: 5000, myEntries: 2 },
  ]
  const tournaments = specs.map(s =>
    makeTournament(s.id, {
      name: s.name,
      myRank: s.rank,
      totalPlayers: s.field,
      myEntries: s.myEntries,
      startTime: new Date(2026, 0, s.day),
    })
  )
  const hands = specs.map(s =>
    makeHandHistory(`TM${s.id}`, {
      tournamentId: s.id,
      datetime: new Date(2026, 0, s.day),
      tableId: 'A',
      maxSeats: 9,
      seats: new Map<number, [string, number]>([
        [1, ['Hero', s.hero]],
        [2, ['a', 100]],
        [3, ['b', 900]],
      ]),
    })
  )
  act(() => root.render(<DeepDiveCharts ref={ref} tournaments={tournaments} handHistories={hands} />))
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

/** The download, having gone through JSON as the real one does. */
function openDownload(): HTMLElement {
  const page = document.createElement('div')
  const payload = ref.current!.getExportPayload()
  mount(page, JSON.parse(JSON.stringify(payload)) as DeepDiveExport)
  return page
}

const table = (page: HTMLElement) => page.querySelector('.deep-dive-table-wrap')!.outerHTML
const headers = (page: HTMLElement) => [...page.querySelectorAll<HTMLElement>('.sort-header')]

describe('the exported Deep Dive', () => {
  it('shows the same table as the app, after any click', () => {
    const page = openDownload()
    expect(page.querySelectorAll('tbody tr')).toHaveLength(3)
    expect(table(page)).toBe(table(container))

    for (let i = 0; i < headers(page).length; i++) {
      for (let click = 0; click < 2; click++) {
        act(() => headers(container)[i].click())
        headers(page)[i].click()
        expect(table(page)).toBe(table(container))
      }
    }
  })

  it('opens sorted as the table was on screen', () => {
    act(() => headers(container)[1].click())
    const page = openDownload()
    expect(page.querySelector('tbody tr')?.textContent).toContain('Alpha <b>')
    expect(table(page)).toBe(table(container))
  })

  it('carries every caption and both late-registration figures', () => {
    const page = openDownload()
    const captions = (box: HTMLElement) =>
      [...box.querySelectorAll('.chart-caption')].map(p => p.textContent)
    expect(captions(page)).toEqual(captions(container))
    expect(react).toHaveBeenCalledTimes(2)
  })

  it('still shows the table when Plotly did not load', () => {
    delete (window as unknown as { Plotly?: unknown }).Plotly
    const page = openDownload()
    expect(page.querySelectorAll('tbody tr')).toHaveLength(3)
    expect(page.textContent?.match(/Failed to draw this chart/g)).toHaveLength(2)
  })

  it('has nothing to export when no analysis found anything', () => {
    act(() => root.render(<DeepDiveCharts ref={ref} tournaments={[]} handHistories={[]} />))
    expect(ref.current!.getExportPayload()).toBeNull()
  })
})
