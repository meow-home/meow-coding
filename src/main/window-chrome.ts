import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron'
import type { AppTheme } from '../shared/types'

const TITLE_BAR_HEIGHT = 32
// The OS draws the caption buttons (min/max/close) inside this strip on
// Windows, so its color must equal what the renderer paints next to them:
// `.title-bar-right`'s `background: var(--bg)` (NOT --bg-panel — a leftover
// from when the title bar used the panel surface, which made the button
// cluster visible as a differently-colored block). `window-chrome.test.ts`
// reads styles.css and fails if these two drift apart. WindowChrome only reads
// these when a window is created; they are re-applied live via applyTitleBarTheme.
export type TitleBarTheme = AppTheme
const TITLE_BAR_COLORS: Record<TitleBarTheme, { color: string; symbolColor: string }> = {
  // Must equal `--bg-chat`: the bar paints the chat surface.
  dark: { color: '#23272e', symbolColor: '#abb2bf' },
  light: { color: '#ffffff', symbolColor: '#1e1e1e' },
  terminal: { color: '#0a0e0c', symbolColor: '#eafff1' },
  paper: { color: '#fbf7ee', symbolColor: '#12100c' },
  glass: { color: '#0d0b18', symbolColor: '#efeaff' },
  sticker: { color: '#fffaf0', symbolColor: '#0d0b09' },
  cobalt: { color: '#0d1726', symbolColor: '#eef5ff' },
  macos: { color: '#ffffff', symbolColor: '#1d1d1f' },
  'macos-dark': { color: '#1e1e20', symbolColor: '#f5f5f7' },
  'kuromi-pastel': { color: '#faf7fc', symbolColor: '#3a3042' },
  'kuromi-midnight': { color: '#1b1520', symbolColor: '#e6dfec' },
  // Transparent on purpose: the bento bar is the window canvas while the pane is closed and the
  // pane's own colour while it is open, so the strip must show whatever the page paints below it.
  'bento-light': { color: '#00000000', symbolColor: '#12162b' },
  'bento-dark': { color: '#00000000', symbolColor: '#edf0fc' }
}

export function getTitleBarOverlay(theme: TitleBarTheme): { color: string; symbolColor: string } {
  return TITLE_BAR_COLORS[theme]
}

// The renderer's title bar height follows the root font size, so the OS strip is sized from what it
// actually renders; a theme change must keep that height, not fall back to the default. The value
// already carries the renderer's clearance above the hairline (TitleBar subtracts the border and
// one more pixel) — rounding it up here would paint the strip over that line.
const overlayHeights = new WeakMap<BrowserWindow, number>()

export function applyTitleBarTheme(win: BrowserWindow | null, theme: TitleBarTheme): void {
  if (!win || process.platform !== 'win32') return
  const overlay = getTitleBarOverlay(theme)
  win.setTitleBarOverlay({ ...overlay, height: overlayHeights.get(win) ?? TITLE_BAR_HEIGHT })
}

export function applyTitleBarHeight(win: BrowserWindow | null, height: number): void {
  if (!win || process.platform !== 'win32' || !Number.isFinite(height)) return
  const next = Math.round(Math.min(96, Math.max(24, height)))
  if (overlayHeights.get(win) === next) return
  overlayHeights.set(win, next)
  win.setTitleBarOverlay({ height: next })
}

export function getWindowChromeOptions(platform: NodeJS.Platform): BrowserWindowConstructorOptions {
  if (platform === 'win32') {
    const overlay = getTitleBarOverlay('dark')
    return {
      titleBarStyle: 'hidden',
      titleBarOverlay: { ...overlay, height: TITLE_BAR_HEIGHT }
    }
  }
  if (platform === 'darwin') {
    return {
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 12, y: 10 }
    }
  }
  if (platform === 'linux') {
    return { frame: false }
  }
  return { frame: true }
}
