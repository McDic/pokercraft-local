import { useEffect, useRef } from 'react'

declare global {
  interface Window {
    adsbygoogle?: unknown[]
  }
}

/** Must match the `client=` of the AdSense loader script in index.html. */
const ADSENSE_CLIENT = 'ca-pub-3695228961449149'

interface AdSlotProps {
  /** The `data-ad-slot` ID of a Display ad unit from AdSense. With `null` and no placeholder, nothing renders. */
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
  const insRef = useRef<HTMLModElement>(null)
  // AdSense wants exactly one push per <ins>, so the guard remembers the element, not a flag.
  // StrictMode re-runs effects on the same <ins> in development, and a second push for it throws
  // "All 'ins' elements ... already have ads in them". Any new <ins> must be pushed: a remount, a
  // slot change (the <ins> is keyed on it), or the slot coming back after null or the placeholder.
  const pushedFor = useRef<Element | null>(null)

  // No dependency list: the check is cheap, and running after every render means no way of
  // swapping the <ins> can slip past it.
  useEffect(() => {
    const ins = insRef.current
    if (ins === null || pushedFor.current === ins) return
    pushedFor.current = ins
    try {
      ;(window.adsbygoogle = window.adsbygoogle || []).push({})
    } catch (err) {
      // An ad that fails to load must never take the app down with it.
      console.warn('AdSense push failed', err)
    }
  })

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
        key={slot}
        ref={insRef}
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
