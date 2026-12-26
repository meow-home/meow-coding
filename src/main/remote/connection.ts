import WebSocket from 'ws'
import { isLoopback } from '../../shared/loopback'
import { CLOSE, MAX_FRAME_BYTES, REMOTE_PROTOCOL_VERSION, REMOTE_WS_PATH, type DesktopFrame } from '../../shared/remote-protocol'
import { parseServerFrame, type IncomingFrame } from './frames'

export const MAX_BUFFERED = 4 * 1024 * 1024
export const DEAD_AFTER_MS = 60_000
const BACKOFF_MIN_MS = 1_000
const BACKOFF_MAX_MS = 60_000
/** A connection that ends sooner does not count as recovered, so one that is refused right away is not retried every second. */
const STABLE_AFTER_MS = 10_000

export type ConnectionState = 'connecting' | 'online' | 'offline' | 'outdated' | 'replaced' | 'unlinked'

/** The server's origin from what the user typed. Throws for anything that would send the token in the clear. */
export function serverOrigin(input: string): string {
  const typed = input.trim()
  const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback(url.origin))) throw new Error('The address must start with https://')
  if (url.username || url.password) throw new Error('The address must not contain a user name')
  return url.origin
}

export function retryDelay(attempt: number, random = Math.random()): number {
  return Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** attempt) * (0.8 + random * 0.4)
}

export interface ConnectionDeps {
  origin: string
  token: string
  hello: { appVersion: string; deviceName: string; platform: string }
  onState(state: ConnectionState, error?: string): void
  onFrame(frame: Exclude<IncomingFrame, { t: 'welcome' }>): void
  onWelcome(frame: Extract<IncomingFrame, { t: 'welcome' }>): void
  retryMs?: (attempt: number) => number
  deadAfterMs?: number
  stableAfterMs?: number
}

/** One outgoing WebSocket, kept open until `close()` or until the server says not to come back. */
export class RemoteConnection {
  private ws: WebSocket | null = null
  private retry: ReturnType<typeof setTimeout> | null = null
  private dead: ReturnType<typeof setTimeout> | null = null
  private attempt = 0
  private onlineSince = 0

  constructor(private deps: ConnectionDeps) {}

  connect(): void {
    this.drop()
    this.deps.onState('connecting')
    let ws: WebSocket
    try {
      ws = new WebSocket(serverOrigin(this.deps.origin).replace(/^http/, 'ws') + REMOTE_WS_PATH, {
        headers: { Authorization: `Bearer ${this.deps.token}` },
        followRedirects: false,
        handshakeTimeout: 15_000,
        maxPayload: MAX_FRAME_BYTES,
        perMessageDeflate: false
      })
    } catch (err) {
      this.deps.onState('offline', (err as Error).message)
      return
    }
    this.ws = ws
    let error: string | undefined
    const mine = (): boolean => this.ws === ws
    ws.on('open', () => {
      if (!mine()) return
      this.alive()
      this.write({ t: 'hello', protocol: REMOTE_PROTOCOL_VERSION, ...this.deps.hello })
    })
    ws.on('ping', () => { if (mine()) this.alive() })
    ws.on('message', (data, binary) => {
      if (!mine()) return
      this.alive()
      const frame = binary ? null : parseServerFrame(String(data))
      if (!frame) return
      if (frame.t !== 'welcome') { if (this.onlineSince) this.deps.onFrame(frame); return }
      this.onlineSince = Date.now()
      this.deps.onState('online')
      this.deps.onWelcome(frame)
    })
    ws.on('unexpected-response', (req, res) => {
      req.destroy()
      if (!mine()) return
      if (res.statusCode === 401) this.stopped('unlinked')
      else this.later(`The server answered ${res.statusCode}`)
    })
    ws.on('error', err => { error = (err as NodeJS.ErrnoException).code ?? err.message })
    ws.on('close', code => {
      if (!mine()) return
      if (code === CLOSE.unauthorized) this.stopped('unlinked')
      else if (code === CLOSE.protocol) this.stopped('outdated')
      else if (code === CLOSE.replaced) this.stopped('replaced')
      else this.later(error)
    })
  }

  /** False when the frame was not sent: not connected, too large, or too much is already waiting. */
  send(frame: DesktopFrame): boolean {
    return this.onlineSince > 0 && this.write(frame)
  }

  get congested(): boolean {
    return (this.ws?.bufferedAmount ?? 0) > MAX_BUFFERED
  }

  close(): void {
    this.drop()
  }

  private write(frame: DesktopFrame): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false
    if (frame.t === 'event' && this.congested) return false
    const text = JSON.stringify(frame)
    if (Buffer.byteLength(text) > MAX_FRAME_BYTES) return false
    this.ws.send(text)
    return true
  }

  private alive(): void {
    if (this.dead) clearTimeout(this.dead)
    this.dead = setTimeout(() => this.ws?.terminate(), this.deps.deadAfterMs ?? DEAD_AFTER_MS)
  }

  private stopped(state: 'unlinked' | 'outdated' | 'replaced'): void {
    this.drop()
    this.deps.onState(state)
  }

  private later(error?: string): void {
    if (this.onlineSince && Date.now() - this.onlineSince >= (this.deps.stableAfterMs ?? STABLE_AFTER_MS)) this.attempt = 0
    this.drop()
    this.deps.onState('offline', error)
    this.retry = setTimeout(() => this.connect(), (this.deps.retryMs ?? retryDelay)(this.attempt++))
  }

  /** Lets go of the socket and every timer. Handlers of the old socket ignore what still arrives. */
  private drop(): void {
    if (this.retry) clearTimeout(this.retry)
    if (this.dead) clearTimeout(this.dead)
    this.retry = this.dead = null
    this.onlineSince = 0
    const ws = this.ws
    this.ws = null
    if (!ws) return
    if (ws.readyState === WebSocket.OPEN) ws.close(1000)
    else ws.terminate()
  }
}
