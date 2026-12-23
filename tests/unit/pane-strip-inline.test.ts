import { describe, expect, it } from 'vitest'
import { hasInlinePaneStrip, THEME_OPTIONS } from '../../src/renderer/src/theme'

describe('hasInlinePaneStrip', () => {
  it('keeps the tab strip inside the pane for the Bento skins only', () => {
    const inline = THEME_OPTIONS.map(option => option.id).filter(hasInlinePaneStrip)
    expect(inline).toEqual(['bento-light', 'bento-dark'])
    expect(hasInlinePaneStrip(null)).toBe(false)
  })
})
