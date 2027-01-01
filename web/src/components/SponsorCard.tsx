import { useTranslation } from 'react-i18next'

const SPONSORS_URL = 'https://github.com/sponsors/McDic'

/**
 * A card at the bottom of the app that links to GitHub Sponsors.
 *
 * Our own markup rather than GitHub's embeddable card: that one is an iframe whose background
 * follows the visitor's system theme (white on a light-mode machine, on top of this dark app),
 * whose height has to be hard-coded, and which is English only. Being a plain link, this also
 * loads nothing from GitHub until someone clicks it.
 */
export function SponsorCard() {
  const { t } = useTranslation()

  return (
    <a className="sponsor-card" href={SPONSORS_URL} target="_blank" rel="noopener noreferrer">
      {/* U+FE0E asks for the text glyph, so no platform swaps in a colour emoji that ignores
          the CSS colour. */}
      <span className="sponsor-heart" aria-hidden="true">
        &#9829;&#xFE0E;
      </span>
      <span className="sponsor-text">
        <strong>{t('sponsor.title')}</strong>
        <span>{t('sponsor.body')}</span>
      </span>
      <span className="sponsor-cta">{t('sponsor.cta')}</span>
    </a>
  )
}
