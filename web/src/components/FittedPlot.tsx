/** A chart that is rearranged, not just stretched, to fit its width. See visualization/fitting.ts. */

import { useEffect, useMemo, useRef, useState } from 'react'
import Plot from './plot'
import { PLOT_CONFIG } from '../visualization/plotConfig'
import {
  keepLabelsOnTap,
  watchWidth,
  type Figure,
  type Fitting,
} from '../visualization/fitting'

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
  useEffect(() => watchWidth(box.current!, setWidth), [])
  useEffect(() => keepLabelsOnTap(box.current!), [])

  const fitted = useMemo(() => fitting.fit(figure, width), [fitting, figure, width])

  // A copy, because Plotly writes into the layout it is given: it stores the domain it narrowed
  // to keep cells square, and the next `fit` would start from that. And the same copy for as
  // long as the figure is the same, because a new object makes Plotly redraw everything.
  const layout = useMemo(
    () => ({ ...structuredClone(fitted.layout), autosize: true }),
    [fitted]
  )

  return (
    <div ref={box}>
      <Plot
        // See `Fitting.isNarrow` on why this is redrawn from scratch.
        key={fitting.isNarrow(width) ? 'narrow' : 'wide'}
        data={fitted.traces}
        layout={layout}
        useResizeHandler
        style={{ width: '100%', height: `${fitted.layout.height}px` }}
        config={PLOT_CONFIG}
      />
    </div>
  )
}
