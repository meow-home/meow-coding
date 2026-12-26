import type { AgentConfig, ChatEvent, ChatTranscriptItem, PendingPromptInfo, PromptKind, PromptResponse, QueuedMessage, TodoItem, TranscriptWindow, TranscriptWindowOpts } from '../../shared/types'
import type { RemoteSessionInfo, RemoteStatus } from '../../shared/remote-types'
import { MAX_PAGE, MAX_SESSIONS, type RemoteSession, type RemoteSessionState } from '../../shared/remote-protocol'
import { t } from '../i18n'
import type { RemoteConfigFile, RemoteLink } from './config-file'
import { RemoteConnection, serverOrigin, type ConnectionDeps, type ConnectionState } from './connection'
import { EventTap } from './event-tap'
import type { IncomingFrame } from './frames'
import { RemoteGate, type RemoteSessionPort } from './gate'
import { Pairing, revokeSelf, type PairingGrant } from './pairing'
import { findImage, loadImage, type ShrinkImage } from './images'
import { byteLength, fitTranscript, MAX_PAGE_BYTES, queuedText, toRemotePrompt, toRemoteQueue, toRemoteSession, toRemoteTodos } from './wire'

export const TOKEN_REF = 'remote:device-token'
const SESSIONS_DEBOUNCE_MS = 250

/** The part of `MeowAgentManager` used here. */
export interface RemoteAgentRuntime {
  hasAgent(agentId: string): boolean
  ensureAgent(agent: AgentConfig): Promise<void>
  isRunning(agentId: string): boolean
  listTranscriptWindow(agentId: string, opts?: TranscriptWindowOpts): TranscriptWindow
  getPendingPrompt(agentId: string): PendingPromptInfo | null
  promptKind(agentId: string, promptId: string): PromptKind | null
  getTodos(agentId: string): TodoItem[]
  listQueued(agentId: string): QueuedMessage[]
  queueFull(agentId: string): boolean
  send(agentId: string, text: string, images: undefined, displayText: undefined, via: 'remote'): Promise<void>
  stopAndDrain(agentId: string): Promise<void>
  sendQueuedNow(agentId: string, id: string): Promise<void>
  removeQueued(agentId: string, id: string): void
  editQueued(agentId: string, id: string, text: string): void
}

export interface RemoteManagerDeps {
  config: Pick<RemoteConfigFile, 'load' | 'save' | 'clear'>
  vault: { isAvailable(): boolean; saveSecret(ref: string, secret: string): void; getSecret(ref: string): string | null; deleteSecret(ref: string): void }
  hello: ConnectionDeps['hello']
  /** Every stored session, also of projects not opened since the start. */
  agents(): AgentConfig[]
  /** Stores the switch and tells the renderer. */
  saveSwitch(agentId: string, on: boolean): void
  updatedAt(agentId: string): number
  bashAllowed(cwd: string): boolean
  runtime: RemoteAgentRuntime
  respond(agentId: string, promptId: string, answer: PromptResponse): boolean
  shrinkImage: ShrinkImage
  openExternal(url: string): Promise<void>
  onStatus(status: RemoteStatus): void
  log(message: string): void
  fetch?: typeof fetch
  pollMs?: number
  connection?: Pick<ConnectionDeps, 'retryMs' | 'deadAfterMs' | 'stableAfterMs'>
}

/** Remote control of single sessions from meow-chatui. Knows nothing of windows: it also works from the tray. */
export class RemoteManager {
  private link: RemoteLink | null = null
  private conn: RemoteConnection | null = null
  private state: ConnectionState = 'unlinked'
  private error: string | undefined
  private shared = new Set<string>()
  private pairing: { attempt: Pairing; view?: RemoteStatus['pairing']; grant?: PairingGrant } | null = null
  private listTimer: ReturnType<typeof setTimeout> | null = null
  private tap: EventTap
  private gate: RemoteGate

  constructor(private deps: RemoteManagerDeps) {
    this.tap = new EventTap({
      isShared: id => this.shared.has(id),
      send: frame => this.conn?.send(frame) ?? false,
      congested: () => this.conn?.congested ?? false
    })
    this.gate = new RemoteGate(this.port(), deps.log)
  }

  start(): void {
    this.link = this.deps.config.load()
    const token = this.link && this.deps.vault.getSecret(TOKEN_REF)
    if (!this.link || !token) {
      const lost = this.link !== null
      this.forgetLink()
      if (lost) this.error = t('The saved link could not be read. Link this computer again.')
      this.changed()
      return
    }
    this.refreshShared()
    this.open(token)
  }

