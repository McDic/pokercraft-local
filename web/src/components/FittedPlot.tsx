/** A chart that is rearranged, not just stretched, to fit its width. See visualization/fitting.ts. */

import { useEffect, useMemo, useRef, useState } from 'react'
import Plot from './plot'
import { PLOT_CONFIG } from '../visualization/plotConfig'
import { keepLabelsOnTap, type Figure, type Fitting } from '../visualization/fitting'

export function FittedPlot<F extends Figure>({
  figure,
  fitting,
}: {
  figure: F
  fitting: Fitting<F>
}) {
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

  useEffect(() => keepLabelsOnTap(box.current!), [])

  const { traces, layout } = useMemo(() => fitting.fit(figure, width), [fitting, figure, width])

  return (
    <div ref={box}>
      <Plot
        // See `Fitting.isNarrow` on why this is redrawn from scratch.
        key={fitting.isNarrow(width) ? 'narrow' : 'wide'}
        data={traces}
        layout={{ ...layout, autosize: true }}
        useResizeHandler
        style={{ width: '100%', height: `${layout.height}px` }}
        config={PLOT_CONFIG}
      />
    </div>
  )
}
