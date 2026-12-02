import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  LAYOUT_STORAGE_KEY,
  LAYOUT_TITLE_BAR_HEIGHT,
  LAYOUTS,
  getLayout,
  parseLayout,
  setLayout,
  subscribeLayout
} from '../../src/renderer/src/layout'

function stubStorage(initial: Record<string, string> = {}) {
  const store = { ...initial }
  const listeners = new Set<(event: StorageEvent) => void>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => { store[key] = value }
  })
  vi.stubGlobal('window', {
    addEventListener: (type: string, listener: (event: StorageEvent) => void) => {
      if (type === 'storage') listeners.add(listener)
    },
    removeEventListener: (type: string, listener: (event: StorageEvent) => void) => {
      if (type === 'storage') listeners.delete(listener)
    }
  })
  return {
    store,
    fireStorage: (key: string) => listeners.forEach(listener => listener({ key } as StorageEvent)),
    listenerCount: () => listeners.size
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('parseLayout', () => {
  it('accepts the two known layouts', () => {
    expect(parseLayout('classic')).toBe('classic')
    expect(parseLayout('shell')).toBe('shell')
  })

  it('defaults to shell for missing or unknown values', () => {
    expect(parseLayout(null)).toBe('shell')
    expect(parseLayout(undefined)).toBe('shell')
    expect(parseLayout('')).toBe('shell')
    expect(parseLayout('fancy')).toBe('shell')
  })

  it('keeps an explicit classic choice', () => {
    expect(parseLayout('classic')).toBe('classic')
  })

  it('offers exactly the two layouts with Classic first', () => {
    expect(LAYOUTS.map(layout => layout.id)).toEqual(['classic', 'shell'])
  })
})

describe('getLayout / setLayout', () => {
  it('reads the stored layout and defaults to shell', () => {
    stubStorage()
    expect(getLayout()).toBe('shell')
    vi.unstubAllGlobals()

    stubStorage({ [LAYOUT_STORAGE_KEY]: 'classic' })
    expect(getLayout()).toBe('classic')
  })

  it('persists the layout and notifies subscribers', () => {
    const { store } = stubStorage()
    const listener = vi.fn()
    const unsubscribe = subscribeLayout(listener)

    setLayout('classic')
    expect(store[LAYOUT_STORAGE_KEY]).toBe('classic')
    expect(listener).toHaveBeenCalledTimes(1)

    unsubscribe()
    setLayout('shell')
    expect(store[LAYOUT_STORAGE_KEY]).toBe('shell')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('does not notify when the layout is already active', () => {
    stubStorage({ [LAYOUT_STORAGE_KEY]: 'shell' })
    const listener = vi.fn()
    subscribeLayout(listener)
    setLayout('shell')
    expect(listener).not.toHaveBeenCalled()
  })

  it('re-notifies when another window changes the layout', () => {
    const { fireStorage, listenerCount } = stubStorage()
    const listener = vi.fn()
    const unsubscribe = subscribeLayout(listener)
    expect(listenerCount()).toBe(1)

    fireStorage('meow.theme')
    expect(listener).not.toHaveBeenCalled()
    fireStorage(LAYOUT_STORAGE_KEY)
    expect(listener).toHaveBeenCalledTimes(1)

    unsubscribe()
    expect(listenerCount()).toBe(0)
  })
})

describe('title bar heights', () => {
  it('matches the classic title bar and the shell top bar', () => {
    expect(LAYOUT_TITLE_BAR_HEIGHT).toEqual({ classic: 32, shell: 42 })
  })
})
