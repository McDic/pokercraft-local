// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import i18n from '../i18n'
import { SponsorCard } from './SponsorCard'

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  act(() => root.unmount())
  container.remove()
  await i18n.changeLanguage('en')
})

describe('SponsorCard', () => {
  it('links to the GitHub Sponsors profile in a new tab', () => {
    act(() => root.render(<SponsorCard />))

    const link = container.querySelector('a')!
    expect(link.getAttribute('href')).toBe('https://github.com/sponsors/McDic')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    expect(link.textContent).toContain('Enjoying Pokercraft Local?')
    // The button label on its own: the body text also contains "Sponsors".
    expect(container.querySelector('.sponsor-cta')?.textContent).toBe('Sponsor')
  })

  it('follows the language switch', async () => {
    act(() => root.render(<SponsorCard />))
    expect(container.textContent).toContain('Enjoying')

    await act(async () => {
      await i18n.changeLanguage('ko')
    })

    expect(container.querySelector('.sponsor-cta')?.textContent).toBe('후원하기')
    expect(container.textContent).not.toContain('Enjoying')
  })
})
