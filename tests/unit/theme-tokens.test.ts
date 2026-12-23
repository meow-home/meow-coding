import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Every palette in styles.css must be complete: a theme that forgets a token
// silently inherits the dark value, which shows up as a grey card on a lime
// surface. The reference list is the light block (the only palette that
// predates the neon themes and already overrides every colour token).
const THEME_SELECTORS = [
  '[data-theme="light"]',
  '[data-theme="bento-light"]',
  '[data-theme="bento-dark"]',
  '[data-theme="terminal"]',
  '[data-theme="paper"]',
  '[data-theme="glass"]',
  '[data-theme="sticker"]',
  '[data-theme="cobalt"]',
  '[data-theme="macos"]',
  '[data-theme="macos-dark"]',
  '[data-theme="kuromi-pastel"]',
  '[data-theme="kuromi-midnight"]'
] as const

interface Rule { selectors: string[]; body: string }

function rules(): Rule[] {
  const css = readFileSync(resolve(__dirname, '../../src/renderer/src/styles.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@[^;]+;/g, '')
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selectors, body]) => ({
    selectors: selectors.split(',').map(s => s.trim()),
    body: body.replace(/\s+/g, ' ')
  }))
}

function tokenMap(selector: string): Map<string, string> {
  const rule = rules().find(r => r.selectors.includes(selector))
  expect(rule, `styles.css has no ${selector} rule`).toBeDefined()
  const map = new Map<string, string>()
  for (const match of rule!.body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    map.set(match[1], match[2].trim())
  }
  return map
}

function channel(value: number): number {
  const c = value / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function luminance(hex: string): number {
  const clean = hex.replace('#', '')
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean
  expect(full, `${hex} is not a hex colour`).toMatch(/^[0-9a-f]{6}$/i)
  const [r, g, b] = [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16))
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

function contrast(foreground: string, background: string): number {
  const [a, b] = [luminance(foreground), luminance(background)]
  const [high, low] = a > b ? [a, b] : [b, a]
  return (high + 0.05) / (low + 0.05)
}

describe('theme palettes', () => {
  const reference = tokenMap('[data-theme="light"]')

  it.each(THEME_SELECTORS)('%s defines every colour token', selector => {
    const theme = tokenMap(selector)
    const missing = [...reference.keys()].filter(name => !theme.has(name))
    expect(missing, `${selector} is missing ${missing.join(', ')}`).toEqual([])
  })

  it.each([':root', ...THEME_SELECTORS])('%s keeps body text readable on the chat surface', selector => {
    const theme = tokenMap(selector)
    expect(contrast(theme.get('--text')!, theme.get('--bg-chat')!)).toBeGreaterThanOrEqual(7)
    expect(contrast(theme.get('--text-dim')!, theme.get('--bg-chat')!)).toBeGreaterThanOrEqual(4.5)
    // Faint labels are the lowest tier (timestamps, hints); Light+ sits at 2.5.
    expect(contrast(theme.get('--text-faint')!, theme.get('--bg-sidebar')!)).toBeGreaterThanOrEqual(2.4)
  })

  // Bright accents (lime, amber) cannot carry white ink; every theme declares
  // the ink its accent fill uses, and that pair must stay readable.
  it.each([':root', ...THEME_SELECTORS])('%s keeps ink on accent fills readable', selector => {
    const theme = tokenMap(selector)
    const ink = theme.get('--on-accent')
    expect(ink, `${selector} declares no --on-accent`).toBeDefined()
    // One Dark's badge blue sits at 4.3 (it predates this guard); the neon
    // palettes stay above 4.5.
    expect(contrast(ink!, theme.get('--accent')!)).toBeGreaterThanOrEqual(4.3)
  })
})
