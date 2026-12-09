// Tab model of the right-hand pane, as pure state transitions. Terminals and browser pages are owned by
// the main process; `reconcile` keeps the strip in step with what main reports.

export type FileView = 'rendered' | 'source'

export type PaneTabRef =
  | { kind: 'terminal'; id: string }
  | { kind: 'browser'; id: number }
  | { kind: 'file'; path: string; preview: boolean; pinned: boolean; view: FileView }
  | { kind: 'tasks' }
  | { kind: 'git' }
  | { kind: 'subagent'; taskId: string }

export type PaneTabInput =
  | Exclude<PaneTabRef, { kind: 'file' }>
  | { kind: 'file'; path: string; view?: FileView }

export interface PaneState {
  tabs: PaneTabRef[]
  active: string | null
  open: boolean
  filesSidebar: boolean
}

export interface OpenTabOptions {
  /** A double click, an edit or a chat link: the file tab stays; a preview tab is promoted. */
  permanent?: boolean
}

export const EMPTY_PANE: PaneState = { tabs: [], active: null, open: false, filesSidebar: false }

export function tabKey(ref: PaneTabInput): string {
  switch (ref.kind) {
    case 'terminal': return `terminal:${ref.id}`
    case 'browser': return `browser:${ref.id}`
    case 'file': return `file:${ref.path}`
    case 'tasks': return 'tasks'
    case 'git': return 'git'
    case 'subagent': return `subagent:${ref.taskId}`
  }
}

// Pinned file tabs first among file tabs; every other tab keeps its slot.
function pinnedFirst(tabs: PaneTabRef[]): PaneTabRef[] {
  const files = tabs.filter((tab): tab is Extract<PaneTabRef, { kind: 'file' }> => tab.kind === 'file')
  const sorted = [...files.filter(tab => tab.pinned), ...files.filter(tab => !tab.pinned)]
  let next = 0
  return tabs.map(tab => (tab.kind === 'file' ? sorted[next++] : tab))
}

function toRef(input: PaneTabInput, permanent: boolean): PaneTabRef {
  if (input.kind !== 'file') return input
  return { kind: 'file', path: input.path, preview: !permanent, pinned: false, view: input.view ?? 'source' }
}

export function openTab(state: PaneState, input: PaneTabInput, options: OpenTabOptions = {}): PaneState {
  const permanent = options.permanent ?? false
  const key = tabKey(input)
  const existing = state.tabs.find(tab => tabKey(tab) === key)
  if (existing) {
    const promote = existing.kind === 'file' && existing.preview && permanent
    const tabs = promote
      ? state.tabs.map(tab => (tab === existing ? { ...existing, preview: false } : tab))
      : state.tabs
    return { ...state, tabs, active: key, open: true }
  }

  const ref = toRef(input, permanent)
  if (ref.kind === 'file' && ref.preview) {
    const previewIndex = state.tabs.findIndex(tab => tab.kind === 'file' && tab.preview && !tab.pinned)
    if (previewIndex >= 0) {
      const tabs = state.tabs.map((tab, index) => (index === previewIndex ? ref : tab))
      return { ...state, tabs, active: key, open: true }
    }
  }
  const activeIndex = state.active === null ? -1 : state.tabs.findIndex(tab => tabKey(tab) === state.active)
  const at = activeIndex >= 0 ? activeIndex + 1 : state.tabs.length
  const tabs = pinnedFirst([...state.tabs.slice(0, at), ref, ...state.tabs.slice(at)])
  return { ...state, tabs, active: key, open: true }
}

export function activate(state: PaneState, key: string): PaneState {
  if (!state.tabs.some(tab => tabKey(tab) === key)) return state
  return { ...state, active: key }
}

export function closeTabs(state: PaneState, keys: string[]): PaneState {
  const removed = new Set(keys)
  if (!state.tabs.some(tab => removed.has(tabKey(tab)))) return state
  const tabs = state.tabs.filter(tab => !removed.has(tabKey(tab)))
  let active = state.active
  if (active !== null && removed.has(active)) {
    const from = state.tabs.findIndex(tab => tabKey(tab) === active)
    const after = state.tabs.slice(from + 1).find(tab => !removed.has(tabKey(tab)))
    const before = [...state.tabs.slice(0, from)].reverse().find(tab => !removed.has(tabKey(tab)))
    const next = after ?? before
    active = next ? tabKey(next) : null
  }
  return { ...state, tabs, active }
}

