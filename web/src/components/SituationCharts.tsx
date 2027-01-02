/**
 * Preflop situation charts: how often Hero takes each action with each hand, what each kind of
 * decision paid (the ledger), and the hand-class breakdown of one of the ledger's rows.
 *
 * Two layers, and the split is what makes the filters feel instant:
 *
 *   situations — classify every hand into the decisions Hero faced. Depends on the hand
 *                histories and nothing else. O(hands), done exactly once.
 *   figures    — the usage grids, the ledger and the class chart. Depend on the situations,
 *                the language, and their own controls (the filters, for the last two). Pure,
 *                and a filter change is a re-aggregate over an array in memory.
 *
 * Classifying inside the figure layer would work and would be wrong: every dropdown would
 * re-walk the whole hand history, and a session is tens of thousands of hands.
 *
 * `isComputing` is derived from whether the situations on hand were built from the hand
 * histories currently in props, rather than tracked as a flag — the same reasoning as
 * HandHistoryCharts, and for the same reason: a flag can dip to "idle" for a commit at the
 * seam between layers, which is exactly long enough to export a chart that is not there.
 *
 * The figures are memoized apart. The ledger does not depend on the class chart's
 * scope, so choosing a different action to break down must not rebuild it.
 */

import {
  Children,
  memo,
  useState,
  useEffect,
  useMemo,
  forwardRef,
  useImperativeHandle,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'
import { ChartCaption } from './ChartCaption'
import { FittedPlot } from './FittedPlot'
import { DELTA_FITTING, USAGE_FITTING } from '../visualization/fitting'
import type { HandHistory } from '../types'
import type { Classification } from '../analysis/preflopSituation'
import { classifyHandHistories } from '../analysis/preflopSituation'
import type { SituationFilters } from '../visualization/handHistory/situationFilters'
import { DEFAULT_FILTERS } from '../visualization/handHistory/situationFilters'
import type { Control } from '../visualization/handHistory/situationControls'
import {
  FILTER_CONTROLS,
  SCOPE_CONTROLS,
  USAGE_POSITION_CONTROL,
} from '../visualization/handHistory/situationControls'
import type { HandUsageFigure } from '../visualization/handHistory/handUsage'
import { getHandUsageData, tallyHandUsage } from '../visualization/handHistory/handUsage'
import type { DeltaFigure } from '../visualization/handHistory/deltaFigure'
import { getSituationLedgerData } from '../visualization/handHistory/situationLedger'
import type { HandClassScope } from '../visualization/handHistory/handClassProfit'
import { DEFAULT_SCOPE, getHandClassProfitData } from '../visualization/handHistory/handClassProfit'
import type { SituationExport } from '../export/situationPayload'
import { exportableSituations } from '../export/situationPayload'
import en from '../i18n/locales/en.json'
import './controlThread.css'

interface SituationChartsProps {
  handHistories: HandHistory[]
}

export interface SituationChartsRef {
  /**
   * The decisions, not the pictures — see situationPayload.ts.
   *
   * Unlike the other two tabs, this one does not export figures. Its charts only mean
   * anything next to the filters that produced them, so the exported file gets working
   * dropdowns and the data to re-aggregate behind them.
   */
  getExportPayload: () => SituationExport | null
  isComputing: () => boolean
}

/**
 * A row of `<select>`s, laid out from the shared control descriptors.
 *
 * The descriptors — the options, and what picking one does to the state — live in
 * `situationControls.ts`, because the exported HTML has this same filter bar and had to be
 * given the same answers. This component is only the JSX half; `renderControls` in
 * `export/situationRuntime.ts` is the DOM half. Neither may decide anything.
 */
function ControlBar<S>({
  controls,
  state,
  onChange,
}: {
  controls: Array<Control<S>>
  state: S
  onChange: (next: S) => void
}) {
  const { t } = useTranslation()
  return (
    <div className="situation-filters">
      {controls.map(control => (
        <label key={control.id}>
          {t(control.labelKey)}
          <select
            value={control.valueOf(state)}
            onChange={e => onChange(control.apply(state, e.target.value))}
          >
            {control.options(t).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  )
}

/**
 * A bar of controls with a line down to everything it affects, threads inside it included.
 *
 * The DOM half is `renderThread` in `export/situationRuntime.ts`; the look of both is in
 * controlThread.css.
 */
function ControlThread({
  label,
  bar,
  children,
}: {
  /** For screen readers, which cannot see the line. */
  label: string
  bar: ReactNode
  children: ReactNode
}) {
  return (
    <div className="control-thread" role="group" aria-label={label}>
      {bar}
      <div className="control-children">
        {Children.map(children, child => child && <div className="control-child">{child}</div>)}
      </div>
    </div>
  )
}

/** One control as a row of buttons, for a choice worth flipping through. */
function ButtonBar<S>({
  control,
  state,
  onChange,
}: {
  control: Control<S>
  state: S
  onChange: (next: S) => void
}) {
  const { t } = useTranslation()
  return (
    <div className="position-buttons" role="group" aria-label={t(control.labelKey)}>
      {control.options(t).map(([value, label]) => (
        <button
          key={value}
          type="button"
          aria-pressed={value === control.valueOf(state)}
          onClick={() => onChange(control.apply(state, value))}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

/**
 * A figure and its caption, rendered together — the caption is not optional context.
 *
 * It renders even when there are no rows, which is the whole point: the caption is where
 * the counts live, and "you have squeezed from UTG six times, all below the threshold" is
 * exactly what an empty chart needs to say and cannot say from an empty state alone.
 *
 * Memoized, because progress on a second upload re-renders the page many times over the charts
 * of the first.
 */
const Figure = memo(function Figure({
  figure,
  emptyMessage,
}: {
  figure: DeltaFigure
  emptyMessage: string
}) {
  return (
    <section className="chart-section">
      {/* Keyed by position, not by text: the lines are a fixed, ordered list, and two
          translations that happen to come out identical would collide on a text key. */}
      {figure.caption.map((line, i) => (
        <p key={i} className="chart-caption">
          {line}
        </p>
      ))}
      {figure.traces.length > 0 ? (
        <FittedPlot figure={figure} fitting={DELTA_FITTING} />
      ) : (
        <div className="no-data">{emptyMessage}</div>
      )}
    </section>
  )
})

/** Memoized for the same reason as `Figure`. */
const UsagePlot = memo(function UsagePlot({ figure }: { figure: HandUsageFigure }) {
  return <FittedPlot figure={figure} fitting={USAGE_FITTING} />
})

export const SituationCharts = forwardRef<SituationChartsRef, SituationChartsProps>(
  function SituationCharts({ handHistories }, ref) {
    const { t, i18n } = useTranslation()
    const [filters, setFilters] = useState<SituationFilters>(DEFAULT_FILTERS)
    const [usagePosition, setUsagePosition] = useState<number | null>(null)
    const [scope, setScope] = useState<HandClassScope>(DEFAULT_SCOPE)

    // Carries the input it was built from, so staleness is a fact rather than a flag.
    const [built, setBuilt] = useState<{
      classification: Classification
      from: HandHistory[]
    } | null>(null)

    const [progress, setProgress] = useState({ done: 0, of: handHistories })
    const [failedFor, setFailedFor] = useState<HandHistory[] | null>(null)

    const hasHands = handHistories.length > 0

    useEffect(() => {
      // Classifying nothing would leave empty charts on screen, claiming Hero never played a
      // hand, for as long as the first real upload takes to classify.
      if (!hasHands) return
      let cancelled = false
      classifyHandHistories(handHistories, done => {
        if (!cancelled) setProgress({ done, of: handHistories })
      })
        .then(classification => {
          if (!cancelled) setBuilt({ classification, from: handHistories })
        })
        .catch(err => {
          console.error('Classifying hands failed:', err)
          if (!cancelled) setFailedFor(handHistories)
        })
      return () => {
        cancelled = true
      }
    }, [handHistories, hasHands])

    const hasFailed = failedFor === handHistories
    // After a failure there is nothing to show or export: the charts of an earlier upload would
    // pass for charts of everything loaded.
    const shown = hasFailed ? null : built
    const isComputing = hasHands && !hasFailed && built?.from !== handHistories
    // Progress left over from an earlier upload says nothing about this one.
    const done = progress.of === handHistories ? progress.done : 0

    const usageTallies = useMemo(
      () => (built === null ? null : tallyHandUsage(built.classification.firstDecisions)),
      [built]
    )

    const usage = useMemo(
      () =>
        usageTallies === null
          ? null
          : getHandUsageData(usageTallies, usagePosition, t),
      [usageTallies, usagePosition, t]
    )

    const ledger = useMemo(
      () =>
        built === null
          ? null
          : getSituationLedgerData(
              built.classification.situations,
              filters,
              t,
              built.classification.droppedHands
            ),
      [built, filters, t]
    )

    // Deliberately not depending on `scope`: picking a different action to break down must
    // not rebuild the ledger, which does not depend on that choice.
    const handClass = useMemo(
      () =>
        built === null
          ? null
          : getHandClassProfitData(built.classification.situations, filters, scope, t),
      [built, filters, scope, t]
    )

    useImperativeHandle(ref, () => ({
      getExportPayload(): SituationExport | null {
        if (shown === null || usageTallies === null) return null

        return {
          rows: exportableSituations(shown.classification.situations),
          usage: usageTallies,
          usagePosition,
          // Whatever is on screen right now: the file opens showing the chart you exported,
          // and the dropdowns then move from there.
          filters,
          scope,
          // The whole dictionary, resolved the way i18next resolves it — the current
          // language over the English fallback. Not the subset the charts use today: that
          // list would fall behind the code, and the first thing it dropped would render in
          // the exported file as a raw `chart.situation.family.squeeze`.
          strings: {
            ...(en as Record<string, string>),
            ...(i18n.getResourceBundle(i18n.resolvedLanguage ?? 'en', 'translation') ?? {}),
          },
          droppedHands: shown.classification.droppedHands,
        }
      },
      isComputing() {
        return isComputing
      },
    }))

    if (!hasHands) {
      return <div className="no-data">{t('charts.noSituationData')}</div>
    }

    return (
      <div className="charts-container">
        {hasFailed && (
          <div className="chart-error" role="alert">
            <p>{t('chart.situation.failed')}</p>
          </div>
        )}

        {isComputing && (
          <div className="chart-loading">
            <div className="progress-bar">
              <div
                className="progress-fill"
                style={{ width: `${(done / handHistories.length) * 100}%` }}
              />
            </div>
            <p className="progress-message">
              {t('progress.chart.situations', { current: done, total: handHistories.length })}
            </p>
          </div>
        )}

        {shown && usage && (
          <section className="chart-section">
            <ChartCaption lines={usage.caption} />
            <ButtonBar
              control={USAGE_POSITION_CONTROL}
              state={usagePosition}
              onChange={setUsagePosition}
            />
            <UsagePlot figure={usage} />
          </section>
        )}

        {/* Not before there are charts: controls with nothing under them look broken. */}
        {shown && ledger && handClass && (
          <ControlThread
            label={t('chart.situation.group')}
            bar={<ControlBar controls={FILTER_CONTROLS} state={filters} onChange={setFilters} />}
          >
            <Figure figure={ledger} emptyMessage={t('chart.situation.empty')} />

            {/* The class chart's own two controls, kept beside it rather than in the bar above:
                they do not narrow the data, they choose which row of the ledger to open up. */}
            <ControlThread
              label={t('chart.handClass.group')}
              bar={<ControlBar controls={SCOPE_CONTROLS} state={scope} onChange={setScope} />}
            >
              <Figure figure={handClass} emptyMessage={t('chart.handClass.empty')} />
            </ControlThread>
          </ControlThread>
        )}
      </div>
    )
  }
)
