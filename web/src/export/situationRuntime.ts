/**
 * The situation charts, running inside the exported HTML file.
 *
 * This module is bundled on its own (see the `virtual:export-runtime` plugin in
 * vite.config.ts) and inlined into the downloaded page as a plain `<script>`. It is the only
 * section that computes anything in the download: Deep Dive (deepDiveRuntime.ts) only lays out.
 *
 * ## It imports the real chart code, and that is the whole point
 *
 * The exported file has live dropdowns, so it has to re-aggregate — which means the
 * aggregation has to exist twice: once in the app, once in the download. The tempting version
 * is a second implementation, hand-written into a template string. It would work, and then it
 * would drift, and the drift would be *silent*: the ledger and the hand-class chart share a
 * significance rule (blue/red only when the 95% interval clears zero), an exclusions gate, and
 * a fold baseline. A downloaded chart that scored any of those differently would not look
 * broken. It would look like a chart, and it would be lying.
 *
 * So there is no second implementation. This calls `getHandUsageData`, `getSituationLedgerData`
 * and `getHandClassProfitData` — the same functions, from the same files, that the React
 * components call. The exported file and the app cannot disagree, because they are running the
 * same code.
 *
 * The imports below are all pure: every i18n and Plotly reference in that chain is an
 * `import type`, so the bundle is a few KB of arithmetic with no runtime dependencies. Keep it
 * that way — importing anything that reaches `src/i18n/index.ts` would pull i18next, its
 * language detector, and `localStorage` access into a static file.
 */

import type { Translate } from '../i18n'
import type { PreflopSituation } from '../analysis/preflopSituation'
import { DELTA_FITTING, USAGE_FITTING } from '../visualization/fitting'
import { getSituationLedgerData } from '../visualization/handHistory/situationLedger'
import type { HandClassScope } from '../visualization/handHistory/handClassProfit'
import { getHandClassProfitData } from '../visualization/handHistory/handClassProfit'
import type { SituationFilters } from '../visualization/handHistory/situationFilters'
import type { Control } from '../visualization/handHistory/situationControls'
import {
  FILTER_CONTROLS,
  SCOPE_CONTROLS,
  USAGE_POSITION_CONTROL,
} from '../visualization/handHistory/situationControls'
import { getHandUsageData } from '../visualization/handHistory/handUsage'
import type { SituationExport } from './situationPayload'
import { unpackSituation } from './situationPayload'
import { FigureBlock, el } from './runtimeDom'

/**
 * i18next, minus i18next.
 *
 * The strings are already resolved for the export's language (with the English fallback
 * applied), so all that is left of `t` is `{{placeholder}}` substitution. This matches
 * i18next's behaviour under the app's config — `escapeValue: false`, and an unknown
 * placeholder is left standing rather than replaced with "undefined", which is the difference
 * between a visible bug and an invisible one.
 */
export function makeTranslator(strings: Record<string, string>): Translate {
  return ((key: string, values?: Record<string, unknown>) => {
    const template = Object.prototype.hasOwnProperty.call(strings, key) ? strings[key] : key
    if (!values) return template
    return template.replace(/\{\{(\w+)}}/g, (whole: string, name: string) =>
      Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : whole
    )
  }) as unknown as Translate
}

/**
 * One control, as a labelled `<select>`.
 *
 * This is the whole of what the export does *not* share with the React filter bar: laying a
 * descriptor out as DOM instead of as JSX. What the control offers, and what choosing an
 * option means, comes from `situationControls.ts` — see the note there on why that half
 * cannot be allowed to exist twice.
 */
function renderControl<S>(
  control: Control<S>,
  state: () => S,
  t: Translate,
  onChange: (next: S) => void
): HTMLLabelElement {
  const label = el('label')
  label.append(t(control.labelKey))

  const box = el('select')
  for (const [value, text] of control.options(t)) {
    const option = el('option')
    option.value = value
    option.textContent = text
    box.append(option)
  }
  box.value = control.valueOf(state())
  box.addEventListener('change', () => onChange(control.apply(state(), box.value)))

  label.append(box)
  return label
}

