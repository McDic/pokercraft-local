/**
 * How a chart adapts to the width it is drawn at.
 *
 * Plotly stretches a chart to its container but never rearranges it. The app (`FittedPlot`) and
 * the exported file (`FigureBlock` in situationRuntime.ts) measure the width; what to do about
 * it is decided here, once for both.
 */

import type { Data, Layout } from 'plotly.js'
import type { DeltaFigure } from './handHistory/deltaFigure'
import { fitDeltaFigure, isDeltaFigureNarrow } from './handHistory/deltaFigure'
import type { HandUsageFigure } from './handHistory/handUsage'
import { fitHandUsage, shouldStackGrids } from './handHistory/handUsage'

export interface Figure {
  traces: Data[]
  layout: Partial<Layout>
}

export interface Fitting<F extends Figure> {
  /** The figure for a plot this many pixels wide. Zero means the width is not known yet. */
  fit: (figure: F, width: number) => F
  /**
   * Whether that width gets the narrow arrangement. A change of answer calls for drawing from
   * scratch: updated in place, Plotly keeps a wrapped legend's old height.
   */
  isNarrow: (width: number) => boolean
}

export const DELTA_FITTING: Fitting<DeltaFigure> = {
  fit: fitDeltaFigure,
  isNarrow: isDeltaFigureNarrow,
}

export const USAGE_FITTING: Fitting<HandUsageFigure> = {
  fit: fitHandUsage,
  isNarrow: shouldStackGrids,
}

/** How long a width has to hold before a chart is redrawn for it. */
export const SETTLE_MS = 100

/**
 * Call `onWidth` with the width of `el`: at once the first time, and then whenever a new width
 * has settled. Redrawing at every step of a window being dragged would freeze the page.
 *
 * A width of zero is ignored. It means that `el` is hidden, by its tab or by a failed draw, and
 * keeping the last real width avoids a needless redraw when it is shown again.
 */
export function watchWidth(el: HTMLElement, onWidth: (width: number) => void): () => void {
  if (typeof ResizeObserver === 'undefined') return () => {}
  let reported = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const observer = new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width
    if (width === 0) return
    clearTimeout(timer)
    if (width === reported) return
    const report = () => {
      reported = width
      onWidth(width)
    }
    if (reported === 0) report()
    else timer = setTimeout(report, SETTLE_MS)
  })
  observer.observe(el)
  return () => {
    clearTimeout(timer)
    observer.disconnect()
  }
}

/**
 * Keep a tapped point's label on screen, in every plot inside `box`.
 *
 * With `dragmode: false`, which is what lets a finger scroll the page, Plotly no longer stops
 * the browser from following a tap with simulated mouse events, and those clear the label the
 * tap has just shown. A swipe is left alone: once it scrolls, its touch cannot be cancelled.
 */
export function keepLabelsOnTap(box: HTMLElement): () => void {
  const onTouchEnd = (event: TouchEvent) => {
    const isOnPlotArea = (event.target as Element).closest('.nsewdrag') !== null
    if (isOnPlotArea && event.cancelable) event.preventDefault()
  }
  box.addEventListener('touchend', onTouchEnd, { passive: false })
  return () => box.removeEventListener('touchend', onTouchEnd)
}
