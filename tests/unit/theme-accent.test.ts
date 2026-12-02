import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ACCENTS, ACCENT_STORAGE_KEY, DEFAULT_ACCENT, accentColor, applyAccent, getAccent, parseAccent, setAccent
} from '../../src/renderer/src/theme'

function stubDom(stored: Record<string, string> = {}) {
  const setProperty = vi.fn()
  const store = { ...stored }
  vi.stubGlobal('document', { documentElement: { style: { setProperty } } })
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = v }
  })
  return { setProperty, store }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('accent helpers', () => {
  it('offers five accents with Indigo as the default', () => {
    expect(ACCENTS.map(a => a.id)).toEqual(['indigo', 'ember', 'teal', 'azure', 'rose'])
    expect(DEFAULT_ACCENT).toBe('indigo')
    expect(accentColor('indigo')).toBe('#6366F1')
  })

  it('parses stored values and falls back to the default on unknown input', () => {
    expect(parseAccent('teal')).toBe('teal')
    expect(parseAccent(null)).toBe(DEFAULT_ACCENT)
    expect(parseAccent('')).toBe(DEFAULT_ACCENT)
    expect(parseAccent('purple')).toBe(DEFAULT_ACCENT)
  })

  it('reads the stored accent', () => {
    stubDom({ [ACCENT_STORAGE_KEY]: 'rose' })
    expect(getAccent()).toBe('rose')
  })

  it('applies the stored accent as the --ac variable on the root element', () => {
    const { setProperty } = stubDom({ [ACCENT_STORAGE_KEY]: 'ember' })
    applyAccent()
    expect(setProperty).toHaveBeenCalledWith('--ac', '#F97316')
  })

  it('persists and applies a new accent', () => {
    const { setProperty, store } = stubDom()
    setAccent('azure')
    expect(store[ACCENT_STORAGE_KEY]).toBe('azure')
    expect(setProperty).toHaveBeenCalledWith('--ac', '#0EA5E9')
  })
})
