import { describe, expect, it } from 'vitest'
import { THEME_OPTIONS, isTheme, themeOption } from '../../src/renderer/src/theme'

// `THEME_OPTIONS` is the only list the settings cards, the sidebar menu and the
// stored value go through. A theme added to `AppTheme` + `styles.css` without an
// entry here is unreachable in the UI, and an entry without a matching
// `[data-theme]` block renders as the default palette — both are silent bugs, so
// the list is pinned here.
const IDS = [
  'bento-light',
  'bento-dark',
  'dark',
  'light',
  'macos',
  'macos-dark'
]

describe('theme options', () => {
  it('lists every theme exactly once, in picker order', () => {
    expect(THEME_OPTIONS.map(option => option.id)).toEqual(IDS)
  })

  it('is the list the storage guard accepts', () => {
    for (const option of THEME_OPTIONS) expect(isTheme(option.id)).toBe(true)
    for (const removed of ['terminal', 'paper', 'glass', 'sticker', 'cobalt', 'kuromi-pastel', 'kuromi-midnight']) {
      expect(isTheme(removed), removed).toBe(false)
    }
    expect(isTheme(null)).toBe(false)
  })

  it('gives every option what the picker paints', () => {
    for (const option of THEME_OPTIONS) {
      expect(option.label.length, option.id).toBeGreaterThan(0)
      expect(option.description.length, option.id).toBeGreaterThan(0)
      expect(['dark', 'light'], option.id).toContain(option.kind)
      expect(option.swatches, option.id).toHaveLength(3)
      for (const swatch of option.swatches) expect(swatch, option.id).toMatch(/^#[0-9a-f]{6}$/i)
    }
  })

  it('falls back to the default palette for an unknown id', () => {
    expect(themeOption('nope' as never).id).toBe('dark')
  })
})
