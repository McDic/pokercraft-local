/**
 * "Deep Dive" — analyses that require BOTH tournament summaries and hand histories.
 *
 * This is the only tab that joins the two datasets. Its sections:
 *
 *   Final Table Runs        every final table the Hero reached, matched by the exact
 *                           `Tournament #<id>` key to its official result, so entry state (rank +
 *                           chip share, from the hand history) sits next to the finish and field
 *                           size (from the summary). See `analysis/finalTable.ts`.
 *   Late Registration vs ROI  every entry's depth at its first recorded hand against what the
 *                           entry returned. See `analysis/lateRegistration.ts`.
 *
 * A future joined analysis becomes a new `analysis/*.ts` module plus a new <section> here — never
 * a new tab. The analyses are synchronous, memoized passes, so they re-run exactly when either
 * dataset's array identity changes (i.e. when a later upload adds data). Each section renders only
 * when its own analysis found something; the tab-level empty state means *no* section did.
 */

import { forwardRef, useImperativeHandle, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FittedPlot } from './FittedPlot'
import Plot from './plot'
import { DELTA_FITTING } from '../visualization/fitting'
import { PLOT_CONFIG } from '../visualization/plotConfig'
import type { TournamentSummary, HandHistory } from '../types'
import { analyzeFinalTables } from '../analysis/finalTable'
import { analyzeLateRegistration } from '../analysis/lateRegistration'
import {
  getLateRegistrationData,
  getLateRegHeatmapData,
} from '../visualization/deepDive/lateRegistration'
import {
  DEFAULT_SORT,
  getFinalTableView,
  nextSort,
  sortMark,
  sortRows,
  type TableSort,
  type TableView,
} from '../visualization/deepDive/finalTableView'
import type { DeepDiveExport } from '../export/deepDiveRuntime'
import './deepDiveTable.css'

interface DeepDiveChartsProps {
  tournaments: TournamentSummary[]
  handHistories: HandHistory[]
}

export interface DeepDiveChartsRef {
  /** What is on screen, for the exported file; null when no analysis found anything. */
  getExportPayload: () => DeepDiveExport | null
}

/** The table's JSX half; `renderTable` in `export/deepDiveRuntime.ts` is the DOM half. */
function FinalTable({
  view,
  sort,
  onSort,
}: {
  view: TableView
  sort: TableSort
  onSort: (next: TableSort) => void
}) {
  const rows = useMemo(() => sortRows(view, sort), [view, sort])
  return (
    <div className="deep-dive-table-wrap">
      <table className="deep-dive-table">
        <thead>
          <tr>
            {view.columns.map((column, i) => {
              const { ariaSort, arrow } = sortMark(sort, i)
              return (
                <th key={i} className={column.numeric ? 'num' : undefined} aria-sort={ariaSort}>
                  <button
                    className="sort-header"
                    type="button"
                    onClick={() => onSort(nextSort(view, sort, i))}
                  >
                    {column.label}
                    <span className="sort-arrow">{arrow}</span>
                  </button>
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.id}>
              {row.cells.map((cell, i) => (
                <td key={i} className={view.columns[i].numeric ? 'num' : undefined}>
                  {cell.text}
                  {cell.tag && <span className="reentry-tag"> {cell.tag}</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Caption({ lines }: { lines: string[] }) {
  return lines.map((line, i) => (
    <p key={i} className="chart-caption">
      {line}
    </p>
  ))
}

export const DeepDiveCharts = forwardRef<DeepDiveChartsRef, DeepDiveChartsProps>(
  function DeepDiveCharts({ tournaments, handHistories }, ref) {
  const { t, i18n } = useTranslation()
  const [sort, setSort] = useState(DEFAULT_SORT)

  const result = useMemo(
    () => analyzeFinalTables(tournaments, handHistories),
    [tournaments, handHistories]
  )

  const lateReg = useMemo(
    () => analyzeLateRegistration(tournaments, handHistories),
    [tournaments, handHistories]
  )
  // The figures bake translated strings into their traces, so they depend on `t` as well.
  const lateRegFigure = useMemo(
    () => (lateReg.entries.length > 0 ? getLateRegistrationData(lateReg, t) : null),
    [lateReg, t]
  )
  const lateRegHeatmap = useMemo(
    () => (lateReg.entries.length > 0 ? getLateRegHeatmapData(lateReg, t) : null),
    [lateReg, t]
  )

  const view = useMemo(
    () => getFinalTableView(result.rows, t, i18n.language),
    [result.rows, t, i18n.language]
  )

  const finalTableSkips =
    result.skipped.length > 0 ? [t('deepDive.finalTable.skipped', { n: result.skipped.length })] : []
  const lateRegSkips =
    lateReg.skippedMismatch > 0 ? [t('deepDive.lateReg.skipped', { n: lateReg.skippedMismatch })] : []

  // The app and the exported file both show these.
  const finalTableSection = result.rows.length > 0 && {
    title: t('deepDive.finalTable.title'),
    caption: [
      t('deepDive.finalTable.subtitle', { n: result.rows.length }),
      t('deepDive.finalTable.note'),
      ...finalTableSkips,
    ],
    view,
    sort,
  }
  const lateRegSection = lateRegFigure && lateRegHeatmap && {
    title: t('deepDive.lateReg.title'),
    caption: [
      t('deepDive.lateReg.subtitle', {
        n: lateReg.entries.length,
        m: lateReg.joinedTournaments,
      }),
      t('deepDive.lateReg.note'),
      t('deepDive.lateReg.disclaimer'),
      ...lateRegSkips,
    ],
    figure: lateRegFigure,
    heatmap: lateRegHeatmap,
  }

  useImperativeHandle(ref, () => ({
    getExportPayload() {
      if (!finalTableSection && !lateRegSection) return null
      return {
        finalTable: finalTableSection || undefined,
        lateReg: lateRegSection || undefined,
      }
    },
  }))

  if (!finalTableSection && !lateRegSection) {
    return (
      <div className="no-data">
        {t('charts.noDeepDiveData')}
        <Caption lines={[...finalTableSkips, ...lateRegSkips]} />
      </div>
    )
  }

  return (
    <div className="charts-container">
      {finalTableSection && (
        <section className="chart-section">
          <h3>{finalTableSection.title}</h3>
          <Caption lines={finalTableSection.caption} />
          <FinalTable view={view} sort={sort} onSort={setSort} />
        </section>
      )}
      {lateRegSection && (
        <section className="chart-section">
          <h3>{lateRegSection.title}</h3>
          <Caption lines={lateRegSection.caption} />
          <FittedPlot figure={lateRegSection.figure} fitting={DELTA_FITTING} />
          <div className="chart-subfigure">
            <Caption lines={lateRegSection.heatmap.caption} />
            <Plot
              data={lateRegSection.heatmap.traces}
              layout={{ ...lateRegSection.heatmap.layout, autosize: true }}
              useResizeHandler
              style={{ width: '100%', height: `${lateRegSection.heatmap.layout.height ?? 420}px` }}
              config={PLOT_CONFIG}
            />
          </div>
        </section>
      )}
    </div>
  )
  }
)
