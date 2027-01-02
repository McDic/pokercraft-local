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
import { deleteSavedFiles, loadSavedFiles, saveFiles as saveRecords } from './storage/savedFiles'
import { makeHandHistory, makeTournament } from './test/fixtures'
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

/**
 * Reads a file's contents off its name: 't12.txt' holds tournaments 1 and 2, 'h12.txt' hands 1 and
 * 2, and a name without digits nothing.
 */
class FakeWorker {
  static parsed: string[][] = []
  /** Holds results back until released, to act while a parse is running. */
  static held: (() => void)[] | null = null
  onmessage: ((event: MessageEvent) => void) | null = null

  postMessage({ type, files }: { type: string; files?: File[] }) {
    if (type !== 'parse') return
    FakeWorker.parsed.push(files!.map(f => f.name))
    const ids = (f: File, kind: string) =>
      f.name.includes(kind + f.name.match(/\d/)?.[0]) ? [...f.name.matchAll(/\d/g)].map(m => +m[0]) : []
    const tournaments = files!.map(f => ids(f, 't').map(id => makeTournament(id)))
    const hands = files!.map(f => ids(f, 'h').map(id => makeHandHistory(`TM${id}`)))
    const reply = () =>
      this.onmessage?.({
        data: {
          type: 'result',
          parseResult: {
            tournaments: tournaments.flat(),
            handHistories: hands.flat(),
            errors: [],
            countsByFile: files!.map((_, i) => ({
              tournaments: tournaments[i].length,
              handHistories: hands[i].length,
            })),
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

/** Knows whether any database work is under way: every operation opens a connection and closes it. */
class TrackedIDBFactory extends IDBFactory {
  static active = 0

  open(name: string, version?: number) {
    TrackedIDBFactory.active++
    const request = super.open(name, version)
    request.addEventListener('success', () => {
      const db = request.result
      const close = db.close.bind(db)
      db.close = () => {
        TrackedIDBFactory.active--
        close()
      }
    })
    return request
  }
}

// Kept aside because some tests replace it.
const realSetTimeout = globalThis.setTimeout

/** Waits until the database has been idle for a few turns. */
async function settle() {
  for (let idle = 0; idle < 4; idle++) {
    await act(() => new Promise(resolve => realSetTimeout(resolve, 3)))
    if (TrackedIDBFactory.active > 0) idle = -1
  }
}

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

/** Makes reading `name` wait, which holds up the save it is part of. Returns what lets it go. */
function holdFile(name: string): () => void {
  const read = File.prototype.arrayBuffer
  let release = () => {}
  const held = new Promise<void>(resolve => (release = resolve))
  vi.spyOn(File.prototype, 'arrayBuffer').mockImplementation(async function (this: File) {
    if (this.name === name) await held
    return read.call(this)
  })
  return release
}

async function drop(...names: string[]) {
  const event = new Event('drop', { bubbles: true, cancelable: true })
  Object.assign(event, { dataTransfer: { files: names.map(name => new File([name], name)) } })
  act(() => void container.querySelector('.upload-zone')!.dispatchEvent(event))
  await settle()
}

const alert = () => container.querySelector('[role="alert"]')?.textContent ?? null
const note = () => container.querySelector('.saved-files-bar p')!.textContent
const saveFiles = async (files: File[], replace: boolean) =>
  saveRecords(
    await Promise.all(files.map(async f => ({ name: f.name, data: await f.arrayBuffer() }))),
    replace
  )
const saved = async () => (await loadSavedFiles()).map(f => f.name)

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.indexedDB = new TrackedIDBFactory()
  TrackedIDBFactory.active = 0
  globalThis.Worker = FakeWorker as unknown as typeof Worker
  FakeWorker.parsed = []
  FakeWorker.held = null
  vi.mocked(reloadPage).mockClear()
  window.history.replaceState(null, '')
  container = document.createElement('div')
  document.body.appendChild(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  globalThis.Worker = originalWorker
  vi.useRealTimers()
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

  it('saves hand histories too, by the same rule', async () => {
    await drop('t1.txt', 'h1.txt')
    await click('Keep')
    await drop('h1-again.txt', 'h12.txt')

    expect(await saved()).toEqual(['t1.txt', 'h1.txt', 'h12.txt'])
  })

  it('saves each file once when an upload arrives during a slow save', async () => {
    const release = holdFile('t1.txt')
    await drop('t1.txt')
    await click('Keep')
    await drop('t2.txt')
    release()
    await settle()

    expect(await saved()).toEqual(['t1.txt', 't2.txt'])
  })

  it('saves the others when one file cannot be read, and keeps saying so', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const read = File.prototype.arrayBuffer
    vi.spyOn(File.prototype, 'arrayBuffer').mockImplementation(function (this: File) {
      if (this.name === 't2.txt') return Promise.reject(new DOMException('changed', 'NotReadableError'))
      return read.call(this)
    })
    await drop('t1.txt', 't2.txt', 't3.txt')
    await click('Keep')
    await drop('t4.txt')

    expect(await saved()).toEqual(['t1.txt', 't3.txt', 't4.txt'])
    expect(alert()).toContain('could not be saved')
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

    expect(alert()).toContain('could not be saved')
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

  it('keeps a failed replacement for the next save, instead of losing it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const full = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    await click('Start fresh')
    await drop('t3.txt', 't4.txt')
    await click('Keep')
    expect(alert()).toContain('could not be saved')
    expect(await saved()).toEqual(['t1.txt', 't2.txt'])

    full.mockRestore()
    await drop('t5.txt')
    expect(alert()).toBeNull()
    expect(await saved()).toEqual(['t3.txt', 't4.txt', 't5.txt'])
  })

  it('says whose visit the saved files are from', async () => {
    expect(note()).toContain('on an earlier visit: 2')
    await click('Restore')
    await drop('t3.txt')
    await click('Keep')

    expect(note()).toContain('saved in this browser: 3')
  })

  it('stays on the offer when they cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(() => {
      throw new DOMException('broken', 'UnknownError')
    })
    await click('Restore')

    expect(alert()).toContain('could not be read')
    expect(button('Restore')).toBeDefined()
  })
})

describe('with another tab open', () => {
  const file = (name: string) => new File(['x'], name)

  it('describes the files saved by now, not when the page loaded', async () => {
    await saveFiles([file('t1.txt')], false)
    await openPage()
    await click('Start fresh')
    await saveFiles([file('t2.txt')], false)
    await drop('t3.txt')

    expect(dialog()).toContain('The files already saved (2) will be deleted')
  })

  it('says that files will be added to some it did not find at first', async () => {
    await openPage()
    await saveFiles([file('t1.txt')], false)
    await drop('t3.txt')

    expect(dialog()).toContain('added to the files already saved (1)')
  })

  it('says so when the files to restore are gone', async () => {
    await saveFiles([file('t1.txt')], false)
    await openPage()
    await deleteSavedFiles()
    await click('Restore')

    expect(alert()).toContain('no saved files in this browser any more')
    expect(FakeWorker.parsed).toEqual([])
    expect(container.querySelector('input[type="file"]')).not.toBeNull()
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

  it('deletes what a save still running at the time goes on to write', async () => {
    await openPage()
    const release = holdFile('t1.txt')
    await drop('t1.txt')
    await click('Keep')
    await clearData()
    expect(reloadPage).not.toHaveBeenCalled()

    release()
    await settle()
    expect(reloadPage).toHaveBeenCalledTimes(1)
    expect(await saved()).toEqual([])
  })

  /** Loads the page again, as the reload would: the history entry survives it. */
  async function afterReload() {
    expect(reloadPage).toHaveBeenCalledTimes(1)
    await reopenPage()
  }

  function breakDeletion() {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    return vi.spyOn(IDBObjectStore.prototype, 'clear').mockImplementation(() => {
      throw new DOMException('broken', 'UnknownError')
    })
  }

  it('still empties the page when deleting fails, and then says that files are left', async () => {
    await openPage()
    await drop('t1.txt')
    await click('Keep')
    breakDeletion()
    await clearData()
    await afterReload()

    expect(alert()).toContain('could not be deleted')
    expect(button('Restore')).toBeDefined()
    expect(container.querySelector('.stats-bar')).toBeNull()

    // Said once, not on every later visit.
    await reopenPage()
    expect(alert()).toBeNull()
  })

  it('reports a failed deletion of a save that was still running', async () => {
    await openPage()
    const release = holdFile('t1.txt')
    await drop('t1.txt')
    await click('Keep')
    breakDeletion()
    await clearData()
    release()
    await settle()
    await afterReload()

    expect(alert()).toContain('could not be deleted')
  })

  it('reports nothing when deleting fails but there was nothing to delete', async () => {
    await openPage()
    await drop('t1.txt')
    await click('No thanks')
    breakDeletion()
    await clearData()
    await afterReload()

    expect(alert()).toBeNull()
  })
})

describe.each([
  [
    'at once',
    () => {
      throw new DOMException('denied', 'SecurityError')
    },
  ],
  [
    // What Chromium does when the user blocks site data.
    'through an error event',
    () => {
      const request = { error: new DOMException('denied', 'UnknownError') } as IDBOpenDBRequest
      queueMicrotask(() => request.onerror?.(new Event('error')))
      return request
    },
  ],
])('when the browser refuses storage %s', (_, refuse) => {
  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(globalThis.indexedDB, 'open').mockImplementation(refuse)
    await openPage()
  })

  it('works as before, without offering to keep anything', async () => {
    await drop('t1.txt')

    expect(dialog()).toBeNull()
    expect(FakeWorker.parsed).toEqual([['t1.txt']])
    expect(container.textContent).toContain('storage is not available')
  })

  it('can still clear what is loaded', async () => {
    await drop('t1.txt')
    await click('Clear data')
    await click('Clear data')
    expect(reloadPage).toHaveBeenCalledTimes(1)

    await reopenPage()
    expect(alert()).toBeNull()
  })
})

describe('when storage does not answer', () => {
  const advance = async (ms: number) => {
    act(() => void vi.advanceTimersByTime(ms))
    await settle()
  }
  /** Lets the page's first database request through, late. */
  let answer: () => void

  beforeEach(async () => {
    await saveFiles([new File(['x'], 't1.txt')], false)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const open = globalThis.indexedDB.open.bind(globalThis.indexedDB)
    vi.spyOn(globalThis.indexedDB, 'open').mockImplementation(() => {
      const request = {} as IDBOpenDBRequest
      answer = () => {
        const real = open('pokercraft-local', 1)
        real.onsuccess = event => {
          Object.defineProperty(request, 'result', { value: real.result })
          request.onsuccess?.(event)
        }
      }
      return request
    })
    await openPage()
  })

  it('opens for uploads after a second', async () => {
    await drop('t2.txt')
    expect(FakeWorker.parsed).toEqual([])

    await advance(1_000)
    await drop('t2.txt')
    expect(FakeWorker.parsed).toEqual([['t2.txt']])
  })

  it('offers the saved files if the answer does come', async () => {
    await advance(1_000)
    expect(button('Restore')).toBeUndefined()

    answer()
    await settle()
    expect(button('Restore')).toBeDefined()
  })

  it('admits that Clear data may have left files behind', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await advance(1_000)
    await click('Clear data')
    await click('Clear data')
    expect(reloadPage).not.toHaveBeenCalled()
    await advance(10_000)
    expect(reloadPage).toHaveBeenCalledTimes(1)

    await reopenPage()
    expect(alert()).toContain('could not be deleted')
  })

  it('takes one upload at a time while counting, so that one answer covers all it applies to', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    answer()
    await settle()
    await click('Start fresh')
    await drop('t2.txt')
    await drop('t3.txt')
    expect(dialog()).toBeNull()

    await advance(1_000)
    await click('No thanks')
    expect(FakeWorker.parsed).toEqual([['t2.txt']])
    expect(dialog()).toBeNull()
  })

  it('goes back to the offer when restoring takes forever', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    answer()
    await settle()
    await click('Restore')
    expect(button('Restore')).toBeUndefined()

    await advance(30_000)
    expect(alert()).toContain('could not be read')
    expect(button('Restore')).toBeDefined()
  })
})
