import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron'

const TITLE_BAR_HEIGHT = 32
// The OS draws the caption buttons (min/max/close) inside this strip on
// Windows, so its color must equal what the renderer paints next to them:
// `.title-bar-right`'s `background: var(--bg)` (NOT --bg-panel — a leftover
// from when the title bar used the panel surface, which made the button
// cluster visible as a differently-colored block). `window-chrome.test.ts`
// reads styles.css and fails if these two drift apart. WindowChrome only reads
// these when a window is created; they are re-applied live via applyTitleBarTheme.
export type TitleBarTheme = 'dark' | 'light'
const TITLE_BAR_COLORS: Record<TitleBarTheme, { color: string; symbolColor: string }> = {
  // Must equal `--bg-chat`: the bar paints the chat surface; symbols use `--text-dim`.
  dark: { color: '#16171C', symbolColor: '#A3A6B1' },
  light: { color: '#FFFFFF', symbolColor: '#5B606C' }
}

export function getTitleBarOverlay(theme: TitleBarTheme): { color: string; symbolColor: string } {
  return TITLE_BAR_COLORS[theme]
}

// `height` follows the active layout: 32 px for the classic title bar, 42 px for
// the shell top bar (the renderer passes LAYOUT_TITLE_BAR_HEIGHT).
export function applyTitleBarTheme(win: BrowserWindow | null, theme: TitleBarTheme, height: number = TITLE_BAR_HEIGHT): void {
  if (!win || process.platform !== 'win32') return
  const overlay = getTitleBarOverlay(theme)
  win.setTitleBarOverlay({ ...overlay, height })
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
