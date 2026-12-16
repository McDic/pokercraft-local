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
