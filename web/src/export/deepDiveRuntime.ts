/**
 * The Deep Dive section inside the downloaded file: a table that still sorts, and figures that
 * refit to the window. Nothing is computed here; the import rules in situationRuntime.ts apply.
 */

import type { DeltaFigure } from '../visualization/handHistory/deltaFigure'
import type { LateRegHeatmapData } from '../visualization/deepDive/lateRegistration'
import type { TableSort, TableView } from '../visualization/deepDive/finalTableView'
import { nextSort, sortMark, sortRows } from '../visualization/deepDive/finalTableView'
import type { Fitting } from '../visualization/fitting'
import { DELTA_FITTING } from '../visualization/fitting'
import { FigureBlock, el } from './runtimeDom'

/** What an exported Deep Dive carries. All text is already translated. */
export interface DeepDiveExport {
  /** `sort` is how the table was sorted on screen, and how the file opens. */
  finalTable?: { title: string; caption: string[]; view: TableView; sort: TableSort }
  lateReg?: { title: string; caption: string[]; figure: DeltaFigure; heatmap: LateRegHeatmapData }
}

/** For a figure that looks the same at every width. */
const NO_FITTING: Fitting<LateRegHeatmapData> = { fit: figure => figure, isNarrow: () => false }

function renderTitle(text: string): HTMLElement {
  const title = el('h3', 'chart-title')
  title.textContent = text
  return title
}

/** The DOM half of `FinalTable` in `DeepDiveCharts.tsx`. */
function renderTable(view: TableView, initialSort: TableSort): HTMLElement {
  let sort = initialSort

  const headers = view.columns.map((column, i) => {
    const arrow = el('span', 'sort-arrow')
    const button = el('button', 'sort-header')
    button.type = 'button'
    button.append(column.label, arrow)
    button.addEventListener('click', () => {
      sort = nextSort(view, sort, i)
      showSorted()
    })
    const th = el('th', column.numeric ? 'num' : undefined)
    th.append(button)
    return { th, arrow }
  })

  const rowElements = new Map(
    view.rows.map(row => {
      const tr = el('tr')
      tr.append(
        ...row.cells.map((cell, i) => {
          const td = el('td', view.columns[i].numeric ? 'num' : undefined)
          td.append(cell.text)
          if (cell.tag) {
            const tag = el('span', 'reentry-tag')
            tag.textContent = ` ${cell.tag}`
            td.append(tag)
          }
          return td
        })
      )
      return [row, tr]
    })
  )

  const body = el('tbody')
  const showSorted = () => {
    headers.forEach(({ th, arrow }, i) => {
      const mark = sortMark(sort, i)
      th.setAttribute('aria-sort', mark.ariaSort)
      arrow.textContent = mark.arrow
    })
    body.replaceChildren(...sortRows(view, sort).map(row => rowElements.get(row)!))
  }
  showSorted()

  const headerRow = el('tr')
  headerRow.append(...headers.map(({ th }) => th))
  const head = el('thead')
  head.append(headerRow)
  const table = el('table', 'deep-dive-table')
  table.append(head, body)
  const wrap = el('div', 'deep-dive-table-wrap')
  wrap.append(table)
  return wrap
}

export function mount(root: HTMLElement, { finalTable, lateReg }: DeepDiveExport): void {
  if (finalTable) {
    const caption = finalTable.caption.map(line => {
      const p = el('p', 'chart-caption')
      p.textContent = line
      return p
    })
    root.append(
      renderTitle(finalTable.title),
      ...caption,
      renderTable(finalTable.view, finalTable.sort)
    )
  }
  if (lateReg) {
    const returns = new FigureBlock(DELTA_FITTING, () => '')
    const heatmap = new FigureBlock(NO_FITTING, () => '')
    root.append(renderTitle(lateReg.title), returns.root, heatmap.root)
    returns.render({ ...lateReg.figure, caption: lateReg.caption })
    heatmap.render(lateReg.heatmap)
  }
}