export function move(state: PaneState, key: string, toIndex: number): PaneState {
  const from = state.tabs.findIndex(tab => tabKey(tab) === key)
  if (from < 0) return state
  const target = Math.max(0, Math.min(state.tabs.length - 1, toIndex))
  if (target === from) return state
  const tabs = [...state.tabs]
  const [tab] = tabs.splice(from, 1)
  tabs.splice(target, 0, tab)
  return { ...state, tabs: pinnedFirst(tabs) }
}

export function promote(state: PaneState, path: string): PaneState {
  const key = tabKey({ kind: 'file', path })
  if (!state.tabs.some(tab => tabKey(tab) === key && tab.kind === 'file' && tab.preview)) return state
  return {
    ...state,
    tabs: state.tabs.map(tab => (tabKey(tab) === key && tab.kind === 'file' ? { ...tab, preview: false } : tab))
  }
}

export function togglePinned(state: PaneState, path: string): PaneState {
  const key = tabKey({ kind: 'file', path })
  if (!state.tabs.some(tab => tabKey(tab) === key)) return state
  return {
    ...state,
    tabs: pinnedFirst(state.tabs.map(tab => (
      tabKey(tab) === key && tab.kind === 'file' ? { ...tab, pinned: !tab.pinned, preview: false } : tab
    )))
  }
}

export function setFileView(state: PaneState, path: string, view: FileView): PaneState {
  const key = tabKey({ kind: 'file', path })
  if (!state.tabs.some(tab => tabKey(tab) === key && tab.kind === 'file' && tab.view !== view)) return state
  return {
    ...state,
    tabs: state.tabs.map(tab => (tabKey(tab) === key && tab.kind === 'file' ? { ...tab, view } : tab))
  }
}

export function reconcile(
  state: PaneState,
  kind: 'terminal' | 'browser',
  liveIds: ReadonlyArray<string | number>
): PaneState {
  const live = new Set(liveIds.map(String))
  const present = new Set(state.tabs.filter(tab => tab.kind === kind).map(tab => String((tab as { id: string | number }).id)))
  const gone = state.tabs
    .filter(tab => tab.kind === kind && !live.has(String((tab as { id: string | number }).id)))
    .map(tabKey)
  const added: PaneTabRef[] = []
  for (const id of liveIds) {
    if (present.has(String(id))) continue
    present.add(String(id))
    added.push(kind === 'terminal' ? { kind, id: String(id) } : { kind, id: Number(id) })
  }
  if (gone.length === 0 && added.length === 0) return state
  const closed = closeTabs(state, gone)
  const tabs = [...closed.tabs, ...added]
  const active = closed.active ?? (tabs[0] ? tabKey(tabs[0]) : null)
  return { ...closed, tabs, active }
}

export function setOpen(state: PaneState, open: boolean): PaneState {
  return state.open === open ? state : { ...state, open }
}

export function setFilesSidebar(state: PaneState, filesSidebar: boolean): PaneState {
  return state.filesSidebar === filesSidebar ? state : { ...state, filesSidebar }
}

/** The Files tree belongs to the file viewer: it shows beside a file tab, or in an empty pane. */
export function filesSidebarVisible(state: PaneState): boolean {
  return state.filesSidebar && (activeRef(state)?.kind ?? 'file') === 'file'
}

/** Open Files: show the tree and bring up the latest file tab, or no tab when none is open. */
export function showFiles(state: PaneState): PaneState {
  const shown = setFilesSidebar(state, true)
  if ((activeRef(shown)?.kind ?? 'file') === 'file') return shown
  const lastFile = [...shown.tabs].reverse().find(tab => tab.kind === 'file')
  return { ...shown, active: lastFile ? tabKey(lastFile) : null }
}

export function activeRef(state: PaneState): PaneTabRef | null {
  return state.active === null ? null : state.tabs.find(tab => tabKey(tab) === state.active) ?? null
}
