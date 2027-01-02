/** Which charts hang from which row of controls in Preflop Situations. */

import en from '../i18n/locales/en.json'

const CHARTS: Array<[name: string, firstWords: string]> = [
  ['usage', en['chart.handUsage.caption.cells']],
  ['ledger', en['chart.situation.ledger.caption.row']],
  ['handClass', en['chart.handClass.caption.reading']],
]

/** A chart's name, or a row of controls (by its labels) and everything under it. */
export type Outline = string | { controls: string[]; affects: Outline[] }

/**
 * What the page says affects what, read from its structure.
 *
 * The app and the exported file build that structure separately, so both are checked against
 * `EXPECTED_OUTLINE`.
 */
export function controlOutline(root: Element): Outline[] {
  return [...root.children].flatMap((node): Outline[] => {
    if (node.className === 'control-thread') {
      const [bar, children] = node.children
      const labels = [...bar.querySelectorAll('label')].map(l => l.firstChild?.textContent ?? '')
      return [{ controls: labels, affects: controlOutline(children) }]
    }
    if (node.tagName === 'SECTION') {
      return [CHARTS.find(([, text]) => node.textContent?.includes(text))?.[0] ?? 'unknown chart']
    }
    return controlOutline(node)
  })
}

export const EXPECTED_OUTLINE: Outline[] = [
  'usage',
  {
    controls: [
      en['chart.situation.filter.opener'],
      en['chart.situation.filter.stack'],
      en['chart.situation.filter.table'],
      en['chart.situation.filter.minSample'],
    ],
    affects: [
      'ledger',
      {
        controls: [en['chart.handClass.filter.action'], en['chart.handClass.filter.position']],
        affects: ['handClass'],
      },
    ],
  },
]
