import type { Page } from '@playwright/test'

/**
 * A fresh profile now opens the shell layout; the classic specs (sidebar, title
 * bar, docked panels) opt back into classic. The init script runs before the
 * renderer's own scripts on every navigation, and the reload makes it take effect
 * for the page that is already loaded.
 */
export async function useClassicLayout(window: Page): Promise<void> {
  await window.addInitScript(() => localStorage.setItem('meow.layout', 'classic'))
  await window.reload()
}