function renderControls<S>(
  controls: Array<Control<S>>,
  state: () => S,
  t: Translate,
  onChange: (next: S) => void
): HTMLDivElement {
  const bar = el('div', 'situation-filters')
  bar.append(...controls.map(control => renderControl(control, state, t, onChange)))
  return bar
}

/** A bar of controls and everything it affects. The DOM half of `ControlThread`. */
function renderThread(label: string, bar: HTMLElement, affected: HTMLElement[]): HTMLDivElement {
  const children = el('div', 'control-children')
  children.append(
    ...affected.map(node => {
      const child = el('div', 'control-child')
      child.append(node)
      return child
    })
  )
  const thread = el('div', 'control-thread')
  thread.setAttribute('role', 'group')
  thread.setAttribute('aria-label', label)
  thread.append(bar, children)
  return thread
}

/** One control as a row of buttons. The DOM half of `ButtonBar` in `SituationCharts.tsx`. */
function renderButtons<S>(
  control: Control<S>,
  state: () => S,
  t: Translate,
  onChange: (next: S) => void
): HTMLDivElement {
  const bar = el('div', 'position-buttons')
  bar.setAttribute('role', 'group')
  bar.setAttribute('aria-label', t(control.labelKey))

  const buttons = control.options(t).map(([value, label]) => {
    const button = el('button')
    button.type = 'button'
    button.textContent = label
    button.addEventListener('click', () => {
      onChange(control.apply(state(), value))
      showPressed()
    })
    return { value, button }
  })
  const showPressed = () => {
    for (const { value, button } of buttons) {
      button.setAttribute('aria-pressed', String(value === control.valueOf(state())))
    }
  }
  showPressed()

  bar.append(...buttons.map(({ button }) => button))
  return bar
}

export function mount(root: HTMLElement, payload: SituationExport): void {
  const t = makeTranslator(payload.strings)
  const situations: PreflopSituation[] = payload.rows.map(unpackSituation)

  let filters: SituationFilters = payload.filters
  let scope: HandClassScope = payload.scope
  let usagePosition = payload.usagePosition

  const usage = new FigureBlock(USAGE_FITTING, () => '')
  usage.addControls(
    renderButtons(
      USAGE_POSITION_CONTROL,
      () => usagePosition,
      t,
      next => {
        usagePosition = next
        redrawUsage()
      }
    )
  )
  const ledger = new FigureBlock(DELTA_FITTING, () => t('chart.situation.empty'))
  const handClass = new FigureBlock(DELTA_FITTING, () => t('chart.handClass.empty'))

  function redrawUsage(): void {
    usage.render(getHandUsageData(payload.usage, usagePosition, t))
  }

  function redrawProfit(): void {
    ledger.render(getSituationLedgerData(situations, filters, t, payload.droppedHands))
    handClass.render(getHandClassProfitData(situations, filters, scope, t))
  }

  /** Only the class chart depends on the scope, so the ledger is left alone. */
  function redrawHandClass(): void {
    handClass.render(getHandClassProfitData(situations, filters, scope, t))
  }

  const filterBar = renderControls(
    FILTER_CONTROLS,
    () => filters,
    t,
    next => {
      filters = next
      redrawProfit()
    }
  )

  const scopeBar = renderControls(
    SCOPE_CONTROLS,
    () => scope,
    t,
    next => {
      scope = next
      // Only the class chart depends on the scope, so the ledger is left standing.
      redrawHandClass()
    }
  )

  root.append(
    usage.root,
    renderThread(t('chart.situation.group'), filterBar, [
      ledger.root,
      renderThread(t('chart.handClass.group'), scopeBar, [handClass.root]),
    ])
  )
  redrawUsage()
  redrawProfit()
}