  close(): void {
    this.pairing?.attempt.cancel()
    this.pairing = null
    if (this.listTimer) clearTimeout(this.listTimer)
    this.listTimer = null
    this.tap.reset()
    this.conn?.close()
    this.conn = null
  }

  /** After sleep the old socket is dead but does not know it. */
  resumed(): void {
    if (this.state === 'online' || this.state === 'connecting' || this.state === 'offline') this.conn?.connect()
  }

  reconnect(): RemoteStatus {
    this.conn?.connect()
    return this.status()
  }

  status(): RemoteStatus {
    const agents = this.deps.agents()
    return {
      state: this.state,
      ...(this.link ? { host: new URL(this.link.origin).host, account: this.link.account } : {}),
      ...(this.error ? { error: this.error } : {}),
      sessions: agents.filter(a => this.shared.has(a.id)).map(a => {
        const { id, name, project } = toRemoteSession(a, 'idle', 0)
        return { id, name, project }
      }),
      watching: this.tap.screens(),
      ...(this.pairing?.view ? { pairing: this.pairing.view } : {})
    }
  }

  sessionInfo(agentId: string): RemoteSessionInfo {
    const agent = this.find(agentId)
    return {
      link: this.link && agent?.remote ? `${this.link.origin}/remote/${encodeURIComponent(this.link.deviceId)}/${encodeURIComponent(agentId)}` : null,
      bashAllowed: agent ? this.deps.bashAllowed(agent.cwd) : false
    }
  }

  // ---- linking ----------------------------------------------------------------

  async linkStart(server: string): Promise<RemoteStatus> {
    if (this.link) return this.status()
    this.cancelPairing()
    this.error = undefined
    let origin: string
    try {
      origin = serverOrigin(server)
    } catch {
      return this.fail(t('Enter the address of your server, starting with https://'))
    }
    // Checked first: a token that cannot be stored should never be created.
    if (!this.deps.vault.isAvailable()) return this.fail(t('This computer cannot store the link securely, so it was not linked.'))
    const attempt = new Pairing({ fetch: this.deps.fetch, pollMs: this.deps.pollMs })
    const mine = (): boolean => this.pairing?.attempt === attempt
    this.pairing = { attempt }
    try {
      const { code, url, expiresAt, result } = await attempt.start(origin, { deviceName: this.deps.hello.deviceName, platform: this.deps.hello.platform })
      void result.then(outcome => {
        if (!mine()) {
          if ('grant' in outcome) void revokeSelf(origin, outcome.grant.token, this.deps.fetch)
          return
        }
        if ('grant' in outcome) {
          this.pairing = { attempt, grant: outcome.grant, view: { step: 'confirm', account: outcome.grant.account, host: new URL(origin).host } }
          this.changed()
        } else {
          this.pairing = null
          this.fail('error' in outcome ? outcome.error : undefined)
        }
      })
      if (!mine()) return this.status()
      this.pairing.view = { step: 'waiting', code, url, expiresAt }
      this.changed()
      await this.deps.openExternal(url).catch(() => undefined)
    } catch (err) {
      if (!mine()) return this.status()
      this.pairing = null
      return this.fail((err as Error).message)
    }
    return this.status()
  }

  /** The user looked at the account that approved the code, and says whether it is theirs. */
  linkConfirm(accept: boolean): RemoteStatus {
    const grant = this.pairing?.grant
    if (!grant) return this.status()
    if (!accept) {
      this.cancelPairing()
      this.changed()
      return this.status()
    }
    this.pairing = null
    try {
      this.deps.vault.saveSecret(TOKEN_REF, grant.token)
      this.link = { origin: grant.origin, deviceId: grant.deviceId, account: grant.account }
      this.deps.config.save(this.link)
    } catch {
      void revokeSelf(grant.origin, grant.token, this.deps.fetch)
      this.forgetLink()
      return this.fail(t('This computer cannot store the link securely, so it was not linked.'))
    }
    this.deps.log(`linked to ${new URL(grant.origin).host}`)
    this.refreshShared()
    this.open(grant.token)
    return this.status()
  }

  linkCancel(): RemoteStatus {
    this.cancelPairing()
    this.changed()
    return this.status()
  }

