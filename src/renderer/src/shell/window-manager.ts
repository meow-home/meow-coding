// Geometry and focus state for the shell's windows, as pure state transitions.
// Geometry is stored as fractions of the work area so a layout survives a window
// resize; pixel input only enters through `move`, `resize` and `dragStartFromMax`
// and is converted back immediately.

export const WINDOW_KINDS = [
  'chat',
  'terminal',
  'browser',
  'files',
  'preview',
  'tasks',
  'subagents',
  'git'
] as const

export type WindowKind = (typeof WINDOW_KINDS)[number]

export type WindowMode = 'normal' | 'max' | 'snap-left' | 'snap-right'

export const WINDOW_MODES: readonly WindowMode[] = ['normal', 'max', 'snap-left', 'snap-right']

export type SnapSide = 'left' | 'right' | 'max'

/** Fractions (0..1) of the work area. */
export interface WindowGeom {
  x: number
  y: number
  w: number
  h: number
}

export interface WindowState {
  geom: WindowGeom
  /** Geometry to return to when leaving `max` or a snap. */
  prev: WindowGeom
  mode: WindowMode
  minimized: boolean
  z: number
}

export interface RoomWindows {
  windows: Partial<Record<WindowKind, WindowState>>
  focused: WindowKind | null
}

export interface WorkArea {
  width: number
  height: number
  /** Width of the widget column on the right; 0 (or absent) when widgets are hidden. */
  widgetWidth?: number
}

export interface PixelRect {
  x: number
  y: number
  w: number
  h: number
}

export const TITLE_BAR_HEIGHT = 40
export const MIN_WINDOW_WIDTH = 340
export const MIN_WINDOW_HEIGHT = 200
export const CASCADE_STEP = 28

const CHAT_WIDTH_RATIO = 0.64
const SIDE_COLUMN_RATIO = 0.36
const BROWSER_HEIGHT_RATIO = 0.56
const TERMINAL_HEIGHT_RATIO = 0.44
const CASCADE_WIDTH_RATIO = 0.5
const CASCADE_HEIGHT_RATIO = 0.6
/** A cascaded window never takes more than this share of the free area. */
const CASCADE_MAX_RATIO = 0.7

export const ROOM_STORAGE_PREFIX = 'meow.shell.windows.'

export function roomStorageKey(projectPath: string): string {
  return `${ROOM_STORAGE_PREFIX}${projectPath}`
}

