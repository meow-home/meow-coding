import type { Point, Rect, Size } from './types'

/** Raised with every incompatible change; both sides must match exactly. */
export const PROTOCOL_VERSION = 1

export interface InstalledApp {
  /** Id that starts the app through the Start menu. */
  appId: string
  name: string
  /** Executable of a desktop app; absent for Store apps. */
  target?: string
  arguments?: string
}

export interface WindowInfo {
  id: string
  title: string
  /** Physical pixels on the virtual screen; x and y can be negative. */
  bounds: Rect
  minimized: boolean
  /** Window this one belongs to. */
  owner?: string
  /** A dialog that blocks its owner. */
  modal: boolean
  pid: number
  exe: string
  /** App id of a Store app. */
  appId?: string
  description?: string
  originalName?: string
  product?: string
  publisher?: string
  /** Runs with more rights than Meow; Windows then blocks all control. */
  elevated: boolean
  console: boolean
}

export interface WindowList {
  /** Topmost first. */
  windows: WindowInfo[]
  foreground?: string
  /** Since the last input of the user, in any app. */
  idleMs: number
}

export interface ElementInfo {
  /** Valid until the next `window.elements` for the same window. */
  n: number
  role: string
  name: string
  /** Relative to the window. */
  rect: Rect
  interactive: boolean
  enabled: boolean
  checked?: boolean
  password?: boolean
}

/** `size` is the window size the point was computed for. */
export type Target = { windowId: string } & ({ element: number } | { point: Point; size: Size })

export interface ActionResult {
  outcome: 'done' | 'ineffective' | 'unsupported'
  detail?: string
  /** The app brought a window forward by itself. */
  foregroundChanged: boolean
}

export interface OverlayPlace {
  /** Some part of the window can be seen. */
  visible: boolean
  /** From the window's top-left corner to that of the overlay, which leaves out the invisible resize border. */
  offset: Point
}

export interface DriverMethods {
  hello: { params: Record<string, never>; result: { protocol: number } }
  'apps.installed': { params: Record<string, never>; result: { apps: InstalledApp[] } }
  'app.launch': { params: { appId: string }; result: { foregroundChanged: boolean } }
  'windows.list': { params: Record<string, never>; result: WindowList }
  'window.capture': {
    params: { windowId: string; path: string; region?: Rect; maxLongEdge: number; maxPixels: number; quality: number }
    result: { image: Size; window: Size; region: Rect; blank: boolean }
  }
  /**
   * `covered`: no part of a Chromium window can be seen. It still accepts actions, but its picture and its
   * elements stay as they were, and there are none if it was never read before.
   */
  'window.elements': { params: { windowId: string }; result: { window: Size; elements: ElementInfo[]; complete: boolean; covered: boolean } }
  'window.invoke': { params: Target; result: ActionResult }
  'window.setText': { params: Target & { text: string; overwrite?: boolean }; result: ActionResult & { replaced?: string } }
  'window.key': { params: Target & { key: string }; result: ActionResult }
  'window.scroll': {
    params: Target & { direction: 'up' | 'down' | 'left' | 'right'; amount: number }
    result: ActionResult
  }
  /** Without a path: the items of the menu bar. */
  'window.menu': { params: { windowId: string; path?: string[] }; result: ActionResult & { items?: string[] } }
  /** Puts Meow's own drawing over a window and directly above it in the stacking order. */
  'window.overlay': { params: { windowId: string; overlayId: string }; result: OverlayPlace }
}

export type DriverMethod = keyof DriverMethods

export type DriverErrorCode =
  // Raised in main
  | 'not-installed' | 'version' | 'timeout' | 'exited' | 'aborted'
  // Raised by the helper
  | 'gone' | 'minimized' | 'stale' | 'elevated' | 'password' | 'read-only' | 'not-empty' | 'not-found' | 'invalid' | 'failed'

export class DriverError extends Error {
  constructor(readonly code: DriverErrorCode, message: string) {
    super(message)
    this.name = 'DriverError'
  }
}

export interface DesktopDriver {
  call<M extends DriverMethod>(method: M, params: DriverMethods[M]['params'], signal?: AbortSignal): Promise<DriverMethods[M]['result']>
  dispose(): Promise<void>
}