  async unlink(): Promise<RemoteStatus> {
    const { link } = this
    if (!link) return this.status()
    const token = this.deps.vault.getSecret(TOKEN_REF)
    this.forgetLink()
    this.deps.log('unlinked here')
    this.changed()
    if (token && !await revokeSelf(link.origin, token, this.deps.fetch) && !this.link) {
      return this.fail(t('Unlinked here, but the server could not be told. Also remove this computer in the settings of the web app.'))
    }
    return this.status()
  }

  // ---- sessions ---------------------------------------------------------------

  setSession(agentId: string, on: boolean): RemoteStatus {
    const agent = this.find(agentId)
    if (!agent) return this.status()
    if (on && (!this.link || this.shared.size >= MAX_SESSIONS)) return this.status()
    if (Boolean(agent.remote) !== on) {
      this.deps.saveSwitch(agentId, on)
      this.deps.log(`session ${agentId} switched ${on ? 'on' : 'off'}`)
    }
    this.sessionsChanged()
    return this.status()
  }

  stopAll(): RemoteStatus {
    for (const agent of this.deps.agents()) if (agent.remote) this.deps.saveSwitch(agent.id, false)
    this.deps.log('all sessions switched off')
    this.sessionsChanged()
    return this.status()
  }

  /** Call after a session was renamed, changed, removed or switched. */
  sessionsChanged(): void {
    this.refreshShared()
    this.sendListSoon()
    this.changed()
  }

  /** Call when a transcript changed without an event, e.g. undo. */
  resync(agentId: string): void {
    this.tap.resync(agentId)
  }

  onChatEvent(e: ChatEvent): void {
    this.tap.push(e)
    if (!this.shared.has(e.agentId)) return
    if (e.type === 'turn-started' || e.type === 'done' || e.type === 'error' || e.type === 'prompt-request' || e.type === 'prompt-resolved') this.sendListSoon()
  }

  // ---- internals --------------------------------------------------------------

  private find(agentId: string): AgentConfig | undefined {
    return this.deps.agents().find(a => a.id === agentId)
  }

  private refreshShared(): void {
    const next = new Set(this.link ? this.deps.agents().filter(a => a.remote).map(a => a.id) : [])
    for (const id of this.shared) if (!next.has(id)) this.tap.forget(id)
    this.shared = next
  }

  private open(token: string): void {
    this.conn?.close()
    const conn = new RemoteConnection({
      ...this.deps.connection,
      origin: this.link!.origin,
      token,
      hello: this.deps.hello,
      onState: (state, error) => { if (this.conn === conn) this.onState(state, error) },
      onWelcome: frame => { if (this.conn === conn) this.onWelcome(frame) },
      onFrame: frame => { if (this.conn === conn) this.onFrame(frame) }
    })
    this.conn = conn
    this.error = undefined
    conn.connect()
  }

  private onState(state: ConnectionState, error?: string): void {
    if (state !== this.state && state !== 'connecting') this.deps.log(`${state}${error ? ` (${error})` : ''}`)
    if (state !== 'online') this.tap.reset()
    if (state === 'unlinked') {
      this.forgetLink()
      this.fail(t('This computer was unlinked from the web app.'))
      return
    }
    this.state = state
    // While reconnecting, keep showing why the last attempt failed.
    if (state !== 'connecting') this.error = error
    this.changed()
  }

  private onWelcome(frame: Extract<IncomingFrame, { t: 'welcome' }>): void {
    this.tap.reset()
    const { account, deviceId } = frame
    if (this.link && (this.link.account.name !== account.name || this.link.account.email !== account.email || this.link.deviceId !== deviceId)) {
      this.link = { ...this.link, account, deviceId }
      this.deps.config.save(this.link)
      this.changed()
    }
    this.sendList()
  }

  private onFrame(frame: Exclude<IncomingFrame, { t: 'welcome' }>): void {
    if (frame.t === 'watch') {
      this.tap.setWatched(frame.sessions)
      this.changed()
      return
    }
    const { conn } = this
    void this.gate.handle(frame).then(reply => {
      if (conn?.send({ t: 'res', id: frame.id, ...reply })) return
      conn?.send({ t: 'res', id: frame.id, error: { code: 'INTERNAL', message: 'The answer is too large' } })
    })
  }

  private toSession(agent: AgentConfig): RemoteSession {
    const { runtime } = this.deps
    const status = runtime.getPendingPrompt(agent.id) ? 'waiting' : runtime.isRunning(agent.id) ? 'running' : 'idle'
    return toRemoteSession(agent, status, this.deps.updatedAt(agent.id))
  }

