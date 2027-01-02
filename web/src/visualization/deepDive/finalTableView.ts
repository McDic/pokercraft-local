/**
 * The Final Table Runs table as plain data: every cell already translated and formatted, next to
 * the value it sorts by.
 *
 * Both the app (`DeepDiveCharts`) and the exported file (`deepDiveRuntime.ts`) draw this, so what
 * the table says and how it sorts is decided only here. Because the text is final, the exported
 * file needs neither a translator nor the exporter's time zone.
 */

import type { FinalTableRow } from '../../analysis/finalTable'
import type { Translate } from '../../i18n'

type SortDir = 'asc' | 'desc'

export interface TableSort {
  /** Index into `TableView.columns`. */
  column: number
  dir: SortDir
}

export interface TableColumn {
  label: string
  numeric: boolean
  /** Direction of the first click: names A→Z, sizes high→low, places best (lowest) first. */
  firstDir: SortDir
}

export interface TableCell {
  text: string
  /** A small remark after the text. */
  tag?: string
  sortBy: number | string
}

export interface TableRow {
  id: number
  /** One per column, in the same order. */
  cells: TableCell[]
}

export interface TableView {
  columns: TableColumn[]
  rows: TableRow[]
}

/** Most recent first. */
export const DEFAULT_SORT: TableSort = { column: 0, dir: 'desc' }

function formatDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function getFinalTableView(
  rows: FinalTableRow[],
  t: Translate,
  language: string
): TableView {
  const fmt = (n: number) => n.toLocaleString(language)
  return {
    columns: [
      { label: t('deepDive.finalTable.col.date'), numeric: false, firstDir: 'desc' },
      { label: t('deepDive.finalTable.col.tournament'), numeric: false, firstDir: 'asc' },
      { label: t('deepDive.finalTable.col.entrants'), numeric: true, firstDir: 'desc' },
      { label: t('deepDive.finalTable.col.entryRank'), numeric: true, firstDir: 'asc' },
      { label: t('deepDive.finalTable.col.entryChipRatio'), numeric: true, firstDir: 'desc' },
      { label: t('deepDive.finalTable.col.finish'), numeric: true, firstDir: 'asc' },
    ],
    rows: rows.map(r => ({
      id: r.tournamentId,
      cells: [
        { text: formatDate(r.startTime), sortBy: r.startTime.getTime() },
        {
          text: r.name,
          tag: r.reentry ? t('deepDive.finalTable.reentryTag') : undefined,
          sortBy: r.name,
        },
        { text: fmt(r.entrants), sortBy: r.entrants },
        { text: `${r.entryRank} / ${r.entrySeated}`, sortBy: r.entryRank },
        { text: `${(r.entryChipRatio * 100).toFixed(1)}%`, sortBy: r.entryChipRatio },
        { text: `${r.finish} / ${fmt(r.entrants)}`, sortBy: r.finish },
      ],
    })),
  }
}

function compare(a: number | string, b: number | string): number {
  return typeof a === 'number' && typeof b === 'number'
    ? a - b
    : String(a).localeCompare(String(b))
}

export function sortRows(view: TableView, { column, dir }: TableSort): TableRow[] {
  const sign = dir === 'asc' ? 1 : -1
  return [...view.rows].sort(
    (a, b) => compare(a.cells[column].sortBy, b.cells[column].sortBy) * sign
  )
}

/** The sort after a click on a column header: the active column flips, another starts afresh. */
export function nextSort(view: TableView, sort: TableSort, column: number): TableSort {
  return column === sort.column
    ? { column, dir: sort.dir === 'asc' ? 'desc' : 'asc' }
    : { column, dir: view.columns[column].firstDir }
}

/** How a column header shows the current sort. */
export function sortMark(
  sort: TableSort,
  column: number
): { ariaSort: 'ascending' | 'descending' | 'none'; arrow: string } {
  if (sort.column !== column) return { ariaSort: 'none', arrow: '' }
  return sort.dir === 'asc'
    ? { ariaSort: 'ascending', arrow: '▲' }
    : { ariaSort: 'descending', arrow: '▼' }
}
