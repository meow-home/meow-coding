import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { applyTitleBarHeight, applyTitleBarTheme, getWindowChromeOptions } from '../../src/main/window-chrome'

// The Windows caption buttons are drawn by the OS (titleBarOverlay), not by the
// renderer: `.title-bar-controls` / `.title-bar-btn` only exist on Linux
// (`showCustomControls = platform === 'linux'`). So their color lives ONLY in
// TITLE_BAR_COLORS, and it must equal the background the title bar actually
// paints next to them — otherwise the min/max/close cluster shows up as a
// differently-colored block (recoloring the CSS can never fix that).
//
// The invariant is read from styles.css instead of duplicated here: whatever
// `background: var(--x)` the `.title-bar-right` rule uses, the overlay must
// resolve to that same token in both themes.
function stylesheetRules(): { selectors: string[]; body: string }[] {
  const css = readFileSync(resolve(__dirname, '../../src/renderer/src/styles.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@[^;]+;/g, '')
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selectors, body]) => ({
    selectors: selectors.split(',').map(s => s.trim()),
    body
  }))
}

function titleBarSurfaceToken(): string {
  const rule = stylesheetRules().find(
    r => r.selectors.includes('.title-bar-right') && /background:\s*var\(/.test(r.body)
  )
  expect(rule, 'styles.css has no `.title-bar-right` rule with a background var()').toBeDefined()
  const match = rule!.body.match(/background:\s*var\((--[\w-]+)\)/)
  expect(match, '.title-bar-right background is not a var() token').not.toBeNull()
  return match![1]
}

function tokenValue(selector: string, token: string): string {
  const rule = stylesheetRules().find(r => r.selectors.includes(selector) && r.body.includes(`${token}:`))
  expect(rule, `styles.css has no ${selector} rule declaring ${token}`).toBeDefined()
  return rule!.body.match(new RegExp(`${token}:\\s*([^;]+);`))![1].trim()
}

describe('getWindowChromeOptions', () => {
  it('uses a hidden title bar with a colored overlay on Windows', () => {
    const opts = getWindowChromeOptions('win32')
    expect(opts.titleBarStyle).toBe('hidden')
    expect(opts.titleBarOverlay).toEqual({ color: '#23272e', symbolColor: '#abb2bf', height: 32 })
    expect(opts.frame).toBeUndefined()
  })

  it('insets native traffic lights without recoloring them on macOS', () => {
    const opts = getWindowChromeOptions('darwin')
    expect(opts.titleBarStyle).toBe('hiddenInset')
    expect(opts.trafficLightPosition).toEqual({ x: 12, y: 10 })
    expect(opts.titleBarOverlay).toBeUndefined()
  })

  it('removes the native frame entirely on Linux for custom-drawn controls', () => {
    const opts = getWindowChromeOptions('linux')
    expect(opts.frame).toBe(false)
    expect(opts.titleBarStyle).toBeUndefined()
  })

  it('falls back to the default native frame on unrecognized platforms', () => {
    const opts = getWindowChromeOptions('aix')
    expect(opts.frame).toBe(true)
  })
})

describe('applyTitleBarTheme', () => {
  it('sets the overlay to the light palette for light mode', () => {
    const setTitleBarOverlay = vi.fn()
    vi.stubGlobal('process', { platform: 'win32' })
    applyTitleBarTheme({ setTitleBarOverlay } as never, 'light')
    expect(setTitleBarOverlay).toHaveBeenCalledWith({ color: '#ffffff', symbolColor: '#1e1e1e', height: 32 })
  })

  it('sets the overlay to the dark palette for dark mode', () => {
    const setTitleBarOverlay = vi.fn()
    vi.stubGlobal('process', { platform: 'win32' })
    applyTitleBarTheme({ setTitleBarOverlay } as never, 'dark')
    expect(setTitleBarOverlay).toHaveBeenCalledWith({ color: '#23272e', symbolColor: '#abb2bf', height: 32 })
  })

  it('does nothing on non-Windows platforms', () => {
    const setTitleBarOverlay = vi.fn()
    vi.stubGlobal('process', { platform: 'linux' })
    applyTitleBarTheme({ setTitleBarOverlay } as never, 'light')
    expect(setTitleBarOverlay).not.toHaveBeenCalled()
  })

  it('does nothing when the window is null', () => {
    vi.stubGlobal('process', { platform: 'win32' })
    expect(() => applyTitleBarTheme(null, 'light')).not.toThrow()
  })
})

describe('applyTitleBarHeight', () => {
  it('sizes the overlay to the rendered bar and keeps that height across theme changes', () => {
    const setTitleBarOverlay = vi.fn()
    const win = { setTitleBarOverlay } as never
    vi.stubGlobal('process', { platform: 'win32' })
    applyTitleBarHeight(win, 36.8)
    expect(setTitleBarOverlay).toHaveBeenLastCalledWith({ height: 37 })
    applyTitleBarTheme(win, 'light')
    expect(setTitleBarOverlay).toHaveBeenLastCalledWith({ color: '#ffffff', symbolColor: '#1e1e1e', height: 37 })
  })

  it('skips repeats, ignores non-Windows platforms and clamps odd values', () => {
    const setTitleBarOverlay = vi.fn()
    const win = { setTitleBarOverlay } as never
    vi.stubGlobal('process', { platform: 'win32' })
    applyTitleBarHeight(win, 40)
    applyTitleBarHeight(win, 40.2)
    expect(setTitleBarOverlay).toHaveBeenCalledTimes(1)
    applyTitleBarHeight(win, 5)
    expect(setTitleBarOverlay).toHaveBeenLastCalledWith({ height: 24 })
    applyTitleBarHeight(win, Number.NaN)
    expect(setTitleBarOverlay).toHaveBeenCalledTimes(2)
    const other = vi.fn()
    vi.stubGlobal('process', { platform: 'linux' })
    applyTitleBarHeight({ setTitleBarOverlay: other } as never, 40)
    expect(other).not.toHaveBeenCalled()
  })
})

describe('Windows overlay color tracks the title bar surface', () => {
  it('paints the title bar with the chat surface, not the shell surface', () => {
    expect(titleBarSurfaceToken()).toBe('--bg-chat')
  })

  it('creates the window with the dark title bar surface as the overlay color', () => {
    const surface = tokenValue(':root', titleBarSurfaceToken())
    expect(getWindowChromeOptions('win32').titleBarOverlay).toMatchObject({ color: surface })
  })

  // Every palette must recolor the OS strip to the surface its own title bar
  // paints; a theme added to styles.css without a TITLE_BAR_COLORS entry (or
  // with a stale hex) shows up here.
  const THEMES = [
    { id: 'light', selector: '[data-theme="light"]' },
    { id: 'terminal', selector: '[data-theme="terminal"]' },
    { id: 'paper', selector: '[data-theme="paper"]' },
    { id: 'glass', selector: '[data-theme="glass"]' },
    { id: 'sticker', selector: '[data-theme="sticker"]' },
    { id: 'cobalt', selector: '[data-theme="cobalt"]' },
    { id: 'macos', selector: '[data-theme="macos"]' },
    { id: 'macos-dark', selector: '[data-theme="macos-dark"]' },
    { id: 'kuromi-pastel', selector: '[data-theme="kuromi-pastel"]' },
    { id: 'kuromi-midnight', selector: '[data-theme="kuromi-midnight"]' }
  ] as const

  it.each(THEMES)('recolors the overlay to the $id title bar surface', ({ id, selector }) => {
    const surface = tokenValue(selector, titleBarSurfaceToken())
    const setTitleBarOverlay = vi.fn()
    vi.stubGlobal('process', { platform: 'win32' })
    applyTitleBarTheme({ setTitleBarOverlay } as never, id)
    expect(setTitleBarOverlay).toHaveBeenCalledWith(
      expect.objectContaining({ color: surface })
    )
  })

  // The Bento pair colours the title bar in two regions (canvas, and the open
  // pane's sheet running up behind the caption buttons), so no single overlay
  // colour can match: the strip is transparent and the renderer shows through.
  it.each(['bento-light', 'bento-dark'] as const)('keeps the overlay transparent for %s', id => {
    const setTitleBarOverlay = vi.fn()
    vi.stubGlobal('process', { platform: 'win32' })
    applyTitleBarTheme({ setTitleBarOverlay } as never, id)
    expect(setTitleBarOverlay).toHaveBeenCalledWith(expect.objectContaining({ color: '#00000000' }))
  })

  // The renderer reserves 11.5rem for the caption strip, but the OS paints its
  // strip ~0.5px narrower, so a sliver of the renderer shows through right
  // beside the buttons. `.title-bar` used to be transparent there, which
  // exposed `body`'s radial gradient (#f6f6f6 next to a #ffffff strip) as a 1px
  // line. Painting the bar with the same surface as the strip keeps it invisible.
  it('paints the title bar with the same surface as the reserved caption strip', () => {
    const rule = stylesheetRules().find(r => r.selectors.includes('.title-bar') && /background:/.test(r.body))
    expect(rule, 'styles.css has no `.title-bar` background rule').toBeDefined()
    expect(rule!.body).toMatch(new RegExp(`background:\\s*var\\(${titleBarSurfaceToken()}\\)`))
  })

})
