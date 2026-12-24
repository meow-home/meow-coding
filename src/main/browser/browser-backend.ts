import type { QuestionPrompt } from '../../shared/types'
import type { BrowserCommandName, BrowserCommandResult, BrowserStatusInfo } from '../../shared/browser-types'
import type { ToolRunResult } from '../agent/tools/types'

export interface BrowserBridgeLike {
  getStatus(): BrowserStatusInfo
  execute(
    name: BrowserCommandName,
    params?: Record<string, unknown>,
    timeoutMs?: number,
    opts?: { ownerId?: string }
  ): Promise<BrowserCommandResult>
  waitForPaired(timeoutMs: number): Promise<boolean>
  getConsoleLogs(limit?: number): unknown[]
  getNetworkLogs(limit?: number): unknown[]
}

export interface BrowserLauncherLike {
  openChrome(): Promise<void>
  openExtensionFolder(): Promise<void>
  showInstallGuide(byAgent?: boolean): Promise<void>
}

export interface BrowserCall {
  /** `ctx.snapshotAgentId ?? ctx.agentId`: a subagent drives its parent's tabs. */
  ownerId: string
  ask(question: QuestionPrompt): Promise<string | null>
  signal?: AbortSignal
  /** The user chose to allow the tool (not a built-in default): the in-page gates do not ask again. */
  preapproved?: boolean
  /** Persists the tool-level always-allow the gate's "Always allow" answer asked for. */
  allowAlways?: () => void
}

export interface BrowserBackend {
  start(call: BrowserCall): Promise<ToolRunResult>
  execute(name: BrowserCommandName, params: Record<string, unknown>, call: BrowserCall, timeoutMs?: number): Promise<BrowserCommandResult>
  getConsoleLogs(call: BrowserCall, limit?: number, tabId?: number): unknown[]
  getNetworkLogs(call: BrowserCall, limit?: number, tabId?: number): unknown[]
}

export interface BrowserRouterLike {
  backendFor(ownerId: string): BrowserBackend
  select(ownerId: string, target: 'builtin' | 'chrome'): void
}
