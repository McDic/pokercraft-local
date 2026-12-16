import { useEffect, useRef } from 'react'

declare global {
  interface Window {
    adsbygoogle?: unknown[]
  }
}

/** Must match the `client=` of the AdSense loader script in index.html. */
const ADSENSE_CLIENT = 'ca-pub-3695228961449149'

interface AdSlotProps {
  /** The `data-ad-slot` ID of a Display ad unit from AdSense. With `null`, nothing renders. */
  slot: string | null
  /**
   * Draw a grey box the size of the slot instead of requesting an ad. On by default in the dev
   * server: AdSense serves nothing to localhost, so this is the only way to judge the layout there.
   */
  placeholder?: boolean
}

/**
 * One manually placed AdSense display unit. The loader script in index.html fills every
 * `<ins class="adsbygoogle">` that is announced to it with a `push({})`, one push per element.
 */
export function AdSlot({ slot, placeholder = import.meta.env.DEV }: AdSlotProps) {
  // StrictMode runs effects twice on the same <ins> in development. A second push finds no
  // unfilled <ins> left and throws "All 'ins' elements ... already have ads in them". The ref
  // survives StrictMode's re-run but not a real remount, which gets a fresh <ins> and must push.
  const pushed = useRef(false)

  useEffect(() => {
    if (placeholder || slot === null || pushed.current) return
    pushed.current = true
    try {
      ;(window.adsbygoogle = window.adsbygoogle || []).push({})
    } catch (err) {
      // An ad that fails to load must never take the app down with it.
      console.warn('AdSense push failed', err)
    }
  }, [placeholder, slot])

  if (placeholder) {
    return (
      <div className="ad-slot ad-slot-placeholder" aria-hidden="true">
        Ad slot (dev placeholder)
      </div>
    )
  }
  if (slot === null) return null

  return (
    <div className="ad-slot">
      <ins
        className="adsbygoogle"
        style={{ display: 'block' }}
        data-ad-client={ADSENSE_CLIENT}
        data-ad-slot={slot}
        data-ad-format="horizontal"
        data-full-width-responsive="true"
      />
    </div>
  )
}
