/**
 * The one Plotly `config` every chart is drawn with — in the app, in the static
 * export charts, and in the export's live situation runtime.
 */

import type { Config } from 'plotly.js'

export const PLOT_CONFIG: Readonly<Partial<Config>> = Object.freeze<Partial<Config>>({
  responsive: true,
  // Plotly 4 turned the "Upload to Cloud" modebar button on by default. It posts the
  // chart's data to cloud.plotly.com, and this app's whole promise is that hand
  // histories never leave the browser — so it stays off everywhere.
  showSendToCloud: false,
  // Nothing here uses a selection, and choosing one of these tools on a chart drawn with
  // `dragmode: false` would stop a finger from scrolling the page, with no button to undo it.
  modeBarButtonsToRemove: ['select2d', 'lasso2d'],
})
