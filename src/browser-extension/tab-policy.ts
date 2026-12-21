/**
 * Pure tab scheduling rules for the Chrome backend: the extension keys working
 * tabs by session (owner), reuses idle tabs in the Meow group before opening a
 * new one, and caps the group. No chrome.* access here so it stays unit-testable.
 */
export const MAX_MEOW_TABS = 6

export interface PolicyTab {
  id?: number
  url?: string
  pendingUrl?: string
  active?: boolean
  pinned?: boolean
  windowId?: number
  lastAccessed?: number
}

export interface TabPoolOptions {
  /** Tabs that belong to another session's working slot and must not be stolen. */
  exclude?: ReadonlySet<number>
  paused?: ReadonlySet<number>
  preferWindowId?: number
}

/** URL compared for reuse: fragment dropped, trailing slash ignored, query kept. */
export function normalizeTabUrl(raw: string | undefined): string {
  if (!raw) return ''
  try {
    const url = new URL(raw)
    url.hash = ''
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '')
    return url.toString().replace(/\/+$/, '')
  } catch {
    return raw.trim().replace(/#.*$/, '').replace(/\/+$/, '')
  }
}

/** A Meow-group tab already showing (or loading) `url`. */
export function findSameUrlTab<T extends PolicyTab>(tabs: T[], url: string, opts: TabPoolOptions = {}): T | undefined {
  const want = normalizeTabUrl(url)
  if (!want) return undefined
  return tabs.find(tab => {
    if (tab.id == null) return false
    if (opts.exclude?.has(tab.id) || opts.paused?.has(tab.id)) return false
    return normalizeTabUrl(tab.url ?? tab.pendingUrl) === want
  })
}

/**
 * The idle tab to reuse once the Meow group is full (or when navigating without
 * a working tab): never the active or pinned tab, never another session's
 * working tab, never a paused tab; same window first, then least recently used.
 */
export function pickReusableTab<T extends PolicyTab>(tabs: T[], opts: TabPoolOptions = {}): T | undefined {
  const candidates = tabs.filter(tab =>
    tab.id != null && !tab.active && !tab.pinned &&
    !opts.exclude?.has(tab.id) && !opts.paused?.has(tab.id))
  if (candidates.length === 0) return undefined
  const preferred = opts.preferWindowId != null
    ? candidates.filter(tab => tab.windowId === opts.preferWindowId)
    : []
  const pool = preferred.length > 0 ? preferred : candidates
  return [...pool].sort((a, b) => {
    const la = a.lastAccessed ?? 0
    const lb = b.lastAccessed ?? 0
    if (la !== lb) return la - lb
    return (a.id ?? 0) - (b.id ?? 0)
  })[0]
}

/** Tab ids currently claimed as working tabs, except `exceptOwner`'s own slot. */
export function claimedTabIds(workingTabs: Record<string, number>, exceptOwner?: string): Set<number> {
  const key = exceptOwner ?? ''
  const out = new Set<number>()
  for (const [owner, id] of Object.entries(workingTabs)) {
    if (owner !== key) out.add(id)
  }
  return out
}
