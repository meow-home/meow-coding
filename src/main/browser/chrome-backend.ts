import type { BrowserCommandName, BrowserCommandResult } from '../../shared/browser-types'
import { EVALUATE_ALWAYS, EVALUATE_RUN_ONCE, evaluatePrompt } from '../../shared/browser-evaluate'
import type { ToolRunResult } from '../agent/tools/types'
import type { BrowserBackend, BrowserBridgeLike, BrowserCall, BrowserLauncherLike } from './browser-backend'

export interface ChromeBackendDeps {
  bridge: BrowserBridgeLike
  launcher: BrowserLauncherLike
}

const OVERLAY_TIMEOUT_MS = 5_000

/** The paired-Chrome extension backend: today's browser bridge and launcher. */
export class ChromeBackend implements BrowserBackend {
  constructor(private readonly deps: ChromeBackendDeps) {}

  async start(_call: BrowserCall): Promise<ToolRunResult> {
    const status = this.deps.bridge.getStatus()
    if (status.paired) {
      return { output: `browser paired: Chrome (port ${status.port})` }
    }
    await this.deps.launcher.openChrome()
    await this.deps.launcher.showInstallGuide(true)
    const paired = await this.deps.bridge.waitForPaired(60_000)
    if (!paired) return { error: "Chrome not paired after 60s — the user can install and approve the extension from Meow → Settings → Browser; meanwhile browser_start({ target: 'builtin' }) uses the built-in browser if the task does not need the user's Chrome sign-ins" }
    return { output: `browser paired: Chrome (port ${this.deps.bridge.getStatus().port})` }
  }

  execute(name: BrowserCommandName, params: Record<string, unknown>, call: BrowserCall, timeoutMs?: number): Promise<BrowserCommandResult> {
    if (name === 'handoff') {
      return Promise.resolve({ ok: false, error: 'browser_handoff is only available in the built-in browser' })
    }
    if (name === 'evaluate') return this.evaluate(params, call, timeoutMs)
    return this.deps.bridge.execute(name, params, timeoutMs, { ownerId: call.ownerId })
  }

  /**
   * Every script asks first: it runs with the user's real Chrome session. A
   * tool-level `allow` the user chose (own rule, saved always-allow or hook; not
   * the default `browser_*` allow) asks for no prompts, so it runs straight away.
   */
  private async evaluate(params: Record<string, unknown>, call: BrowserCall, timeoutMs?: number): Promise<BrowserCommandResult> {
    const expression = String(params.expression ?? '')
    if (!expression.trim()) return { ok: false, error: 'evaluate requires expression' }
    const tabId = params.tabId
    const site = await this.describeTab(tabId, call.ownerId)
    if (call.signal?.aborted) return { ok: false, error: 'browser command aborted: evaluate' }
    if (!call.preapproved) {
      // Amber "waiting for approval" overlay on the Chrome tab while the answer
      // is pending in the chat feed (best effort: the prompt runs regardless).
      await this.setOverlay('approval', tabId, call.ownerId)
      const answer = await call.ask(evaluatePrompt(site, expression)).catch(() => null)
      if (call.signal?.aborted) {
        await this.setOverlay('idle', tabId, call.ownerId)
        return { ok: false, error: 'browser command aborted: evaluate' }
      }
      if (answer === EVALUATE_ALWAYS) call.allowAlways?.()
      if (answer !== EVALUATE_RUN_ONCE && answer !== EVALUATE_ALWAYS) {
        await this.setOverlay('idle', tabId, call.ownerId)
        return { ok: false, error: `script not approved on ${site}` }
      }
    }
    return this.deps.bridge.execute('evaluate', params, timeoutMs, { ownerId: call.ownerId })
  }

  /** Best effort: the extension picks the working tab itself when no id is given. */
  private async setOverlay(mode: 'approval' | 'idle', tabId: unknown, ownerId: string): Promise<void> {
    const params: Record<string, unknown> = { mode }
    if (tabId != null) params.tabId = tabId
    await this.deps.bridge.execute('overlay', params, OVERLAY_TIMEOUT_MS, { ownerId }).catch(() => undefined)
  }

  /** Best effort: the extension picks the working tab itself when no id is given. */
  private async describeTab(tabId: unknown, ownerId: string): Promise<string> {
    if (tabId == null) return 'the working Chrome tab'
    const id = Number(tabId)
    const listed = await this.deps.bridge.execute('listTabs', {}, undefined, { ownerId }).catch(() => null)
    const tabs = listed?.ok && Array.isArray(listed.data) ? listed.data as Array<{ id?: number; url?: string }> : []
    const url = tabs.find(tab => tab.id === id)?.url
    return url ? `Chrome tab ${id} (${url})` : `Chrome tab ${id}`
  }

  getConsoleLogs(_call: BrowserCall, limit?: number, _tabId?: number): unknown[] {
    return this.deps.bridge.getConsoleLogs(limit)
  }

  getNetworkLogs(_call: BrowserCall, limit?: number, _tabId?: number): unknown[] {
    return this.deps.bridge.getNetworkLogs(limit)
  }
}
