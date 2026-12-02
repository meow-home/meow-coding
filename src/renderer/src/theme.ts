import { LAYOUT_TITLE_BAR_HEIGHT, getLayout } from './layout'

export type Theme = 'dark' | 'light'

export const THEME_STORAGE_KEY = 'meow.theme'
export const ACCENT_STORAGE_KEY = 'meow.accent'

export const ACCENTS = [
  { id: 'indigo', label: 'Indigo', color: '#6366F1' },
  { id: 'ember', label: 'Ember', color: '#F97316' },
  { id: 'teal', label: 'Teal', color: '#14B8A6' },
  { id: 'azure', label: 'Azure', color: '#0EA5E9' },
  { id: 'rose', label: 'Rose', color: '#F43F5E' }
] as const

export type Accent = (typeof ACCENTS)[number]['id']

export const DEFAULT_ACCENT: Accent = 'indigo'

export function getTheme(): Theme {
  return localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark'
}

export function parseAccent(raw: string | null): Accent {
  return ACCENTS.find(a => a.id === raw)?.id ?? DEFAULT_ACCENT
}

export function getAccent(): Accent {
  return parseAccent(localStorage.getItem(ACCENT_STORAGE_KEY))
}

export function accentColor(accent: Accent): string {
  return ACCENTS.find(a => a.id === accent)!.color
}

export function applyTheme(theme?: Theme): void {
  const resolved = theme ?? getTheme()
  document.documentElement.setAttribute('data-theme', resolved)
  // Keep the Windows titleBarOverlay min/max/close buttons in step with the
  // app theme and layout (the shell top bar is taller than the classic title
  // bar); without this they stay dark even in light mode.
  void window.api?.setTitleBarTheme(resolved, LAYOUT_TITLE_BAR_HEIGHT[getLayout()])
}

const themeListeners = new Set<() => void>()

/** Every theme toggle writes through here: persist, apply, and notify the
 *  surfaces showing the current theme (Sidebar, top bar, Personalize). */
export function setTheme(theme: Theme): void {
  if (getTheme() === theme) return
  localStorage.setItem(THEME_STORAGE_KEY, theme)
  applyTheme(theme)
  for (const listener of [...themeListeners]) listener()
}

export function subscribeTheme(listener: () => void): () => void {
  themeListeners.add(listener)
  const onStorage = (event: StorageEvent): void => {
    if (event.key !== THEME_STORAGE_KEY) return
    applyTheme()
    listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    themeListeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function applyAccent(accent?: Accent): void {
  document.documentElement.style.setProperty('--ac', accentColor(accent ?? getAccent()))
}

export function setAccent(accent: Accent): void {
  localStorage.setItem(ACCENT_STORAGE_KEY, accent)
  applyAccent(accent)
}

// Re-apply the theme and accent when another window changes them (`storage`
// fires across same-origin windows).
export function watchTheme(onChange?: (theme: Theme) => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === ACCENT_STORAGE_KEY) {
      applyAccent()
      return
    }
    if (e.key !== THEME_STORAGE_KEY) return
    const theme = getTheme()
    applyTheme(theme)
    onChange?.(theme)
  }
  window.addEventListener('storage', onStorage)
  return () => window.removeEventListener('storage', onStorage)
}
