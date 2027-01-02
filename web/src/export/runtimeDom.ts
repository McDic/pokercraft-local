/**
 * What the live sections of the exported file are built from: elements, and figures that refit
 * themselves. Runs inside the download, so the import rules in situationRuntime.ts apply.
 */

import type { Figure, Fitting } from '../visualization/fitting'
import { keepLabelsOnTap, watchWidth } from '../visualization/fitting'
import { PLOT_CONFIG } from '../visualization/plotConfig'
import { toLightLayout } from './lightTheme'

/** Loaded from the CDN by the exported page, before this script runs, unless that failed. */
interface Plotly {
  react: (el: HTMLElement, data: unknown[], layout: unknown, config: unknown) => Promise<unknown>
  purge: (el: HTMLElement) => void
}
declare const window: { Plotly?: Plotly } & Window

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  return node
}

/**
 * A figure and its caption. The caption is re-rendered too: its counts depend on the filters.
 *
 * The figure is rearranged to fit whenever its width changes, as `FittedPlot` does in the app.
 */
export class FigureBlock<F extends Figure & { caption: string[] }> {
  readonly root = el('section')
  private readonly caption = el('div')
  private readonly container = el('div', 'chart-container')
  private readonly plot = el('div')
  private readonly empty = el('div', 'no-data')
  private readonly fitting: Fitting<F>
  private readonly emptyMessage: () => string
  private figure: F | null = null
  private width = 0
  /** What is on screen now, to tell whether a new width changes anything. */
  private drawn: { fitted: F; narrow: boolean } | null = null

  constructor(fitting: Fitting<F>, emptyMessage: () => string) {
    this.fitting = fitting
    this.emptyMessage = emptyMessage
    this.plot.style.width = '100%'
    this.container.append(this.plot)
    keepLabelsOnTap(this.container)
    this.root.append(this.caption, this.empty, this.container)

    watchWidth(this.plot, width => {
      this.width = width
      this.draw()
    })
  }

  /** Put controls between the caption and the figure. */
  addControls(controls: HTMLElement): void {
    this.caption.after(controls)
  }

  render(figure: F): void {
    this.figure = figure
    this.caption.replaceChildren(
      ...figure.caption.map(line => {
        const p = el('p', 'chart-caption')
        p.textContent = line
        return p
      })
    )

    // An empty chart still gets its caption: that is where the counts live, and
    // "you have squeezed from UTG six times, all below the threshold" is exactly what an
    // empty chart needs to say and cannot say from an empty state alone.
    const hasRows = figure.traces.length > 0
    this.empty.textContent = hasRows ? '' : this.emptyMessage()
    this.empty.style.display = hasRows ? 'none' : ''
    this.container.style.display = hasRows ? '' : 'none'

    if (!hasRows) {
      window.Plotly?.purge(this.plot)
      this.drawn = null
      return
    }
    this.draw()
  }

  private draw(): void {
    if (this.figure === null || this.figure.traces.length === 0) return
    const fitted = this.fitting.fit(this.figure, this.width)
    // Where the arrangement stays the same, Plotly's own responsive resizing is enough.
    if (fitted === this.drawn?.fitted) return
    const narrow = this.fitting.isNarrow(this.width)
    const rearranged = this.drawn !== null && narrow !== this.drawn.narrow
    this.drawn = { fitted, narrow }

    // A chart that fails must say so. Swallowing this would leave a blank white box and no
    // explanation — and the export would be the one surface in the app that hides a broken
    // chart, which is the exact regression PR #32 ("show the user when a chart fails") fixed
    // everywhere else. The message is deliberately not translated: it is a stack trace for a
    // person who is about to file a bug, not prose for a reader.
    const fail = (error: unknown) => {
      this.container.style.display = 'none'
      this.empty.style.display = ''
      this.empty.textContent = `Failed to draw this chart: ${String(error)}`
    }
    // Both ways of failing: if Plotly never loaded, this throws instead of rejecting.
    try {
      if (rearranged) window.Plotly!.purge(this.plot)
      window.Plotly!.react(
        this.plot,
        fitted.traces,
        toLightLayout(fitted.layout),
        PLOT_CONFIG
      ).catch(fail)
    } catch (error) {
      fail(error)
    }
  }
}
