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
