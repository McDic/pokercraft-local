/** One position's hand-usage grids: side by side, or stacked where there is little room. */

import { memo, useEffect, useRef, useState } from 'react'
import Plot from './plot'
import { PLOT_CONFIG } from '../visualization/plotConfig'
import type { HandUsageFigure } from '../visualization/handHistory/handUsage'
import { shouldStackGrids, stackGrids } from '../visualization/handHistory/handUsage'

/** Memoized for the same reason as `Figure` in SituationCharts. */
export const HandUsagePlot = memo(function HandUsagePlot({ figure }: { figure: HandUsageFigure }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)

  // The element, not the window: this mounts inside a hidden tab, where it has no width until
  // the tab is opened.
  useEffect(() => {
    if (!box.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      // Leaving the tab hides this, which reports zero. Keeping the last real width means
      // coming back does not rebuild the chart, and the page does not jump.
      if (entry.contentRect.width > 0) setWidth(entry.contentRect.width)
    })
    observer.observe(box.current)
    return () => observer.disconnect()
  }, [])

  const stacked = shouldStackGrids(width)
  const { traces, layout } = stacked ? stackGrids(figure, width) : figure

  return (
    <div ref={box}>
      <Plot
        // See `shouldStackGrids` on why this is redrawn from scratch.
        key={stacked ? 'stacked' : 'side-by-side'}
        data={traces}
        layout={{ ...layout, autosize: true }}
        useResizeHandler
        style={{ width: '100%', height: `${layout.height}px` }}
        config={PLOT_CONFIG}
      />
    </div>
  )
})
