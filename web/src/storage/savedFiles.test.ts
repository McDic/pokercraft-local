import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { countSavedFiles, deleteSavedFiles, loadSavedFiles, saveFiles } from './savedFiles'

const file = (name: string) => ({ name, data: new TextEncoder().encode(name).buffer as ArrayBuffer })
const names = async () => (await loadSavedFiles()).map(f => f.name)

beforeEach(() => deleteSavedFiles())
afterEach(() => vi.restoreAllMocks())

describe('savedFiles', () => {
  it('gives files back with their name and exact bytes', async () => {
    const bytes = new Uint8Array([0x50, 0x4b, 0, 255, 128])
    await saveFiles([{ name: 'a.zip', data: bytes.buffer }], false)

    const [loaded] = await loadSavedFiles()
    expect(loaded.name).toBe('a.zip')
    expect([...new Uint8Array(await loaded.arrayBuffer())]).toEqual([...bytes])
  })

  // The first file to hold a tournament wins, so restoring in another order could change charts.
  it('keeps upload order across saves', async () => {
    expect(await saveFiles([file('b'), file('c')], false)).toBe(2)
    expect(await saveFiles([file('a')], false)).toBe(3)

    expect(await names()).toEqual(['b', 'c', 'a'])
  })

  it('replaces everything saved before', async () => {
    await saveFiles([file('old1'), file('old2')], false)

    expect(await saveFiles([file('new')], true)).toBe(1)
    expect(await names()).toEqual(['new'])
  })

  it('leaves the saved files alone when a replacement fails halfway', async () => {
    await saveFiles([file('old1'), file('old2')], false)

    const add = IDBObjectStore.prototype.add
    let calls = 0
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, value) {
      if (++calls === 2) throw new DOMException('full', 'QuotaExceededError')
      return add.call(this, value)
    })

    await expect(saveFiles([file('new1'), file('new2')], true)).rejects.toThrow('full')
    expect(await names()).toEqual(['old1', 'old2'])
  })

  it('deletes everything', async () => {
    await saveFiles([file('a')], false)
    await deleteSavedFiles()

    expect(await countSavedFiles()).toBe(0)
  })
})
