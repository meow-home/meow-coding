export type BrowserStatus = 'idle' | 'listening' | 'pending' | 'paired' | 'disconnected' | 'error'

export interface PendingExtensionInfo {
  extensionId: string
  version?: string
  requestedAt: number
}

export interface BrowserStatusInfo {
  status: BrowserStatus
  port: number
  paired: boolean
  pendingExtension?: PendingExtensionInfo
}

export interface TrustedExtension {
  id: string
  version?: string
  approvedAt: number
}

export type BrowserReadMode = 'interactive' | 'full'

export interface SnapshotNode {
  role: string
  name?: string
  ref?: string
  children?: SnapshotNode[]
}

export type BrowserTabControl = 'idle' | 'agent' | 'approval' | 'user'

/** The main-frame load that failed, e.g. `ERR_NAME_NOT_RESOLVED`. */
export interface BrowserLoadError {
  url: string
  code: string
}

export interface BrowserTabInfo {
  id: number
  agentId: string
  url: string
  title: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  crashed: boolean
  /** Set until another page commits; the UI shows an error page instead of the view. */
  loadError?: BrowserLoadError
  control: BrowserTabControl
  holdReason?: string
}

export type BrowserCommandName =
  | 'navigate' | 'openTab' | 'switchTab' | 'closeTab' | 'reload' | 'listTabs'
  | 'click' | 'type' | 'select' | 'scroll' | 'read' | 'screenshot'
  | 'waitFor' | 'watchStart' | 'watchStop' | 'getConsoleLogs' | 'getNetworkLogs' | 'handoff' | 'evaluate'
  | 'overlay'

export interface BrowserCommand {
  id: string
  name: BrowserCommandName
  params?: Record<string, unknown>
}

/** Viewport-space box the Chrome overlay rings (CSS px from `getBoundingClientRect`). */
export interface BrowserOverlayTarget {
  x: number
  y: number
  w: number
  h: number
}

export type BrowserOverlayMode = 'idle' | 'agent' | 'approval' | 'paused'

/** What the content script's shadow-DOM overlay draws on a Chrome tab. */
export interface BrowserOverlayState {
  mode: BrowserOverlayMode
  target?: BrowserOverlayTarget
  /** Short action verb shown before the target label (`click`, `type`, `select`, …). */
  verb?: string
  /** Target description, e.g. `button "Save changes"`. */
  label?: string
  ripple?: boolean
}

/** Overlay strings localized by main and sent with every bridge command. */
export interface BrowserOverlayLabels {
  controlling: string
  approval: string
  stop: string
  paused: string
  resume: string
}

export interface CmdMessage extends BrowserCommand {
  type: 'cmd'
  /** Session that issued the command; the extension keeps one working tab per owner. */
  ownerId?: string
  overlayLabels?: BrowserOverlayLabels
}

export type BrowserCommandResult =
  | { ok: true; data?: unknown }
  | { ok: false; error: string }

export type BrowserEventName = 'console' | 'network' | 'domChanged' | 'tabUpdated' | 'status'

export interface BrowserEvent {
  name: BrowserEventName
  data: unknown
}

export interface HelloMessage { type: 'hello'; extensionId: string; version?: string }
export interface HelloResultMessage {
  type: 'hello_result'
  ok: boolean
  paired: boolean
  pending?: boolean
  error?: string
}
export interface PingMessage { type: 'ping' }
export interface PongMessage { type: 'pong' }
export type ResultMessage = { type: 'result'; id: string } & BrowserCommandResult
export interface EventMessage extends BrowserEvent { type: 'event' }

export type ExtensionToBridge = HelloMessage | ResultMessage | EventMessage | PingMessage
export type BridgeToExtension = HelloResultMessage | CmdMessage | PongMessage
