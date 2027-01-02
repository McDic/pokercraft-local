// @vitest-environment jsdom
/**
 * Which uploads are saved in the browser, driven through the real UI and a fake IndexedDB. Only the
 * worker and the charts are replaced.
 */
import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { loadSavedFiles, saveFiles } from './storage/savedFiles'
import { makeTournament } from './test/fixtures'
import { reloadPage } from './utils/reload'

vi.mock('./utils/reload', () => ({ reloadPage: vi.fn() }))
vi.mock('./components', async importOriginal => ({
  ...(await importOriginal<typeof import('./components')>()),
  TournamentCharts: () => null,
  HandHistoryCharts: () => null,
  SituationCharts: () => null,
  DeepDiveCharts: () => null,
}))
vi.mock('./components/plot', () => ({ default: () => null }))

/** Finds one tournament per digit in a file's name: 't12.txt' holds tournaments 1 and 2. */
class FakeWorker {
  static parsed: string[][] = []
  /** Holds results back until released, to act while a parse is running. */
  static held: (() => void)[] | null = null
  onmessage: ((event: MessageEvent) => void) | null = null

  postMessage({ type, files }: { type: string; files?: File[] }) {
    if (type !== 'parse') return
    FakeWorker.parsed.push(files!.map(f => f.name))
    const perFile = files!.map(f => [...f.name.matchAll(/\d/g)].map(m => makeTournament(+m[0])))
    const reply = () =>
      this.onmessage?.({
        data: {
          type: 'result',
          parseResult: {
            tournaments: perFile.flat(),
            handHistories: [],
            errors: [],
            countsByFile: perFile.map(t => ({ tournaments: t.length, handHistories: 0 })),
          },
        },
      } as MessageEvent)
    if (FakeWorker.held) FakeWorker.held.push(reply)
    else queueMicrotask(reply)
  }

  terminate() {}
}

const originalWorker = globalThis.Worker
let container: HTMLDivElement
let root: Root

/** Long enough for the fake database, which answers through timers. */
const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 30)))

async function openPage() {
  root = createRoot(container)
  act(() => root.render(<App />))
  await settle()
}

/** A new visit: everything in memory is gone, the saved files are not. */
async function reopenPage() {
  act(() => root.unmount())
  FakeWorker.parsed = []
  await openPage()
}

const button = (label: string) =>
  [...container.querySelectorAll('button')].filter(b => b.textContent === label).at(-1)
const dialog = () => container.querySelector('[role="dialog"]')?.textContent ?? null

async function click(label: string) {
  const found = button(label)
  if (!found) throw new Error(`no button "${label}"`)
  act(() => found.click())
  await settle()
}

async function drop(...names: string[]) {
  const event = new Event('drop', { bubbles: true, cancelable: true })
  Object.assign(event, { dataTransfer: { files: names.map(name => new File([name], name)) } })
  act(() => void container.querySelector('.upload-zone')!.dispatchEvent(event))
  await settle()
}

const saved = async () => (await loadSavedFiles()).map(f => f.name)

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.indexedDB = new IDBFactory()
  globalThis.Worker = FakeWorker as unknown as typeof Worker
  FakeWorker.parsed = []
  FakeWorker.held = null
  vi.mocked(reloadPage).mockClear()
  container = document.createElement('div')
  document.body.appendChild(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  globalThis.Worker = originalWorker
  vi.restoreAllMocks()
})

describe('with no saved files', () => {
  beforeEach(openPage)

  it('processes nothing until the user has answered', async () => {
    await drop('t1.txt')

    expect(dialog()).toContain('Keep these files in this browser?')
    expect(FakeWorker.parsed).toEqual([])
  })

  it('saves on Keep, and does not ask again for later uploads', async () => {
    await drop('t1.txt')
    await click('Keep')
    await drop('t2.txt')

    expect(dialog()).toBeNull()
    expect(FakeWorker.parsed).toEqual([['t1.txt'], ['t2.txt']])
    expect(await saved()).toEqual(['t1.txt', 't2.txt'])
  })

  it('saves nothing on No thanks, now or later', async () => {
    await drop('t1.txt')
    await click('No thanks')
    await drop('t2.txt')

    expect(FakeWorker.parsed).toEqual([['t1.txt'], ['t2.txt']])
    expect(await saved()).toEqual([])
  })

  it('treats Escape as No thanks', async () => {
    await drop('t1.txt')
    act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    await settle()

    expect(FakeWorker.parsed).toEqual([['t1.txt']])
    expect(await saved()).toEqual([])
  })

  it('saves only files that bring something new', async () => {
    await drop('t1.txt', 'copy-of-t1.txt', 'nothing.txt', 't12.txt')
    await click('Keep')
    await drop('t2.txt')

    expect(await saved()).toEqual(['t1.txt', 't12.txt'])
  })

  it('asks again on the next visit', async () => {
    await drop('t1.txt')
    await click('No thanks')
    await reopenPage()
    await drop('t1.txt')

    expect(dialog()).toContain('Keep these files in this browser?')
  })

  it('says so when saving fails, and still shows the data', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    await drop('t1.txt')
    await click('Keep')

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('could not be saved')
    expect(container.querySelector('.stats-bar')?.textContent).toContain('1 tournaments')
  })
})

