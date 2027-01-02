/**
 * Tells the user where their files are kept, with the button that clears everything.
 */

import { Trans, useTranslation } from 'react-i18next'
import type { TranslationKey } from '../i18n'

interface SavedFilesBarProps {
  savedCount: number
  /** This browser refuses to store anything. */
  isUnavailable: boolean
  error: TranslationKey | null
  onClear: () => void
}

export function SavedFilesBar({ savedCount, isUnavailable, error, onClear }: SavedFilesBarProps) {
  const { t } = useTranslation()

  return (
    <section className="saved-files-bar">
      <div>
        <p>
          {isUnavailable ? (
            t('storage.note.unavailable')
          ) : savedCount > 0 ? (
            <Trans
              i18nKey="storage.note.saved"
              values={{ value: savedCount }}
              components={{ b: <strong /> }}
            />
          ) : (
            t('storage.note.empty')
          )}
        </p>
        {error && (
          <p className="saved-files-error" role="alert">
            {t(error)}
          </p>
        )}
      </div>
      <button className="clear-data-button" onClick={onClear}>
        {t('storage.clear')}
      </button>
    </section>
  )
}
