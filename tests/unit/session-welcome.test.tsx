// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SessionWelcome from '../../src/renderer/src/components/chat/SessionWelcome'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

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
})

describe('SessionWelcome', () => {
  it('offers three starters and hands their text over, ready to be continued', () => {
    const onPick = vi.fn()
    act(() => root.render(createElement(SessionWelcome, { onPick })))
    const tiles = [...container.querySelectorAll('button')]
    expect(tiles).toHaveLength(3)
    for (const tile of tiles) act(() => tile.click())
    const texts = onPick.mock.calls.map(([text]) => text as string)
    expect(new Set(texts).size).toBe(3)
    for (const text of texts) expect(text).toMatch(/\S $/)
  })
})
