// @vitest-environment jsdom
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setLanguage, useT } from '../../src/renderer/src/i18n'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function Label() {
  const t = useT()
  return createElement('span', null, t('Settings'))
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  setLanguage('en')
})

describe('useT', () => {
  it('re-renders the tree when the language changes', () => {
    act(() => root.render(createElement(Label)))
    expect(container.textContent).toBe('Settings')

    act(() => setLanguage('vi'))
    expect(container.textContent).toBe('Cài đặt')

    act(() => setLanguage('en'))
    expect(container.textContent).toBe('Settings')
  })

  it('keeps <html lang> in step with the selected language', () => {
    act(() => setLanguage('vi'))
    expect(document.documentElement.lang).toBe('vi')
    act(() => setLanguage('en'))
    expect(document.documentElement.lang).toBe('en')
  })
})
