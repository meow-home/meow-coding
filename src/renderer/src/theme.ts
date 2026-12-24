import { useSyncExternalStore } from 'react'
import type { AppTheme } from '@shared/types'

export type Theme = AppTheme

export interface ThemeOption {
  id: Theme
  label: string
  description: string
  kind: 'dark' | 'light'
  /** Preview dots painted in the picker (candidate palette, not the live one). */
  swatches: [string, string, string]
}

/** One list drives the settings cards, the sidebar menu and the stored value. */
export const THEME_OPTIONS: ThemeOption[] = [
  {
    id: 'bento-light',
    label: 'Bento Light',
    description: 'White and gray, blue accents.',
    kind: 'light',
    swatches: ['#ffffff', '#1d5ae5', '#b4cdfa']
  },
  {
    id: 'bento-dark',
    label: 'Bento Dark',
    description: 'Black canvas, blue accents.',
    kind: 'dark',
    swatches: ['#15171c', '#4d94ff', '#2b3039']
  },
  {
    id: 'dark',
    label: 'One Dark',
    description: 'One Dark Pro Darker — the original shell and editor palette.',
    kind: 'dark',
    swatches: ['#1e2227', '#61afef', '#e5c07b']
  },
  {
    id: 'light',
    label: 'Light+',
    description: 'Clean white surfaces, VSCode Light+ palette.',
    kind: 'light',
    swatches: ['#ffffff', '#0066b8', '#098658']
  },
  {
    id: 'terminal',
    label: 'Terminal 84',
    description: 'Monospace everything, square frames, square tabs, prompt composer.',
    kind: 'dark',
    swatches: ['#070a09', '#3ddc84', '#0a0e0c']
  },
  {
    id: 'paper',
    label: 'Paper Ledger',
    description: 'Editorial print: serif type, hairline rules, underlined tabs.',
    kind: 'light',
    swatches: ['#f4eee2', '#a63a2b', '#fbf7ee']
  },
  {
    id: 'glass',
    label: 'Aurora Glass',
    description: 'Floating translucent panels, blur, pill tabs, glowing composer.',
    kind: 'dark',
    swatches: ['#0b0a14', '#b388ff', '#7ce7ff']
  },
  {
    id: 'sticker',
    label: 'Sticker Press',
    description: 'Neo-brutalist: 2px ink borders, hard shadows, chunky labels.',
    kind: 'dark',
    swatches: ['#fff1cf', '#ff4d6d', '#14110f']
  },
  {
    id: 'cobalt',
    label: 'Cobalt 84',
    description: 'Blue terminal: mono, square, tonal surfaces, amber transcript highlights.',
    kind: 'dark',
    swatches: ['#0d1726', '#2b7fff', '#ff9d21']
  },
  {
    id: 'macos',
    label: 'Sequoia',
    description: 'macOS material: translucent sidebar, soft cards, system blue.',
    kind: 'light',
    swatches: ['#ffffff', '#007aff', '#e9e9ef']
  },
  {
    id: 'macos-dark',
    label: 'Sequoia Dark',
    description: 'The same macOS material over a dark wallpaper.',
    kind: 'dark',
    swatches: ['#1e1e20', '#0a84ff', '#2c2c2e']
  },
  {
    id: 'kuromi-pastel',
    label: 'Kuromi Pastel',
    description: 'Soft lilac paper, stitched card headers, dusty rose highlights.',
    kind: 'light',
    swatches: ['#faf7fc', '#7d5c90', '#a8507a']
  },
  {
    id: 'kuromi-midnight',
    label: 'Kuromi Midnight',
    description: 'Deep plum surfaces, stitched headers, a soft lilac accent.',
    kind: 'dark',
    swatches: ['#1b1520', '#b596c6', '#e8a7c4']
  }
]

const DEFAULT_THEME_OPTION = THEME_OPTIONS.find(option => option.id === 'dark')!
const THEME_IDS = new Set<string>(THEME_OPTIONS.map(option => option.id))

export const THEME_STORAGE_KEY = 'meow.theme'

export function isTheme(value: string | null | undefined): value is Theme {
  return typeof value === 'string' && THEME_IDS.has(value)
}

export function themeOption(theme: Theme): ThemeOption {
  return THEME_OPTIONS.find(option => option.id === theme) ?? DEFAULT_THEME_OPTION
}

export function getTheme(): Theme {
  const stored = localStorage.getItem(THEME_STORAGE_KEY)
  return isTheme(stored) ? stored : 'dark'
}

/** The Bento skins keep the pane whole below the title bar; the other skins run its tab strip through the bar. */
export function hasInlinePaneStrip(theme: string | null | undefined): boolean {
  return Boolean(theme?.startsWith('bento-'))
}

function subscribeThemeAttribute(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  return () => observer.disconnect()
}

export function usePaneStripInline(): boolean {
  return useSyncExternalStore(
    subscribeThemeAttribute,
    () => hasInlinePaneStrip(document.documentElement.getAttribute('data-theme'))
  )
}

export function applyTheme(theme?: Theme): void {
  const resolved = theme ?? getTheme()
  document.documentElement.setAttribute('data-theme', resolved)
  // Keep the Windows titleBarOverlay min/max/close buttons in step with the
  // app theme; without this they stay dark even in light mode.
  void window.api?.setTitleBarTheme(resolved)
}

// Re-apply the theme when another window changes it (`storage` fires across
// same-origin windows).
export function watchTheme(onChange?: (theme: Theme) => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key !== THEME_STORAGE_KEY) return
    const theme = getTheme()
    applyTheme(theme)
    onChange?.(theme)
  }
  window.addEventListener('storage', onStorage)
  return () => window.removeEventListener('storage', onStorage)
}
