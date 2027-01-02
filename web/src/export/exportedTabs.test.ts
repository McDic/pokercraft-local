// @vitest-environment jsdom
/** The tabs of the exported page, by running its own script. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { identityT } from '../test/i18n'
import { generateExportHTML, type ExportSection } from './htmlExport'

const newPlot = vi.fn<(id: string) => Promise<void>>()

const section = (prefix: string): ExportSection => ({
  titleKey: 'export.section.tournament',
  prefix,
  charts: [{ name: '', traces: [], layout: {} }],
})

let onHashChange: EventListener | undefined

function openPage(sections: Array<string | ExportSection>, hash = ''): void {
  history.replaceState(null, '', `#${hash}`)
  const html = generateExportHTML(
    sections.map(s => (typeof s === 'string' ? section(s) : s)),
    identityT,
    'en'
  )
  const page = new DOMParser().parseFromString(html, 'text/html')
  document.body.innerHTML = page.body.innerHTML

  // Scripts set through innerHTML do not run, so run the last one, and its start-up, by hand.
  const script = [...page.querySelectorAll('script')].at(-1)!.textContent
  let start: EventListener | undefined
  const onDocument = vi.spyOn(document, 'addEventListener').mockImplementation((_type, listener) => {
    start = listener as EventListener
  })
  new Function(script)()
  onDocument.mockRestore()

  if (onHashChange) window.removeEventListener('hashchange', onHashChange)
  const onWindow = vi.spyOn(window, 'addEventListener')
  start!(new Event('DOMContentLoaded'))
  onHashChange = onWindow.mock.calls.find(([type]) => type === 'hashchange')![1] as EventListener
  onWindow.mockRestore()
}

function goTo(hash: string): void {
  history.replaceState(null, '', `#${hash}`)
  window.dispatchEvent(new Event('hashchange'))
}

const shown = () =>
  [...document.querySelectorAll<HTMLElement>('[id$="-section"]')].filter(s => !s.hidden).map(s => s.id)
const current = () =>
  [...document.querySelectorAll('.tab.active[aria-current]')].map(tab => tab.getAttribute('href'))
const drawn = () => newPlot.mock.calls.map(([id]) => id)

beforeEach(() => {
  vi.restoreAllMocks()
  newPlot.mockReset().mockResolvedValue(undefined)
  vi.stubGlobal('Plotly', { newPlot })
})

describe('tabs in the exported page', () => {
  it('opens the first tab and draws nothing else', () => {
    openPage(['a', 'b'])
    expect(shown()).toEqual(['a-section'])
    expect(current()).toEqual(['#a'])
    expect(drawn()).toEqual(['a-0'])
  })

  it('draws a tab once, and lets it refit when shown again', () => {
    openPage(['a', 'b'])
    goTo('b')
    expect(shown()).toEqual(['b-section'])
    expect(current()).toEqual(['#b'])

    const onResize = vi.fn()
    window.addEventListener('resize', onResize)
    goTo('a')
    window.removeEventListener('resize', onResize)
    expect(shown()).toEqual(['a-section'])
    expect(onResize).toHaveBeenCalledOnce()
    expect(drawn()).toEqual(['a-0', 'b-0'])
  })

  it('opens the tab named in the address, or the first if there is no such tab', () => {
    openPage(['a', 'b'], 'b')
    expect(shown()).toEqual(['b-section'])
    openPage(['a', 'b'], 'nonsense')
    expect(shown()).toEqual(['a-section'])
  })

  it('shows a lone section without tabs', () => {
    openPage(['a'])
    expect(document.querySelector('nav')).toBeNull()
    expect(shown()).toEqual(['a-section'])
  })

  it('says so when a chart cannot be drawn, and keeps the tabs working', () => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    newPlot.mockImplementationOnce(() => {
      throw new Error('boom')
    })
    openPage(['a', 'b'])
    expect(document.getElementById('a-0')!.textContent).toContain('boom')
    goTo('b')
    expect(shown()).toEqual(['b-section'])
  })

  it('says so when a chart fails later, or a live section cannot start', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    newPlot.mockRejectedValueOnce(new Error('late'))
    vi.stubGlobal('PokercraftExport', {
      mountDeepDive: () => {
        throw new Error('broken')
      },
    })
    openPage([section('a'), { ...section('live'), charts: [], deepDive: {} }])
    await vi.waitFor(() => expect(document.getElementById('a-0')!.textContent).toContain('late'))
    goTo('live')
    expect(document.getElementById('live-app')!.textContent).toContain('broken')
  })

  it('carries the styles of the tab bar', () => {
    expect(generateExportHTML([section('a')], identityT, 'en')).toContain('.chart-tabs .tab.active {')
  })

  it('links to the app and its source', () => {
    openPage(['a'])
    const links = [...document.querySelectorAll('.credits a')].map(a => a.getAttribute('href'))
    expect(links).toEqual([
      'https://pokercraft.mcdic.net/',
      'https://github.com/McDic/pokercraft-local',
    ])
  })
})
