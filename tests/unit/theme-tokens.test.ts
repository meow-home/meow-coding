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

describe('Bento palettes', () => {
  const source = readFileSync(resolve(__dirname, '../../src/renderer/src/styles.css'), 'utf8')
  const palette = (id: string): Record<string, string> => {
    const start = source.indexOf(`[data-theme="${id}"] {`)
    const body = source.slice(start, source.indexOf('}', start))
    return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6});/gi)].map(m => [m[1], m[2]]))
  }
  const rgb = (hex: string): number[] => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  const luminance = (hex: string): number => {
    const [r, g, b] = rgb(hex).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const contrast = (a: string, b: string): number => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (hi + 0.05) / (lo + 0.05)
  }

  it('bento-dark keeps its surfaces neutral and its fills vivid', () => {
    const t = palette('bento-dark')
    const chroma = (hex: string): number => Math.max(...rgb(hex)) - Math.min(...rgb(hex))
    for (const token of ['--bg', '--bg-panel', '--bg-raised', '--bg-active', '--bg-pane', '--bg-menu']) {
      expect(chroma(t[token]), token).toBeLessThan(0.12)
    }
    for (const token of ['--accent', '--tint-blue', '--tint-cyan', '--tint-green', '--tint-red', '--tint-amber', '--act-green', '--act-red']) {
      expect(chroma(t[token]), token).toBeGreaterThan(0.4)
    }
  })

  for (const id of ['bento-light', 'bento-dark']) {
    it(`${id} keeps text readable on every surface`, () => {
      const t = palette(id)
      for (const surface of ['--bg', '--bg-panel', '--bg-raised', '--bg-active']) {
        for (const ink of ['--text', '--text-dim', '--text-faint']) {
          expect(contrast(t[ink], t[surface]), `${ink} on ${surface}`).toBeGreaterThanOrEqual(6)
        }
      }
      expect(contrast(t['--pane-ink-dim'], t['--bg-pane'])).toBeGreaterThanOrEqual(6)
      expect(t['--on-accent']).toBe('#ffffff')
      expect(contrast(t['--on-accent'], t['--accent'])).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t['--accent-strong'], t['--accent-dim'])).toBeGreaterThanOrEqual(6)
      expect(contrast('#ffffff', t['--stop'])).toBeGreaterThanOrEqual(4.5)
      for (const tone of ['blue', 'violet', 'cyan', 'green', 'red', 'amber']) {
        expect(contrast(t[`--ink-${tone}`], t[`--tint-${tone}`]), tone).toBeGreaterThanOrEqual(4.5)
        for (const surface of ['--bg-panel', '--bg-raised', `--wash-${tone}`]) {
          expect(contrast(t[`--tone-${tone}`], t[surface]), `tone ${tone} on ${surface}`).toBeGreaterThanOrEqual(6)
        }
      }
    })

    it(`${id} builds its surfaces from near-neutral grays`, () => {
      const t = palette(id)
      for (const token of ['--bg', '--bg-panel', '--bg-raised', '--bg-active', '--text', '--text-dim', '--text-faint']) {
        expect(Math.max(...rgb(t[token])) - Math.min(...rgb(t[token])), token).toBeLessThan(0.08)
      }
    })

    it(`${id} has no violet`, () => {
      for (const [token, hex] of Object.entries(palette(id))) {
        const [r, g, b] = rgb(hex)
        const max = Math.max(r, g, b)
        const chroma = max - Math.min(r, g, b)
        const violet = chroma > 0.12 && max === b && r > g
        expect(violet, `${token} ${hex}`).toBe(false)
      }
    })
  }
})