describe('with saved files', () => {
  beforeEach(async () => {
    await saveFiles([new File(['x'], 't1.txt'), new File(['x'], 't2.txt')], false)
    await openPage()
  })

  it('offers to restore them, and takes no upload before the answer', async () => {
    expect(container.textContent).toContain('Files saved in this browser: 2')
    expect(container.querySelector('input[type="file"]')).toBeNull()

    await drop('t3.txt')
    expect(dialog()).toBeNull()
    expect(FakeWorker.parsed).toEqual([])
  })

  it('Restore loads them in order without saving them again', async () => {
    await click('Restore')

    expect(dialog()).toBeNull()
    expect(FakeWorker.parsed).toEqual([['t1.txt', 't2.txt']])
    expect(container.querySelector('input[type="file"]')).not.toBeNull()
    expect(await saved()).toEqual(['t1.txt', 't2.txt'])
  })

  it('Restore, then Keep adds to them', async () => {
    await click('Restore')
    await drop('t2-again.txt', 't3.txt')
    expect(dialog()).toContain('added to the files already saved (2)')
    await click('Keep')

    expect(await saved()).toEqual(['t1.txt', 't2.txt', 't3.txt'])
  })

  it('Restore, then No thanks leaves them unchanged', async () => {
    await click('Restore')
    await drop('t3.txt')
    await click('No thanks')

    expect(await saved()).toEqual(['t1.txt', 't2.txt'])
  })

  it('Start fresh, then Keep replaces them once, and adds from then on', async () => {
    await click('Start fresh')
    expect(FakeWorker.parsed).toEqual([])
    expect(await saved()).toEqual(['t1.txt', 't2.txt'])

    await drop('t1.txt')
    expect(dialog()).toContain('The files already saved (2) will be deleted')
    await click('Keep')
    expect(await saved()).toEqual(['t1.txt'])

    await drop('t4.txt')
    expect(await saved()).toEqual(['t1.txt', 't4.txt'])
  })

  it('Start fresh, then No thanks leaves them unchanged', async () => {
    await click('Start fresh')
    await drop('t3.txt')
    await click('No thanks')

    expect(await saved()).toEqual(['t1.txt', 't2.txt'])
  })

  it('does not let a file without data replace them', async () => {
    await click('Start fresh')
    await drop('nothing.txt')
    await click('Keep')
    expect(await saved()).toEqual(['t1.txt', 't2.txt'])

    await drop('t3.txt')
    expect(await saved()).toEqual(['t3.txt'])
  })

  it('stays on the offer when they cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(() => {
      throw new DOMException('broken', 'UnknownError')
    })
    await click('Restore')

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('could not be read')
    expect(button('Restore')).toBeDefined()
  })
})

describe('Clear data', () => {
  /** The bar's button, then the dialog's. */
  async function clearData() {
    await click('Clear data')
    await click('Clear data')
  }

  it('deletes the saved files from the restore offer, after confirming', async () => {
    await saveFiles([new File(['x'], 't1.txt')], false)
    await openPage()

    await click('Clear data')
    expect(dialog()).toContain('Clear all data?')
    expect(await saved()).toEqual(['t1.txt'])

    await click('Clear data')
    expect(await saved()).toEqual([])
    expect(reloadPage).toHaveBeenCalledTimes(1)
  })

  it('does not save an upload that finishes parsing after it', async () => {
    await openPage()
    FakeWorker.held = []
    await drop('t1.txt')
    await click('Keep')
    await clearData()
    act(() => FakeWorker.held!.forEach(reply => reply()))
    await settle()

    expect(reloadPage).toHaveBeenCalledTimes(1)
    expect(await saved()).toEqual([])
  })

  it('does not pretend to have worked when deleting fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await saveFiles([new File(['x'], 't1.txt')], false)
    await openPage()
    vi.spyOn(IDBObjectStore.prototype, 'clear').mockImplementation(() => {
      throw new DOMException('broken', 'UnknownError')
    })
    await clearData()

    expect(reloadPage).not.toHaveBeenCalled()
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('could not be deleted')
  })
})

describe('when the browser refuses storage', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(globalThis.indexedDB, 'open').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    await openPage()
  })

  it('works as before, without offering to keep anything', async () => {
    await drop('t1.txt')

    expect(dialog()).toBeNull()
    expect(FakeWorker.parsed).toEqual([['t1.txt']])
    expect(container.textContent).toContain('does not allow saving')
  })

  it('can still clear what is loaded', async () => {
    await click('Clear data')
    await click('Clear data')

    expect(reloadPage).toHaveBeenCalledTimes(1)
  })
})
