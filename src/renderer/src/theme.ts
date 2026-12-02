export type Theme = 'dark' | 'light'

export const THEME_STORAGE_KEY = 'meow.theme'

export function getTheme(): Theme {
  return localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark'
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