  private sendListSoon(): void {
    this.listTimer ??= setTimeout(() => this.sendList(), SESSIONS_DEBOUNCE_MS)
  }

  private sendList(): void {
    if (this.listTimer) clearTimeout(this.listTimer)
    this.listTimer = null
    const items = this.deps.agents().filter(a => this.shared.has(a.id)).slice(0, MAX_SESSIONS).map(a => this.toSession(a))
    this.conn?.send({ t: 'sessions', items })
  }

  private cancelPairing(): void {
    const p = this.pairing
    this.pairing = null
    p?.attempt.cancel()
    if (p?.grant) void revokeSelf(p.grant.origin, p.grant.token, this.deps.fetch)
  }

  /** No link, no switches: linking to another account later must not share old sessions. */
  private forgetLink(): void {
    this.conn?.close()
    this.conn = null
    this.link = null
    this.state = 'unlinked'
    this.deps.vault.deleteSecret(TOKEN_REF)
    this.deps.config.clear()
    for (const agent of this.deps.agents()) if (agent.remote) this.deps.saveSwitch(agent.id, false)
    this.refreshShared()
    this.tap.reset()
  }

  private fail(error: string | undefined): RemoteStatus {
    this.error = error
    this.changed()
    return this.status()
  }

  private changed(): void {
    this.deps.onStatus(this.status())
  }

  private port(): RemoteSessionPort {
    const { runtime } = this.deps
    const read = (agentId: string, opts: TranscriptWindowOpts): { items: ChatTranscriptItem[]; hasMore: boolean } =>
      runtime.listTranscriptWindow(agentId, opts)
    return {
      // From the store, not from the cached set: this is the check that decides.
      isShared: id => this.link !== null && this.find(id)?.remote === true,
      ensureReady: async id => {
        if (runtime.hasAgent(id)) return
        const agent = this.find(id)
        if (agent) await runtime.ensureAgent(agent)
        if (!runtime.hasAgent(id)) throw new Error('The session could not be opened')
      },
      open: (id, limit): RemoteSessionState => {
        const seq = this.tap.snapshotSeq(id)
        const { items, hasMore } = read(id, { limit })
        const prompt = runtime.getPendingPrompt(id)
        const rest = {
          session: this.toSession(this.find(id)!), seq,
          pendingPrompt: prompt && toRemotePrompt(prompt),
          queue: toRemoteQueue(runtime.listQueued(id)),
          todos: toRemoteTodos(runtime.getTodos(id))
        }
        const transcript = fitTranscript([...items, ...this.tap.liveItems(id, items)], hasMore, MAX_PAGE_BYTES - byteLength(rest))
        return { ...rest, transcript }
      },
      transcript: (id, beforeId, limit) => {
        const { items, hasMore } = read(id, { beforeId, limit })
        return fitTranscript(items, hasMore)
      },
      image: async (id, ref) => {
        const cwd = this.find(id)!.cwd
        let beforeId: string | undefined
        for (;;) {
          const { items, hasMore } = read(id, { limit: MAX_PAGE, ...(beforeId ? { beforeId } : {}) })
          const source = findImage(beforeId ? items : [...items, ...this.tap.liveItems(id, items)], ref, cwd)
          if (source) return loadImage(source, this.deps.shrinkImage)
          const first = items[0]
          if (!hasMore || !first) return null
          beforeId = first.kind === 'message' ? first.message.id : first.kind === 'tool' ? first.tool.id : first.error.id
        }
      },
      queueFull: id => runtime.queueFull(id),
      send: (id, text) => runtime.send(id, text, undefined, undefined, 'remote'),
      stop: id => runtime.stopAndDrain(id),
      sendQueuedNow: (id, itemId) => runtime.sendQueuedNow(id, itemId),
      promptKind: (id, promptId) => runtime.promptKind(id, promptId),
      respond: (id, promptId, answer) => this.deps.respond(id, promptId, answer),
      queuedText: (id, itemId) => {
        const item = runtime.listQueued(id).find(q => q.id === itemId)
        return item ? queuedText(item) : null
      },
      removeQueued: (id, itemId) => runtime.removeQueued(id, itemId),
      editQueued: (id, itemId, text) => runtime.editQueued(id, itemId, text)
    }
  }
}
