// @vitest-environment jsdom
/** What the export button collects. The worker, the charts and the download are replaced. */
import { act, useImperativeHandle, type Ref } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { downloadHTML, generateExportHTML } from './export/htmlExport'

const tabs = vi.hoisted(() => ({
  tournament: [] as unknown[],
  handHistory: [] as unknown[],
  situation: null as unknown,
  deepDive: null as unknown,
  computing: '',
}))
const worker = vi.hoisted(() => ({ isLoading: false }))

vi.mock('./components', async importOriginal => {
  const charts = (key: 'tournament' | 'handHistory') =>
    function Charts({ ref }: { ref?: Ref<unknown> }) {
      useImperativeHandle(ref, () => ({
        getChartData: () => tabs[key],
        isComputing: () => tabs.computing === key,
      }))
      return null
    }
  const live = (key: 'situation' | 'deepDive') =>
    function Live({ ref }: { ref?: Ref<unknown> }) {
      useImperativeHandle(ref, () => ({
        getExportPayload: () => tabs[key],
        isComputing: () => tabs.computing === key,
      }))
      return null
    }
  return {
    ...(await importOriginal<typeof import('./components')>()),
    TournamentCharts: charts('tournament'),
    HandHistoryCharts: charts('handHistory'),
    SituationCharts: live('situation'),
    DeepDiveCharts: live('deepDive'),
  }
})
vi.mock('./components/plot', () => ({ default: () => null }))
vi.mock('./export/htmlExport', async importOriginal => ({
  ...(await importOriginal<typeof import('./export/htmlExport')>()),
  generateExportHTML: vi.fn(() => ''),
  downloadHTML: vi.fn(),
}))
vi.mock('./storage/savedFiles', async importOriginal => ({
  ...(await importOriginal<typeof import('./storage/savedFiles')>()),
  countSavedFiles: async () => 0,
}))
vi.mock('./hooks/useAnalysisWorker', async () => {
  const { makeHandHistory } = await import('./test/fixtures')
  const state = {
    tournaments: [],
    handHistories: [makeHandHistory('TM1')],
    bankrollResults: [],
    errors: [],
  }
  return { useAnalysisWorker: () => ({ ...state, ...worker }) }
})

let container: HTMLDivElement
let root: Root

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.mocked(generateExportHTML).mockClear()
  Object.assign(tabs, {
    tournament: [{}],
    handHistory: [{}],
    situation: {},
    deepDive: {},
    computing: '',
  })
  worker.isLoading = false
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  // Async, so that looking for saved files finishes inside it.
  await act(async () => root.render(<App />))
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const click = (label: string) =>
  act(() => [...container.querySelectorAll('button')].find(b => b.textContent === label)!.click())
const exported = () =>
  vi.mocked(generateExportHTML).mock.calls.map(([sections]) => sections.map(s => s.prefix))

describe('the export button', () => {
  it('exports every tab at once, whichever is open', () => {
    click('Export HTML')
    expect(exported()).toEqual([['tournament', 'stack-equity', 'preflop-situations', 'deep-dive']])
    expect(vi.mocked(downloadHTML).mock.lastCall![1]).toMatch(
      /^pokercraft-local-\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d\.html$/
    )
  })

  it('leaves out tabs with nothing to export', () => {
    Object.assign(tabs, { tournament: [], deepDive: null })
    click('Export HTML')
    expect(exported()).toEqual([['stack-equity', 'preflop-situations']])
  })

  it.each(['tournament', 'handHistory', 'situation'])('asks first while %s is computing', tab => {
    tabs.computing = tab
    click('Export HTML')
    expect(exported()).toEqual([])
    expect(container.textContent).toContain('Charts still calculating')
  })

  it('asks first while the worker is busy, then includes what finished meanwhile', () => {
    worker.isLoading = true
    tabs.deepDive = null
    act(() => root.render(<App />))
    click('Export HTML')
    expect(exported()).toEqual([])

    tabs.deepDive = {}
    click('Export anyway')
    expect(exported()).toEqual([['tournament', 'stack-equity', 'preflop-situations', 'deep-dive']])
  })
})
