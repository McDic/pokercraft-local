// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { StrictMode, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { AdSlot } from './AdSlot'

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  delete window.adsbygoogle
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

describe('AdSlot', () => {
  it('requests exactly one ad for its <ins>, even under StrictMode', () => {
    act(() => {
      root.render(
        <StrictMode>
          <AdSlot slot="1234567890" placeholder={false} />
        </StrictMode>
      )
    })

    const ins = container.querySelector('ins.adsbygoogle')!
    expect(ins.getAttribute('data-ad-client')).toBe('ca-pub-3695228961449149')
    expect(ins.getAttribute('data-ad-slot')).toBe('1234567890')
    // StrictMode ran the effect twice; a second push would make AdSense throw.
    expect(window.adsbygoogle).toHaveLength(1)
  })

  it('requests again after a real remount, which brings a fresh <ins>', () => {
    act(() => root.render(<AdSlot slot="1234567890" placeholder={false} />))
    act(() => root.render(<></>))
    act(() => root.render(<AdSlot slot="1234567890" placeholder={false} />))

    expect(window.adsbygoogle).toHaveLength(2)
  })

  it('requests again when the slot comes back after null, without a remount', () => {
    act(() => root.render(<AdSlot slot="1234567890" placeholder={false} />))
    const first = container.querySelector('ins')
    act(() => root.render(<AdSlot slot={null} placeholder={false} />))
    act(() => root.render(<AdSlot slot="1234567890" placeholder={false} />))

    expect(container.querySelector('ins')).not.toBe(first)
    expect(window.adsbygoogle).toHaveLength(2)
  })

  it('swaps in a fresh <ins> and requests again when the slot ID changes', () => {
    act(() => root.render(<AdSlot slot="1111111111" placeholder={false} />))
    const first = container.querySelector('ins')
    act(() => root.render(<AdSlot slot="2222222222" placeholder={false} />))

    const second = container.querySelector('ins')!
    // AdSense reads data-ad-slot when the <ins> is pushed. Reusing the element would only change
    // the attribute, with no new push, and keep the old unit's ad on screen.
    expect(second).not.toBe(first)
    expect(second.getAttribute('data-ad-slot')).toBe('2222222222')
    expect(window.adsbygoogle).toHaveLength(2)
  })

  it('does not request again when the parent merely re-renders', () => {
    act(() => root.render(<AdSlot slot="1234567890" placeholder={false} />))
    act(() => root.render(<AdSlot slot="1234567890" placeholder={false} />))

    expect(window.adsbygoogle).toHaveLength(1)
  })

  it('renders nothing and requests nothing until a slot ID exists', () => {
    act(() => root.render(<AdSlot slot={null} placeholder={false} />))

    expect(container.innerHTML).toBe('')
    expect(window.adsbygoogle).toBeUndefined()
  })

  it('shows the placeholder instead of requesting an ad', () => {
    act(() => root.render(<AdSlot slot="1234567890" placeholder />))

    expect(container.querySelector('.ad-slot-placeholder')).not.toBeNull()
    expect(container.querySelector('ins')).toBeNull()
    expect(window.adsbygoogle).toBeUndefined()
  })
})
