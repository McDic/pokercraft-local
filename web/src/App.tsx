import { useState, useEffect, useRef, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import './App.css'

// Components
import {
  Header,
  FileUploader,
  ChartTabs,
  type ChartTab,
  TournamentCharts,
  type TournamentChartsRef,
  HandHistoryCharts,
  type HandHistoryChartsRef,
  SituationCharts,
  type SituationChartsRef,
  DeepDiveCharts,
  SavedFilesBar,
  ConfirmModal,
  ErrorBoundary,
  SponsorCard,
} from './components'

// Hooks
import { useAnalysisWorker } from './hooks/useAnalysisWorker'
import { useSavedFiles } from './hooks/useSavedFiles'

// Export
import { generateExportHTML, downloadHTML, type ExportChart } from './export/htmlExport'
import type { SituationExport } from './export/situationPayload'
import type { TranslationKey } from './i18n'

/** Local timestamp `YYYY-MM-DD_HH-MM-SS` for export filenames (colon-free for all OSes). */
function exportTimestamp(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return (
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` +
    `_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`
  )
}

/**
 * How each tab exports: its heading, its div-id prefix, and the word in the filename.
 *
 * One table rather than three ternaries, because the previous shape — "tournament, or else
 * hand history" — silently mislabelled the situation tab's export the moment a third tab
 * existed: right charts, wrong filename, wrong heading.
 */
const EXPORT_BY_TAB: Record<
  ChartTab,
  { titleKey: TranslationKey; prefix: string; filename: string }
> = {
  tournament: {
    titleKey: 'export.section.tournament',
    prefix: 'tournament',
    filename: 'tournament',
  },
  handHistory: {
    titleKey: 'export.section.handHistory',
    prefix: 'hand',
    filename: 'stack-equity',
  },
  situation: {
    titleKey: 'export.section.situation',
    prefix: 'situation',
    // Matches what the tab and the export heading both call it ("Preflop Situations").
    // `prefix` is a DOM id and need not, but a filename is read by a person.
    filename: 'preflop-situations',
  },
  // The Deep Dive tab has no export in v1 (its export affordance is disabled while it is
  // active), even though its Late Registration section now draws figures. This entry only satisfies the exhaustive
  // Record<ChartTab, …> type; it is never read at runtime.
  deepDive: {
    titleKey: 'export.section.deepDive',
    prefix: 'deepdive',
    filename: 'deep-dive',
  },
}

/**
 * What one tab exports.
 *
 * Two shapes, not one: the tournament and stack-and-equity tabs export *figures*, while the
 * situation tab exports the decisions behind them plus a runtime, so its filter dropdowns keep
 * working in the downloaded file. See `export/situationPayload.ts`.
 */
interface ExportRequest {
  tab: ChartTab
  charts: ExportChart[]
  situation?: SituationExport
}

function App() {
  const { t, i18n } = useTranslation()
  const [activeTab, setActiveTab] = useState<ChartTab>('tournament')
  const [pendingExport, setPendingExport] = useState<ExportRequest | null>(null)
  /** An upload waiting for the user to say whether to keep its files. */
  const [pendingUpload, setPendingUpload] = useState<File[] | null>(null)
  const [isConfirmingClear, setIsConfirmingClear] = useState(false)
  const savedFiles = useSavedFiles()
  const tournamentChartsRef = useRef<TournamentChartsRef>(null)
  const handHistoryChartsRef = useRef<HandHistoryChartsRef>(null)
  const situationChartsRef = useRef<SituationChartsRef>(null)

  const {
    isLoading,
    isParsing,
    isAnalyzing,
    parseProgress,
    analyzeProgress,
    tournaments,
    handHistories,
    bankrollResults,
    errors,
    parseFiles,
    runAnalysis,
  } = useAnalysisWorker(savedFiles.save)

  const handleFilesSelected = (selected: FileList | File[]) => {
    const files = Array.from(selected)
    if (!savedFiles.mustAsk) {
      parseFiles(files)
      return
    }
    setPendingUpload(files)
    // The dialog says what will happen to the files already saved, so it needs the current count.
    // It opens once that is done.
    savedFiles.recount()
  }

  const answerKeep = (keep: boolean) => {
    savedFiles.answer(keep)
    if (pendingUpload) parseFiles(pendingUpload)
    setPendingUpload(null)
  }

  const handleRestore = async () => {
    const files = await savedFiles.restore()
    if (files.length > 0) parseFiles(files)
  }

  // Auto-run analysis whenever the tournament set actually changes. `tournaments`
  // keeps its identity when a parse adds nothing new, so this fires exactly once
  // per real data change.
  // (Hand history analysis is handled independently by HandHistoryCharts)
  useEffect(() => {
    if (tournaments.length > 0) {
      runAnalysis()
    }
  }, [tournaments, runAnalysis])

  // Plotly sizes each chart to its container at draw time. A chart first drawn inside a hidden
  // (`display:none`) tab is drawn at width 0: an SVG chart still recovers, because the browser
  // scales its viewBox to the container once shown, but a WebGL (`scattergl`) chart's drawing
  // buffer stays 0×0 and paints blank until something resizes it. react-plotly's `useResizeHandler`
  // listens on window resize only, so nudge it on every tab switch — by the time this effect runs
  // the now-visible tab has its real width, and the dispatch makes every mounted Plot re-fit. This
  // became load-bearing when the RR-by-Rank and Chip Histories charts moved to WebGL.
  useEffect(() => {
    window.dispatchEvent(new Event('resize'))
  }, [activeTab])

  // The export follows whatever language the site is currently in: the charts were
  // built in it, so anything else would mean rebuilding every figure.
  const language = i18n.resolvedLanguage ?? 'en'
  const runExport = useCallback(
    ({ tab, charts, situation }: ExportRequest) => {
      const { titleKey, prefix, filename } = EXPORT_BY_TAB[tab]
      const html = generateExportHTML([{ titleKey, prefix, charts, situation }], t, language)
      downloadHTML(html, `pokercraft-${filename}-${exportTimestamp()}.html`)
    },
    [t, language]
  )

  const handleExport = useCallback(() => {
    // Export only the currently-active tab.
    const isTournament = activeTab === 'tournament'
    const activeRef = isTournament
      ? tournamentChartsRef.current
      : activeTab === 'handHistory'
        ? handHistoryChartsRef.current
        : situationChartsRef.current

    // The situation tab exports its data and a runtime rather than figures, so that its
    // filters keep working offline. Everything else exports the figures it is showing.
    const request: ExportRequest =
      activeTab === 'situation'
        ? {
            tab: activeTab,
            charts: [],
            situation: situationChartsRef.current?.getExportPayload() ?? undefined,
          }
        : {
            tab: activeTab,
            charts:
              (isTournament ? tournamentChartsRef.current : handHistoryChartsRef.current)
                ?.getChartData() ?? [],
          }

    if (request.charts.length === 0 && request.situation === undefined) return

    // Eager export: warn if charts may still be incomplete. This covers the chart
    // component's own generation loop (isComputing) plus the bankroll simulation,
    // which runs in the analysis worker (isLoading) rather than inside
    // TournamentCharts. The analysis worker only produces tournament charts, so
    // isLoading is only relevant to the tournament tab — gating it there avoids a
    // false "still calculating" warning when exporting hand history during analysis.
    if ((isTournament && isLoading) || activeRef?.isComputing()) {
      setPendingExport(request)
      return
    }

    runExport(request)
  }, [activeTab, isLoading, runExport])

  // Auto-switch to whichever tab is the only one with data.
  //
  // Adjusted during render rather than in an effect. As an effect this committed the stale tab,
  // painted it, then immediately re-rendered with the corrected one — the cascading render the
  // hook lint flags, and a visible flash of the wrong tab on upload. Setting state during render
  // makes React discard this pass and re-run the component before committing anything, so only
  // the corrected tab ever reaches the DOM.
  //
  // The counts are tracked in state (React's documented pattern) instead of compared in an
  // effect body, which is what keeps this from looping: the branch only runs on the render
  // where a count actually changed.
  // Seeded with zeros rather than the live counts so that a first render which already has data
  // still gets the switch, exactly as the effect did by running on mount. The hook always starts
  // from empty arrays today, so the two seedings are indistinguishable — but they stop being so
  // the moment initial state comes from anywhere else (a restore, an initial-data prop, or this
  // state being lifted so an ErrorBoundary reset remounts App with data intact), and the failure
  // would be silent: a hand-history-only user left staring at an empty Tournament tab.
  const [prevCounts, setPrevCounts] = useState({ tournaments: 0, handHistories: 0 })
  if (
    prevCounts.tournaments !== tournaments.length ||
    prevCounts.handHistories !== handHistories.length
  ) {
    setPrevCounts({ tournaments: tournaments.length, handHistories: handHistories.length })
    if (tournaments.length === 0 && handHistories.length > 0) {
      setActiveTab('handHistory')
    } else if (tournaments.length > 0 && handHistories.length === 0) {
      setActiveTab('tournament')
    }
  }

  return (
    <div className="app">
      <Header
        onExport={
          // The Deep Dive tab has no export in v1 (it shows a table, not figures), so the
          // export affordance is disabled while it is active.
          activeTab !== 'deepDive' && (tournaments.length > 0 || handHistories.length > 0)
            ? handleExport
            : undefined
        }
      />

      <FileUploader
        onFilesSelected={handleFilesSelected}
        isParsing={isParsing}
        parseProgress={parseProgress}
        tournamentCount={tournaments.length}
        handHistoryCount={handHistories.length}
        savedFilesStatus={savedFiles.status}
        savedCount={savedFiles.savedCount}
        onRestore={handleRestore}
        onStartFresh={savedFiles.startFresh}
      />

      <SavedFilesBar
        savedCount={savedFiles.savedCount}
        savedThisVisit={savedFiles.savedThisVisit}
        isUnavailable={savedFiles.status === 'unavailable'}
        isClearing={savedFiles.isClearing}
        error={savedFiles.error}
        onClear={() => setIsConfirmingClear(true)}
      />

      {errors.length > 0 && (
        <div className="errors">
          <h3>{t('errors.title')}</h3>
          <ul>
            {errors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      <ChartTabs
        activeTab={activeTab}
        onTabChange={setActiveTab}
        tournamentCount={tournaments.length}
        handHistoryCount={handHistories.length}
      />

      {/* Keep both chart trees mounted (display:none) instead of conditional rendering
          to preserve computation state and progress bars across tab switches.
          Tradeoff: higher memory usage from persistent Plotly DOM nodes. */}
      <div style={{ display: activeTab === 'tournament' ? 'block' : 'none' }}>
        <ErrorBoundary
          labelKey="errorBoundary.label.tournamentCharts"
          resetKeys={[tournaments, bankrollResults]}
        >
          <TournamentCharts
            ref={tournamentChartsRef}
            tournaments={tournaments}
            bankrollResults={bankrollResults}
            isAnalyzing={isAnalyzing}
            analyzeProgress={analyzeProgress}
          />
        </ErrorBoundary>
      </div>

      <div style={{ display: activeTab === 'handHistory' ? 'block' : 'none' }}>
        <ErrorBoundary labelKey="errorBoundary.label.handHistoryCharts" resetKeys={[handHistories]}>
          <HandHistoryCharts ref={handHistoryChartsRef} handHistories={handHistories} />
        </ErrorBoundary>
      </div>

      <div style={{ display: activeTab === 'situation' ? 'block' : 'none' }}>
        <ErrorBoundary labelKey="errorBoundary.label.situationCharts" resetKeys={[handHistories]}>
          <SituationCharts ref={situationChartsRef} handHistories={handHistories} />
        </ErrorBoundary>
      </div>

      <div style={{ display: activeTab === 'deepDive' ? 'block' : 'none' }}>
        <ErrorBoundary
          labelKey="errorBoundary.label.deepDiveCharts"
          resetKeys={[tournaments, handHistories]}
        >
          <DeepDiveCharts tournaments={tournaments} handHistories={handHistories} />
        </ErrorBoundary>
      </div>

      {/* Before the ConfirmModals, which must stay last in the DOM: they have no focus trap, so Tab
          past their buttons would otherwise land on this link behind the overlay. */}
      <footer className="app-footer">
        <SponsorCard />
      </footer>

      <ConfirmModal
        open={pendingExport !== null}
        title={t('modal.export.title')}
        message={t('modal.export.message')}
        confirmLabel={t('modal.export.confirm')}
        cancelLabel={t('modal.cancel')}
        onConfirm={() => {
          if (pendingExport) runExport(pendingExport)
          setPendingExport(null)
        }}
        onCancel={() => setPendingExport(null)}
      />

      {/* Dismissing this one counts as "No thanks", so nothing is ever saved by accident. */}
      <ConfirmModal
        open={pendingUpload !== null && savedFiles.status === 'ready'}
        title={t('modal.keep.title')}
        message={
          savedFiles.keepEffect === 'first'
            ? t('modal.keep.message.first')
            : savedFiles.keepEffect === 'add'
              ? t('modal.keep.message.add', { value: savedFiles.savedCount })
              : t('modal.keep.message.replace', { value: savedFiles.savedCount })
        }
        confirmLabel={t('modal.keep.confirm')}
        cancelLabel={t('modal.keep.decline')}
        onConfirm={() => answerKeep(true)}
        onCancel={() => answerKeep(false)}
      />

      <ConfirmModal
        open={isConfirmingClear}
        title={t('modal.clear.title')}
        message={t('modal.clear.message')}
        confirmLabel={t('modal.clear.confirm')}
        cancelLabel={t('modal.cancel')}
        onConfirm={() => {
          setIsConfirmingClear(false)
          savedFiles.clear()
        }}
        onCancel={() => setIsConfirmingClear(false)}
      />
    </div>
  )
}

export default App
