/**
 * HTML export utility for generating standalone Plotly chart files.
 *
 * Most sections are pictures: traces and a layout, serialized, drawn once. The situation
 * section is not — it ships the decisions and the aggregation code, and its filter dropdowns
 * keep working after the file is downloaded. See `situationRuntime.ts`. Nor is Deep Dive, whose
 * table can still be sorted. See `deepDiveRuntime.ts`.
 */

import type { Data, Layout } from 'plotly.js'
import { version as plotlyVersion } from 'plotly.js/package.json'
import runtimeSource from 'virtual:export-runtime'
import { getVersionInfo } from '../utils/version'
import { APP_URL, AUTHOR_URL, REPO_URL } from '../utils/links'
import type { Translate, TranslationKey } from '../i18n'
import type { SituationExport } from './situationPayload'
import type { DeepDiveExport } from './deepDiveRuntime'
import { toLightLayout } from './lightTheme'
import chartTabsCss from '../components/chartTabs.css?raw'
import controlThreadCss from '../components/controlThread.css?raw'
import deepDiveTableCss from '../components/deepDiveTable.css?raw'
import { PLOT_CONFIG } from '../visualization/plotConfig'

export interface ExportChart {
  /** Already translated; rendered as the chart's heading in the exported file. */
  name: string
  traces: Data[]
  layout: Partial<Layout>
  /**
   * Already translated. Prose that has to travel with the chart — how to read it, what it
   * does not mean — one paragraph per entry.
   *
   * It lives here rather than in a Plotly annotation because prose has to *wrap*, and a
   * Plotly annotation is a single unbreakable line: narrow the window and it runs off the
   * edge of the figure. A caption is HTML, so the browser wraps it for free.
   */
  caption?: string[]
}

/** One heading's worth of the exported page. */
export interface ExportSection {
  titleKey: TranslationKey
  /**
   * Names the section's tab in the address (`#prefix`) and starts its div ids; must be unique on the page.
   */
  prefix: string
  charts: ExportChart[]
  /**
   * Renders as a *live* block instead of static figures: filter controls, three charts, and
   * enough data to re-aggregate them in the downloaded file.
   *
   * A section has figures or one live block, never both. The situation tab's charts only mean anything
   * next to the filters that produced them — an exported picture of "Open raise · SB" is a
   * different claim at 12bb than at 60bb, and a static file could not say which, let alone let
   * you change it.
   */
  situation?: SituationExport
  /** The other live block. */
  deepDive?: DeepDiveExport
}

/** The call that draws a live section, or null for one made of static figures. */
function liveMount(section: ExportSection): { name: string; payload: unknown } | null {
  if (section.situation) return { name: 'mountSituation', payload: section.situation }
  if (section.deepDive) return { name: 'mountDeepDive', payload: section.deepDive }
  return null
}

/** Is there anything in this section worth a heading? */
export function isPresent(section: ExportSection): boolean {
  return section.charts.length > 0 || liveMount(section) !== null
}

// Pinned to the installed plotly.js, so a dependency bump (say, for an advisory in the
// maplibre it bundles) reaches exported files too instead of leaving them on a stale script.
export const PLOTLY_CDN = `https://cdn.plot.ly/plotly-${plotlyVersion}.min.js`

