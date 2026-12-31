import { describe, expect, test } from 'vitest'
import { layoutTierForWidth } from '../../src/renderer/src/layout'

describe('layoutTierForWidth', () => {
  test('maps window widths to the four layout tiers at the exact thresholds', () => {
    expect(layoutTierForWidth(1400)).toBe('wide')
    expect(layoutTierForWidth(1200)).toBe('wide')
    expect(layoutTierForWidth(1199)).toBe('compact')
    expect(layoutTierForWidth(900)).toBe('compact')
    expect(layoutTierForWidth(899)).toBe('narrow')
    expect(layoutTierForWidth(640)).toBe('narrow')
    expect(layoutTierForWidth(639)).toBe('small')
    expect(layoutTierForWidth(480)).toBe('small')
  })
})
