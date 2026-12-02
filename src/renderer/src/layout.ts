// The layout preference (Settings → Personalize): the shell (rooms, shelf and
// floating windows) is the default; `classic` keeps the sidebar and docked panels
// for users who explicitly picked it. Persisted in localStorage so it survives a
// reload, and broadcast so another window's change re-renders this one.

export type Layout = 'classic' | 'shell'

export const LAYOUT_STORAGE_KEY = 'meow.layout'

export const LAYOUTS: readonly { id: Layout; label: string; description: string }[] = [
  { id: 'classic', label: 'Classic', description: 'Sidebar, title bar and docked panels' },
  { id: 'shell', label: 'Shell', description: 'Rooms, a shelf and floating windows' }
]

/** Windows caption overlay height: the classic title bar vs the shell top bar. */
export const LAYOUT_TITLE_BAR_HEIGHT: Record<Layout, number> = { classic: 32, shell: 42 }

export function parseLayout(raw: string | null | undefined): Layout {
  return raw === 'classic' ? 'classic' : 'shell'
}

export function getLayout(): Layout {
  return parseLayout(localStorage.getItem(LAYOUT_STORAGE_KEY))
}

const listeners = new Set<() => void>()

export function setLayout(layout: Layout): void {
  if (getLayout() === layout) return
  localStorage.setItem(LAYOUT_STORAGE_KEY, layout)
  for (const listener of [...listeners]) listener()
}

export function subscribeLayout(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (event: StorageEvent): void => {
    if (event.key === LAYOUT_STORAGE_KEY) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}
