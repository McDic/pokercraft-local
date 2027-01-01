/**
 * One position's hand-usage grids: side by side, or stacked when the window is narrow.
 *
 * Its own component so that resizing the window redraws this figure and not its neighbours.
 */

import { useLayoutEffect, useRef, useState } from 'react'
import Plot from './plot'
import { PLOT_CONFIG } from '../visualization/plotConfig'
import type { HandUsageFigure } from '../visualization/handHistory/handUsage'
import { STACK_BELOW_PX, stackGrids } from '../visualization/handHistory/handUsage'
import { useWindowWidth } from '../hooks/useWindowWidth'

export function HandUsagePlot({ figure }: { figure: HandUsageFigure }) {
  const windowWidth = useWindowWidth()
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)

  // Measured before paint: the stacked height depends on the width actually available.
  useLayoutEffect(() => {
    setWidth(box.current?.clientWidth ?? 0)
  }, [windowWidth])

  const stacked = windowWidth < STACK_BELOW_PX && width > 0
  const { traces, layout } = stacked ? stackGrids(figure, width) : figure

  return (
    <div ref={box}>
      <Plot
        // Redrawn from scratch when the arrangement changes: updated in place, Plotly keeps
        // the wrapped legend's old height and draws it over the bottom row.
        key={stacked ? 'stacked' : 'side-by-side'}
        data={traces}
        layout={{ ...layout, autosize: true }}
        useResizeHandler
        style={{ width: '100%', height: `${layout.height}px` }}
        config={PLOT_CONFIG}
      />
    </div>
  )
}
