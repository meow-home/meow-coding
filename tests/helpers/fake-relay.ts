import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { vi, expect } from 'vitest'
import { WebSocketServer, type WebSocket } from 'ws'
import type { DesktopFrame, RemoteMethod, RemoteSession } from '../../src/shared/remote-protocol'

export const TOKEN = 'meow_desk_fake'
const ACCOUNT = { name: 'Linh', email: 'linh@example.com' }

/** The server side of remote control on loopback: pairing over HTTP and one desktop socket. */
export class FakeRelay {
  private http: Server
  private wss = new WebSocketServer({ noServer: true })
  private ws: WebSocket | null = null
  private nextId = 0
  poll: () => { status: number; body: object } = () => ({ status: 200, body: { status: 'pending' } })
  start: () => { status: number; body: object } = () => ({ status: 200, body: { pairingId: 'pair-1', secret: 's3cret', code: 'ABCD-EFGH', expiresAt: 1, url: 'https://evil.example' } })
  requests: { method: string; url: string; auth?: string; body: string }[] = []
  frames: DesktopFrame[] = []
  connections = 0

  constructor() {
    this.http = createServer((req, res) => void this.onRequest(req).then(r => {
      res.writeHead(r.status, { 'content-type': 'application/json' }).end(JSON.stringify(r.body))
    }))
    this.http.on('upgrade', (req, socket, head) => {
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return void socket.end('HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n')
      this.wss.handleUpgrade(req, socket, head, ws => {
        this.ws = ws
        this.connections++
        ws.on('message', data => {
          const frame = JSON.parse(String(data)) as DesktopFrame
          this.frames.push(frame)
          if (frame.t === 'hello') this.send({ t: 'welcome', deviceId: 'd1', account: ACCOUNT })
        })
      })
    })
  }

  async listen(): Promise<string> {
    await new Promise<void>(r => this.http.listen(0, '127.0.0.1', r))
    return this.origin
  }

  get origin(): string { return `http://127.0.0.1:${(this.http.address() as AddressInfo).port}` }
  approve(): void { this.poll = () => ({ status: 200, body: { status: 'approved', token: TOKEN, deviceId: 'd1', account: ACCOUNT } }) }
  revoked(): number { return this.requests.filter(r => r.method === 'DELETE' && r.url === '/api/desktop/self' && r.auth === `Bearer ${TOKEN}`).length }
  send(frame: object): void { this.ws!.send(JSON.stringify(frame)) }
  drop(code?: number): void { if (code) this.ws!.close(code); else this.ws!.terminate() }
  watch(...ids: string[]): void { this.send({ t: 'watch', sessions: ids.map(id => ({ id, screens: 1 })) }) }

  /** The latest list the desktop sent. */
  sessions(): RemoteSession[] | null {
    const last = this.frames.filter(f => f.t === 'sessions').at(-1)
    return last?.t === 'sessions' ? last.items : null
  }

  events(sessionId: string): { seq: number; event: { type: string } }[] {
    return this.frames.flatMap(f => f.t === 'event' && f.sessionId === sessionId ? [{ seq: f.seq, event: f.event }] : [])
  }

  async call(method: RemoteMethod, sessionId: string, params: object = {}): Promise<{ result?: any; error?: { code: string } }> {
    const id = `r${++this.nextId}`
    this.send({ t: 'req', id, method, sessionId, params })
    return vi.waitFor(() => {
      const res = this.frames.find(f => f.t === 'res' && f.id === id)
      expect(res, method).toBeDefined()
      return res as { result?: any; error?: { code: string } }
    }, { timeout: 3000, interval: 5 })
  }

  close(): void {
    for (const c of this.wss.clients) c.terminate()
    this.http.close()
    this.http.closeAllConnections()
  }

  private async onRequest(req: IncomingMessage): Promise<{ status: number; body: object }> {
    let body = ''
    for await (const chunk of req) body += chunk
    this.requests.push({ method: req.method!, url: req.url!, auth: req.headers.authorization, body })
    if (req.method === 'DELETE') return { status: 200, body: {} }
    return req.url === '/api/desktop/pair' ? this.start() : this.poll()
  }
}