const THEME_CSS = `
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    background: #111;
    color: #ddd;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    padding: 2rem;
  }
  .export-header {
    text-align: center;
    margin-bottom: 2rem;
    padding-bottom: 1rem;
    border-bottom: 1px solid #333;
  }
  .export-header h1 { font-size: 1.75rem; color: #fff; margin-bottom: 0.25rem; }
  .export-header .meta { color: #666; font-size: 0.8rem; }
  .export-header h1 a { color: inherit; text-decoration: none; }
  .export-header .meta a, .export-header .credits a { color: #8ab4f8; }
  .export-header .credits { margin: 0.5rem 0; }
  .export-header .credits a:first-child { color: #fff; font-weight: 600; }
  .chart-tabs .tab { text-decoration: none; }
  .section-title {
    font-size: 1.25rem;
    color: #aaa;
    margin: 2rem 0 1rem 0;
    padding-bottom: 0.5rem;
    border-bottom: 1px solid #282828;
  }
  .chart-title {
    font-size: 1rem;
    font-weight: 500;
    color: #888;
    margin: 1.5rem 0 0.5rem 0;
  }
  .chart-caption {
    font-size: 0.8rem;
    line-height: 1.5;
    color: #777;
    max-width: 100%;
    margin: 0 0 0.4rem 0;
  }
  .chart-container {
    background: #fff;
    border-radius: 12px;
    padding: 1rem;
    margin-bottom: 1.5rem;
    overflow: hidden;
  }
  @media (max-width: 768px) {
    body { padding: 1rem; }
    .chart-container { padding: 0.5rem; }
  }
  .situation-filters {
    display: flex;
    flex-wrap: wrap;
    gap: 1rem;
    margin: 1rem 0;
    padding: 0.75rem 1rem;
    background: #191919;
    border: 1px solid #2c2c2c;
    border-radius: 8px;
  }
  /* Inside a thread the spacing belongs to controlThread.css, or its lines fall short. */
  .control-thread > .situation-filters,
  .control-child .chart-container,
  .control-child .no-data { margin: 0; }
  .situation-filters label {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    font-size: 0.75rem;
    color: #888;
  }
  .situation-filters select {
    background: #222;
    color: #ddd;
    border: 1px solid #3a3a3a;
    border-radius: 4px;
    padding: 0.35rem 0.5rem;
    font-size: 0.85rem;
    font-family: inherit;
    min-width: 11rem;
  }
  .situation-filters select:hover { border-color: #555; }
  .position-buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin: 1rem 0;
  }
  .position-buttons button {
    background: #222;
    color: #ddd;
    border: 1px solid #3a3a3a;
    border-radius: 6px;
    padding: 0.35rem 0.75rem;
    font-size: 0.85rem;
    font-family: inherit;
    cursor: pointer;
  }
  .position-buttons button:hover { border-color: #888; }
  .position-buttons button[aria-pressed='true'] { background: #fff; color: #111; border-color: #fff; }
  .no-data {
    padding: 2rem;
    text-align: center;
    color: #666;
    background: #191919;
    border-radius: 8px;
    margin-bottom: 1.5rem;
  }
`

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Serialize a value for embedding inside an inline `<script>` element.
 *
 * `JSON.stringify` escapes neither `<` nor `/`, so a tournament named
 * `"</script>..."` — the name is copied verbatim out of the uploaded summary file,
 * and reaches the export through trace names and `customdata` — would close the
 * script element early, leaving a chart-less page. Escaping `<` as the `<`
 * escape keeps the JSON semantically identical while making `</script>`
 * unrepresentable, so the tokenizer can never leave the script-data state.
 */
function embedJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c')
}

function buildChartDivs(charts: ExportChart[], prefix: string): string {
  return charts
    .map(
      (chart, i) =>
        `<h3 class="chart-title">${escapeHtml(chart.name)}</h3>\n      ` +
        (chart.caption ?? [])
          .map(line => `<p class="chart-caption">${escapeHtml(line)}</p>\n      `)
          .join('') +
        `<div class="chart-container"><div id="${prefix}-${i}" style="width:100%;"></div></div>`
    )
    .join('\n      ')
}

function buildPlotCalls(charts: ExportChart[], prefix: string): string {
  return charts
    .map(
      (chart, i) => `draw(${embedJson(`${prefix}-${i}`)}, function() { return Plotly.newPlot(
        ${embedJson(`${prefix}-${i}`)},
        ${embedJson(chart.traces)},
        ${embedJson(toLightLayout(chart.layout))},
        ${embedJson(PLOT_CONFIG)}
      ); });`
    )
    .join('\n      ')
}

function externalLink(url: string, text: string): string {
  return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(text)}</a>`
}

/**
 * The bundled runtime, made safe to sit inside a `<script>` element.
 *
 * A `</script` anywhere in the source — even inside a string literal — ends the element and
 * spills the rest of the bundle onto the page as text. Backslash-escaping the slash is inert
 * in both of the places the sequence could legally occur (a string literal and a regex
 * literal), so the JavaScript means exactly the same thing and the tokenizer can no longer
 * leave the script-data state.
 */
function embedScript(source: string): string {
  return source.replace(/<\/script/gi, '<\\/script')
}

/**
 * Build the standalone HTML file.
 *
 * The charts' own text needs no work here: every title, axis, legend and hover
 * template was already translated when the figure was built, and the layouts are
 * serialized wholesale below. Only the page's own chrome is translated here.
 */
export function generateExportHTML(
  sections: ExportSection[],
  t: Translate,
  language: string
): string {
  const timestamp = new Date().toLocaleString(language)
  const version = getVersionInfo(t)
  const versionHtml = version.url
    ? externalLink(version.url, version.text)
    : escapeHtml(version.text)

  // A list rather than one parameter per section: the export follows the tabs, and a
  // positional (tournament, handHistory) pair had already started lying about which tab it
  // came from as soon as a third tab existed.
  const present = sections.filter(isPresent)

  // The runtime is inlined once, and only when something needs it — it is dead weight in a
  // tournament export, which has no filters to drive.
  const hasLive = present.some(s => liveMount(s) !== null)

  return `<!DOCTYPE html>