export function emptyRoom(): RoomWindows {
  return { windows: {}, focused: null }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

function sameGeom(a: WindowGeom, b: WindowGeom): boolean {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
}

function freeWidth(area: WorkArea): number {
  return Math.max(0, area.width - Math.max(0, area.widgetWidth ?? 0))
}

export function toPixels(geom: WindowGeom, area: WorkArea): PixelRect {
  return { x: geom.x * area.width, y: geom.y * area.height, w: geom.w * area.width, h: geom.h * area.height }
}

export function fromPixels(rect: PixelRect, area: WorkArea): WindowGeom {
  const width = Math.max(0, area.width)
  const height = Math.max(0, area.height)
  return {
    x: width > 0 ? rect.x / width : 0,
    y: height > 0 ? rect.y / height : 0,
    w: width > 0 ? rect.w / width : 0,
    h: height > 0 ? rect.h / height : 0
  }
}

// Min size wins over the stored size, but a work area smaller than the minimum
// wins over both; the title bar always stays inside the area.
function clampRect(rect: PixelRect, area: WorkArea): PixelRect {
  const width = Math.max(0, area.width)
  const height = Math.max(0, area.height)
  const w = Math.min(Math.max(rect.w, MIN_WINDOW_WIDTH), width)
  const h = Math.min(Math.max(rect.h, MIN_WINDOW_HEIGHT), height)
  const x = clamp(rect.x, 0, Math.max(0, width - w))
  const y = clamp(rect.y, 0, Math.max(0, height - Math.min(TITLE_BAR_HEIGHT, height)))
  return { x, y, w, h }
}

function clampGeom(geom: WindowGeom, area: WorkArea): WindowGeom {
  return fromPixels(clampRect(toPixels(geom, area), area), area)
}

// Maximizing hides the widget column, so it covers the whole area; snapping
// keeps the widgets and uses the free width.
function maxRect(area: WorkArea): PixelRect {
  return { x: 0, y: 0, w: Math.max(0, area.width), h: Math.max(0, area.height) }
}

function snapRect(side: 'left' | 'right', area: WorkArea): PixelRect {
  const free = freeWidth(area)
  const w = free / 2
  return { x: side === 'left' ? 0 : free - w, y: 0, w, h: Math.max(0, area.height) }
}

function topZ(windows: Partial<Record<WindowKind, WindowState>>): number {
  let top = 0
  for (const kind of WINDOW_KINDS) {
    const win = windows[kind]
    if (win && win.z > top) top = win.z
  }
  return top
}

function nextVisible(windows: Partial<Record<WindowKind, WindowState>>): WindowKind | null {
  let best: WindowKind | null = null
  let bestZ = -Infinity
  for (const kind of WINDOW_KINDS) {
    const win = windows[kind]
    if (!win || win.minimized) continue
    if (win.z > bestZ) {
      best = kind
      bestZ = win.z
    }
  }
  return best
}

// The last opened window: opening focuses, so the highest visible z-order is the
// most recently opened window unless focus moved elsewhere since.
function cascadeAnchor(state: RoomWindows, area: WorkArea): PixelRect | null {
  const kind = nextVisible(state.windows)
  if (!kind) return null
  const win = state.windows[kind]!
  return toPixels(win.mode === 'normal' ? win.geom : win.prev, area)
}

function defaultRect(kind: WindowKind, state: RoomWindows, area: WorkArea): PixelRect {
  const free = freeWidth(area)
  const height = Math.max(0, area.height)
  switch (kind) {
    case 'chat':
      return clampRect({ x: 0, y: 0, w: free * CHAT_WIDTH_RATIO, h: height }, area)
    case 'browser': {
      const w = free * SIDE_COLUMN_RATIO
      return clampRect({ x: free - w, y: 0, w, h: height * BROWSER_HEIGHT_RATIO }, area)
    }
    case 'terminal': {
      const w = free * SIDE_COLUMN_RATIO
      const h = height * TERMINAL_HEIGHT_RATIO
      return clampRect({ x: free - w, y: height - h, w, h }, area)
    }
    default: {
      const anchor = cascadeAnchor(state, area)
      const w = anchor ? Math.min(anchor.w, free * CASCADE_MAX_RATIO) : free * CASCADE_WIDTH_RATIO
      const h = anchor ? Math.min(anchor.h, height * CASCADE_MAX_RATIO) : height * CASCADE_HEIGHT_RATIO
      const x = anchor ? anchor.x + CASCADE_STEP : 0
      const y = anchor ? anchor.y + CASCADE_STEP : 0
      return clampRect({ x, y, w, h }, area)
    }
  }
}

export type RoomAction =
  | { type: 'open'; kind: WindowKind }
  | { type: 'close'; kind: WindowKind }
  | { type: 'focus'; kind: WindowKind }
  | { type: 'minimize'; kind: WindowKind }
  /** Un-minimize, return from max/snap and focus. */
  | { type: 'restore'; kind: WindowKind }
  | { type: 'toggleMax'; kind: WindowKind }
  | { type: 'snap'; kind: WindowKind; side: SnapSide }
  /** `dx` / `dy` are a pixel delta applied to the current position. */
  | { type: 'move'; kind: WindowKind; dx: number; dy: number }
  /** `dw` / `dh` are a pixel delta applied to the bottom-right corner. */
  | { type: 'resize'; kind: WindowKind; dw: number; dh: number }
  /** A maximized/snapped window picked up at `cursorX` px inside the work area. */
  | { type: 'dragStartFromMax'; kind: WindowKind; cursorX: number }
  | { type: 'clampAll' }

function openWindow(state: RoomWindows, kind: WindowKind, area: WorkArea): RoomWindows {
  const existing = state.windows[kind]
  if (existing) {
    if (state.focused === kind && !existing.minimized && existing.z === topZ(state.windows)) return state
    const z = topZ(state.windows) + 1
    return {
      windows: { ...state.windows, [kind]: { ...existing, minimized: false, z } },
      focused: kind
    }
  }
  const z = topZ(state.windows) + 1
  const geom = fromPixels(defaultRect(kind, state, area), area)
  return {
    windows: { ...state.windows, [kind]: { geom, prev: geom, mode: 'normal', minimized: false, z } },
    focused: kind
  }
}

function minimizeWindow(state: RoomWindows, kind: WindowKind): RoomWindows {
  const win = state.windows[kind]
  if (!win || win.minimized) return state
  const windows = { ...state.windows, [kind]: { ...win, minimized: true } }
  return { windows, focused: state.focused === kind ? nextVisible(windows) : state.focused }
}

function closeWindow(state: RoomWindows, kind: WindowKind): RoomWindows {
  // The chat window is the room itself: closing it only minimizes it.
  if (kind === 'chat') return minimizeWindow(state, kind)
  if (!state.windows[kind]) return state
  const windows = { ...state.windows }
  delete windows[kind]
  return { windows, focused: state.focused === kind ? nextVisible(windows) : state.focused }
}

function focusWindow(state: RoomWindows, kind: WindowKind): RoomWindows {
  const win = state.windows[kind]
  if (!win || win.minimized) return state
  if (state.focused === kind && win.z === topZ(state.windows)) return state
  const z = topZ(state.windows) + 1
  return { windows: { ...state.windows, [kind]: { ...win, z } }, focused: kind }
}

function restoreWindow(state: RoomWindows, kind: WindowKind, area: WorkArea): RoomWindows {
  const win = state.windows[kind]
  if (!win) return state
  const z = topZ(state.windows) + 1
  const next: WindowState = win.mode === 'normal'
    ? { ...win, minimized: false, z }
    : { ...win, minimized: false, mode: 'normal', geom: clampGeom(win.prev, area), z }
  return { windows: { ...state.windows, [kind]: next }, focused: kind }
}

function toggleMaxWindow(state: RoomWindows, kind: WindowKind, area: WorkArea): RoomWindows {
  const win = state.windows[kind]
  if (!win) return state
  if (win.mode === 'max') {
    const next: WindowState = { ...win, mode: 'normal', geom: clampGeom(win.prev, area) }
    return { windows: { ...state.windows, [kind]: next }, focused: state.focused }
  }
  // Snapping and maximizing keep the free-floating size to restore, so restoring
  // a maximized snapped window returns to `prev` rather than the half width.
  const prev = win.mode === 'normal' ? win.geom : win.prev
  const next: WindowState = { ...win, prev, mode: 'max', geom: fromPixels(maxRect(area), area) }
  return { windows: { ...state.windows, [kind]: next }, focused: state.focused }
}

function snapWindow(state: RoomWindows, kind: WindowKind, side: SnapSide, area: WorkArea): RoomWindows {
  if (side === 'max') return toggleMaxWindow(state, kind, area)
  const win = state.windows[kind]
  if (!win) return state
  const prev = win.mode === 'normal' ? win.geom : win.prev
  const next: WindowState = {
    ...win,
    prev,
    mode: side === 'left' ? 'snap-left' : 'snap-right',
    geom: fromPixels(snapRect(side, area), area)
  }
  return { windows: { ...state.windows, [kind]: next }, focused: state.focused }
}

function moveWindow(state: RoomWindows, kind: WindowKind, dx: number, dy: number, area: WorkArea): RoomWindows {
  const win = state.windows[kind]
  if (!win || win.mode !== 'normal') return state
  const rect = toPixels(win.geom, area)
  const geom = fromPixels(clampRect({ ...rect, x: rect.x + dx, y: rect.y + dy }, area), area)
  if (sameGeom(geom, win.geom)) return state
  return { ...state, windows: { ...state.windows, [kind]: { ...win, geom } } }
}

function resizeWindow(state: RoomWindows, kind: WindowKind, dw: number, dh: number, area: WorkArea): RoomWindows {
  const win = state.windows[kind]
  if (!win || win.mode !== 'normal') return state
  const rect = toPixels(win.geom, area)
  const maxW = Math.max(0, area.width - rect.x)
  const maxH = Math.max(0, area.height - rect.y)
  const w = Math.min(Math.max(rect.w + dw, MIN_WINDOW_WIDTH), maxW)
  const h = Math.min(Math.max(rect.h + dh, MIN_WINDOW_HEIGHT), maxH)
  const geom = fromPixels(clampRect({ ...rect, w, h }, area), area)
  if (sameGeom(geom, win.geom)) return state
  return { ...state, windows: { ...state.windows, [kind]: { ...win, geom } } }
}

function dragStartFromMax(state: RoomWindows, kind: WindowKind, cursorX: number, area: WorkArea): RoomWindows {
  const win = state.windows[kind]
  if (!win || win.mode === 'normal') return state
  const rect = toPixels(win.geom, area)
  const prev = toPixels(win.prev, area)
  const ratio = rect.w > 0 ? clamp((cursorX - rect.x) / rect.w, 0, 1) : 0.5
  const geom = fromPixels(clampRect({ x: cursorX - ratio * prev.w, y: 0, w: prev.w, h: prev.h }, area), area)
  return { windows: { ...state.windows, [kind]: { ...win, mode: 'normal', geom } }, focused: state.focused }
}

function clampAll(state: RoomWindows, area: WorkArea): RoomWindows {
  const windows: Partial<Record<WindowKind, WindowState>> = {}
  let changed = false
  for (const kind of WINDOW_KINDS) {
    const win = state.windows[kind]
    if (!win) continue
    const geom = win.mode === 'max'
      ? fromPixels(maxRect(area), area)
      : win.mode === 'snap-left' || win.mode === 'snap-right'
        ? fromPixels(snapRect(win.mode === 'snap-left' ? 'left' : 'right', area), area)
        : clampGeom(win.geom, area)
    const prev = clampGeom(win.prev, area)
    if (sameGeom(geom, win.geom) && sameGeom(prev, win.prev)) {
      windows[kind] = win
    } else {
      windows[kind] = { ...win, geom, prev }
      changed = true
    }
  }
  const focused = state.focused && windows[state.focused] && !windows[state.focused]!.minimized
    ? state.focused
    : nextVisible(windows)
  if (!changed && focused === state.focused) return state
  return { windows, focused }
}

export function reduceRoomWindows(state: RoomWindows, action: RoomAction, area: WorkArea): RoomWindows {
  switch (action.type) {
    case 'open':
      return openWindow(state, action.kind, area)
    case 'close':
      return closeWindow(state, action.kind)
    case 'focus':
      return focusWindow(state, action.kind)
    case 'minimize':
      return minimizeWindow(state, action.kind)
    case 'restore':
      return restoreWindow(state, action.kind, area)
    case 'toggleMax':
      return toggleMaxWindow(state, action.kind, area)
    case 'snap':
      return snapWindow(state, action.kind, action.side, area)
    case 'move':
      return moveWindow(state, action.kind, action.dx, action.dy, area)
    case 'resize':
      return resizeWindow(state, action.kind, action.dw, action.dh, area)
    case 'dragStartFromMax':
      return dragStartFromMax(state, action.kind, action.cursorX, area)
    case 'clampAll':
      return clampAll(state, area)
  }
}

/**
 * What a shelf launcher does for `kind`: open it when it does not exist (the
 * caller writes the app's open flag), restore it when minimized, focus it when
 * it sits behind another window, and minimize it when it is already focused —
 * the chat window included.
 */
export type WindowLaunch =
  | { type: 'open' }
  | { type: 'dispatch'; action: RoomAction }

export function windowLaunch(state: RoomWindows, kind: WindowKind): WindowLaunch {
  const win = state.windows[kind]
  if (!win) return { type: 'open' }
  if (win.minimized) return { type: 'dispatch', action: { type: 'restore', kind } }
  if (state.focused !== kind) return { type: 'dispatch', action: { type: 'focus', kind } }
  return { type: 'dispatch', action: { type: 'minimize', kind } }
}

/**
 * Makes the window set match the room's open flags: opens every desired kind that
 * has no state yet and closes the ones whose flag went away. The chat window is
 * always desired — it can only be minimized, never closed.
 */
export function syncRoomWindows(state: RoomWindows, desired: readonly WindowKind[], area: WorkArea): RoomWindows {
  const wanted = new Set<WindowKind>(desired)
  wanted.add('chat')
  let next = state
  for (const kind of WINDOW_KINDS) {
    const has = Boolean(next.windows[kind])
    if (wanted.has(kind) && !has) next = reduceRoomWindows(next, { type: 'open', kind }, area)
    else if (!wanted.has(kind) && has) next = reduceRoomWindows(next, { type: 'close', kind }, area)
  }
  return next
}

export function serializeRoom(state: RoomWindows): string {
  const windows: Partial<Record<WindowKind, WindowState>> = {}
  for (const kind of WINDOW_KINDS) {
    const win = state.windows[kind]
    if (win) windows[kind] = win
  }
  return JSON.stringify({ windows, focused: state.focused })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseGeom(value: unknown): WindowGeom | null {
  if (!isRecord(value)) return null
  const { x, y, w, h } = value
  if (typeof x !== 'number' || typeof y !== 'number' || typeof w !== 'number' || typeof h !== 'number') return null
  if (![x, y, w, h].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) return null
  if (w <= 0 || h <= 0) return null
  return { x, y, w, h }
}

function parseWindow(value: unknown): WindowState | null {
  if (!isRecord(value)) return null
  const geom = parseGeom(value.geom)
  if (!geom) return null
  const prev = parseGeom(value.prev) ?? geom
  const mode = WINDOW_MODES.includes(value.mode as WindowMode) ? (value.mode as WindowMode) : 'normal'
  const minimized = value.minimized === true
  const z = typeof value.z === 'number' && Number.isFinite(value.z) && value.z >= 0 ? value.z : 0
  return { geom, prev, mode, minimized, z }
}

export function parseRoom(json: string | null | undefined): RoomWindows {
  if (!json) return emptyRoom()
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return emptyRoom()
  }
  if (!isRecord(raw) || !isRecord(raw.windows)) return emptyRoom()
  const windows: Partial<Record<WindowKind, WindowState>> = {}
  for (const kind of WINDOW_KINDS) {
    const win = parseWindow(raw.windows[kind])
    if (win) windows[kind] = win
  }
  const rawFocused = raw.focused
  const focused = typeof rawFocused === 'string' &&
    WINDOW_KINDS.includes(rawFocused as WindowKind) &&
    windows[rawFocused as WindowKind] &&
    !windows[rawFocused as WindowKind]!.minimized
    ? (rawFocused as WindowKind)
    : nextVisible(windows)
  return { windows, focused }
}
