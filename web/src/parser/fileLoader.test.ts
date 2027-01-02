import { expect, it } from 'vitest'
import JSZip from 'jszip'
import { loadAndParseFiles } from './fileLoader'
import { CurrencyRateConverter } from './utils'

const summary = (id: number) => `Tournament #${id}, Test, Hold'em No Limit
Buy-in: $0.9+$0.1
100 Players
Total Prize Pool: $90
Tournament started 2026/01/01 10:00:00
5th : Hero, $3
You finished the tournament in 5th place.
You received a total of $3.
`
const name = (id: number) => `GG20260101 - Tournament #${id} - Test.txt`

it('counts what each uploaded file held, by the file the user chose and not the ones inside', async () => {
  const zip = new JSZip()
  zip.file(name(1), summary(1))
  zip.file(name(2), summary(2))
  const files = [
    new File([await zip.generateAsync({ type: 'arraybuffer' })], 'two.zip'),
    new File(['not a poker file'], 'notes.txt'),
    new File([summary(3)], name(3)),
  ]

  const result = await loadAndParseFiles(files, new CurrencyRateConverter())

  expect(result.errors).toEqual([])
  expect(result.tournaments.map(t => t.id)).toEqual([1, 2, 3])
  expect(result.countsByFile.map(c => c.tournaments)).toEqual([2, 0, 1])
})