<html lang="${escapeHtml(language)}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(t('export.title'))}</title>
  <script src="${escapeHtml(PLOTLY_CDN)}"></script>
  <style>${THEME_CSS}${chartTabsCss}${controlThreadCss}${deepDiveTableCss}</style>
</head>
<body>
  <div class="export-header">
    <h1>${externalLink(APP_URL, t('export.heading'))}</h1>
    <div class="credits">${[
      externalLink(AUTHOR_URL, t('export.madeBy')),
      externalLink(APP_URL, t('export.openApp')),
      externalLink(REPO_URL, t('header.github')),
    ].join(' &middot; ')}</div>
    <div class="meta">${escapeHtml(t('export.meta.exportedOn', { timestamp }))} &middot; ${versionHtml}</div>
  </div>
  ${
    present.length > 1
      ? `<nav class="chart-tabs" aria-label="${escapeHtml(t('export.sections'))}">${present
          .map(s => `<a class="tab" href="#${s.prefix}">${escapeHtml(t(s.titleKey))}</a>`)
          .join('')}</nav>`
      : ''
  }
  ${present
    .map(
      s => `<div id="${s.prefix}-section" hidden>
      ${present.length > 1 ? '' : `<h2 class="section-title">${escapeHtml(t(s.titleKey))}</h2>`}
      ${liveMount(s) ? `<div id="${s.prefix}-app"></div>` : buildChartDivs(s.charts, s.prefix)}
    </div>`
    )
    .join('\n  ')}
  ${hasLive ? `<script>${embedScript(runtimeSource)}</script>` : ''}
  <script>
    document.addEventListener('DOMContentLoaded', function() {
      // One failure, such as Plotly not loading, must not take the rest of the page with it.
      function draw(id, run) {
        function fail(error) {
          console.error(error);
          var message = document.createElement('p');
          message.className = 'no-data';
          message.textContent = 'Failed to draw: ' + error;
          document.getElementById(id).append(message);
        }
        try {
          Promise.resolve(run()).catch(fail);
        } catch (error) {
          fail(error);
        }
      }
      var sections = [
      ${present
        .map(s => {
          const live = liveMount(s)
          const calls = live
            ? `draw(${embedJson(`${s.prefix}-app`)}, function() { PokercraftExport.${live.name}(
        document.getElementById(${embedJson(`${s.prefix}-app`)}),
        ${embedJson(live.payload)}
      ); });`
            : buildPlotCalls(s.charts, s.prefix)
          return `{ name: ${embedJson(s.prefix)}, drawn: false, draw: function() {
      ${calls}
      } }`
        })
        .join(',\n      ')}
      ];
      // The open tab is the one named in the address, so it can be linked to and the browser's
      // back button works. No element has the bare name as its id, or a click would scroll to it.
      function showTab() {
        var open = sections.find(function(s) { return '#' + s.name === location.hash; }) || sections[0];
        sections.forEach(function(s) {
          document.getElementById(s.name + '-section').hidden = s !== open;
        });
        document.querySelectorAll('.chart-tabs .tab').forEach(function(tab) {
          var isOpen = tab.getAttribute('href') === '#' + open.name;
          tab.classList.toggle('active', isOpen);
          if (isOpen) tab.setAttribute('aria-current', 'true');
          else tab.removeAttribute('aria-current');
        });
        // Drawn when first shown: a hidden chart has no width to draw at.
        if (!open.drawn) {
          open.drawn = true;
          open.draw();
        } else {
          // The window may have changed size while this tab was hidden.
          window.dispatchEvent(new Event('resize'));
        }
      }
      window.addEventListener('hashchange', showTab);
      showTab();
    });
  </script>
</body>
</html>`
}

export function downloadHTML(html: string, filename: string): void {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}
