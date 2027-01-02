/** How much room a chart's own text takes up, which Plotly does not say before it draws. */

import type { Data } from 'plotly.js'

/**
 * How wide a string renders, in units of one Latin character.
 *
 * A budget counted in `String.length` is a budget in the wrong unit the moment the text is
 * not English. CJK glyphs are *full-width* — a Hangul syllable occupies about two Latin
 * characters — so 64 characters of Korean is roughly 128 characters of English, and the
 * hover text it wraps to is twice as wide as the budget claims. That is precisely the bug
 * `wrap` exists to prevent, re-created by the act of translating.
 *
 * The wide ranges are the East Asian Wide and Fullwidth blocks: Hangul syllables and the
 * leading jamo, the compatibility jamo, kana, the CJK ideographs, and fullwidth punctuation.
 * `Δ`, `±` and `·` are ambiguous-width and counted as one, which is what they render as in the
 * sans-serif Plotly draws hover text in.
 *
 * ## Combining jamo are zero, not two
 *
 * A Hangul syllable can arrive *decomposed* — `오` as ᄋ + ᅩ rather than as one code point.
 * That happens for reasons that have nothing to do with the language (macOS filenames and some
 * IMEs emit NFD), so it is a property of where a string came from, not of Korean. The medial
 * and final jamo are **combining**: they render *into* the preceding syllable block rather than
 * beside it, so `오` occupies two columns whether it is one code point or two. Counting each
 * jamo as full-width would measure that syllable at four and wrap the line half as wide as it
 * should be — the same bug as `String.length`, from the other direction.
 */
function isCombiningJamo(codePoint: number): boolean {
  return (
    (codePoint >= 0x1160 && codePoint <= 0x11ff) || // jamo medial and final
    (codePoint >= 0xd7b0 && codePoint <= 0xd7ff) // jamo extended-B (medial, final)
  )
}

function isFullWidth(codePoint: number): boolean {
  return (
    (codePoint >= 0x1100 && codePoint <= 0x115f) || // Hangul jamo initial
    (codePoint >= 0x2e80 && codePoint <= 0x303e) || // CJK radicals, symbols, punctuation
    (codePoint >= 0x3041 && codePoint <= 0x33ff) || // kana, compatibility jamo, CJK compat
    (codePoint >= 0x3400 && codePoint <= 0x4dbf) || // CJK extension A
    (codePoint >= 0x4e00 && codePoint <= 0x9fff) || // CJK unified ideographs
    (codePoint >= 0xa960 && codePoint <= 0xa97f) || // Hangul jamo extended-A (initial)
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) || // Hangul syllables
    (codePoint >= 0xf900 && codePoint <= 0xfaff) || // CJK compatibility ideographs
    (codePoint >= 0xfe30 && codePoint <= 0xfe6f) || // CJK compatibility forms
    (codePoint >= 0xff00 && codePoint <= 0xff60) || // fullwidth forms
    (codePoint >= 0xffe0 && codePoint <= 0xffe6)
  )
}

export function displayWidth(text: string): number {
  let width = 0
  // Iterating the string yields code points, not UTF-16 units, so an astral character
  // counts once rather than twice for being a surrogate pair.
  for (const char of text) {
    const codePoint = char.codePointAt(0)!
    if (isCombiningJamo(codePoint)) continue
    width += isFullWidth(codePoint) ? 2 : 1
  }
  return width
}

/** Plotly's default. Which of these a reader has differs, and so does the width of the text. */
const FONT_FAMILY = '"Open Sans", verdana, arial, sans-serif'

let context: CanvasRenderingContext2D | null | undefined

/** Width of `text` in pixels, as this browser draws it. Without a browser, a rough estimate. */
export function textWidth(text: string, fontSize: number): number {
  if (context === undefined) {
    context =
      typeof CanvasRenderingContext2D === 'undefined'
        ? null
        : document.createElement('canvas').getContext('2d')
  }
  if (!context) return displayWidth(text) * fontSize * 0.5
  context.font = `${fontSize}px ${FONT_FAMILY}`
  return context.measureText(text).width
}

/**
 * Height of a horizontal legend in a plot `width` pixels wide: entries on one line, or else in
 * columns as wide as the widest entry. That is how Plotly arranges them.
 */
export function legendHeight(traces: Data[], width: number): number {
  const entries = (traces as Array<{ name?: string; showlegend?: boolean }>)
    .filter(trace => trace.name && trace.showlegend !== false)
    .map(trace => textWidth(trace.name!, 12) + 45) // the colour swatch and the gaps
  const total = entries.reduce((sum, entry) => sum + entry, 0)
  const columns = Math.max(1, Math.floor(width / Math.max(...entries)))
  const lines = total <= width ? 1 : Math.ceil(entries.length / columns)
  // Plotly puts 10px between lines of separate legend groups.
  const gap = traces.some(trace => (trace as { legendgroup?: string }).legendgroup) ? 10 : 0
  return 10 + 19 * lines + gap * (lines - 1)
}
