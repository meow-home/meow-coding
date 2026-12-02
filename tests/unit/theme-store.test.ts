import { afterEach, describe, expect, it, vi } from 'vitest'
import { THEME_STORAGE_KEY, getTheme, setTheme, subscribeTheme } from '../../src/renderer/src/theme'

function stubDom(initial: Record<string, string> = {}) {
  const store = { ...initial }
  const storageListeners = new Set<(event: StorageEvent) => void>()
  const setAttribute = vi.fn()
  const setTitleBarTheme = vi.fn()
  vi.stubGlobal('document', {
    documentElement: { setAttribute, style: { setProperty: vi.fn() } }
  })
  vi.stubGlobal('window', {
    api: { setTitleBarTheme },
    addEventListener: (type: string, listener: (event: StorageEvent) => void) => {
      if (type === 'storage') storageListeners.add(listener)
    },
    removeEventListener: (type: string, listener: (event: StorageEvent) => void) => {
      if (type === 'storage') storageListeners.delete(listener)
    }
  })
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => { store[key] = value }
  })
  return {
    store,
    setAttribute,
    setTitleBarTheme,
    fireStorage: (key: string) => storageListeners.forEach(listener => listener({ key } as StorageEvent)),
    storageListenerCount: () => storageListeners.size
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('theme store', () => {
  it('persists, applies and notifies subscribers on a change', () => {
    const { store, setAttribute, setTitleBarTheme } = stubDom()
    const listener = vi.fn()
    const unsubscribe = subscribeTheme(listener)

    setTheme('light')
    expect(store[THEME_STORAGE_KEY]).toBe('light')
    expect(setAttribute).toHaveBeenCalledWith('data-theme', 'light')
    // No stored layout key: the shell is the default, so the caption strip is 42 px.
    expect(setTitleBarTheme).toHaveBeenCalledWith('light', 42)
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it('is a no-op when the theme already has that value', () => {
    stubDom({ [THEME_STORAGE_KEY]: 'dark' })
    const listener = vi.fn()
    const unsubscribe = subscribeTheme(listener)

    setTheme('dark')
    expect(listener).not.toHaveBeenCalled()
    unsubscribe()
  })

  it('stops notifying after unsubscribe', () => {
    const { storageListenerCount } = stubDom()
    const listener = vi.fn()
    const unsubscribe = subscribeTheme(listener)
    expect(storageListenerCount()).toBe(1)

    unsubscribe()
    expect(storageListenerCount()).toBe(0)
    setTheme('light')
    expect(listener).not.toHaveBeenCalled()
  })

  it('follows another window through the storage event', () => {
    const { fireStorage } = stubDom()
    const listener = vi.fn()
    const unsubscribe = subscribeTheme(listener)

    fireStorage('meow.accent')
    expect(listener).not.toHaveBeenCalled()
    fireStorage(THEME_STORAGE_KEY)
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it('reads the stored theme with dark as the default', () => {
    stubDom()
    expect(getTheme()).toBe('dark')
    vi.unstubAllGlobals()

    stubDom({ [THEME_STORAGE_KEY]: 'light' })
    expect(getTheme()).toBe('light')
  })
})
