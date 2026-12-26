import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocketServer, type WebSocket } from 'ws'
import { RemoteConnection, retryDelay, serverOrigin, type ConnectionDeps, type ConnectionState } from '../../src/main/remote/connection'
import { MAX_FRAME_BYTES } from '../../src/shared/remote-protocol'

const cleanup: (() => void)[] = []
afterEach(() => { for (const f of cleanup.splice(0)) f() })

const WELCOME = JSON.stringify({ t: 'welcome', deviceId: 'd1', account: { name: 'Linh', email: 'linh@example.com' } })

async function setup(over: Partial<ConnectionDeps> & { greet?: boolean; refuse?: string } = {}) {
  const http: Server = createServer()
  const wss = new WebSocketServer({ noServer: true })
  const requests: IncomingMessage[] = []
  const sockets: WebSocket[] = []
  const received: { t: string }[] = []
  http.on('upgrade', (req, socket, head) => {
    requests.push(req)
    if (over.refuse) return void socket.end(over.refuse)
    wss.handleUpgrade(req, socket, head, ws => {
      sockets.push(ws)
      ws.on('message', data => {
        received.push(JSON.parse(String(data)))
        if (over.greet !== false && received.at(-1)!.t === 'hello') ws.send(WELCOME)
      })
    })
  })
  await new Promise<void>(r => http.listen(0, '127.0.0.1', r))
  const states: [ConnectionState, string?][] = []
  const frames: unknown[] = []
  const attempts: number[] = []
  const conn = new RemoteConnection({
    origin: `http://127.0.0.1:${(http.address() as AddressInfo).port}`,
    token: 'meow_desk_test',
    hello: { appVersion: '1.0.0', deviceName: 'PC', platform: 'win32' },
    onState: (s, error) => states.push(error ? [s, error] : [s]),
    onFrame: f => frames.push(f),
    onWelcome: () => {},
    retryMs: n => { attempts.push(n); return 10 },
    ...over
  })
  cleanup.push(() => { conn.close(); for (const s of wss.clients) s.terminate(); http.close(); http.closeAllConnections() })
  const until = (state: ConnectionState) => vi.waitFor(() => expect(states.at(-1)![0]).toBe(state), { timeout: 2000, interval: 5 })
  return { conn, requests, sockets, received, states, frames, attempts, until }
}
const settle = (ms = 80) => new Promise(r => setTimeout(r, ms))

describe('serverOrigin', () => {
  it.each([
    ['meow.example.com', 'https://meow.example.com'],
    [' https://meow.example.com/path?x=1 ', 'https://meow.example.com'],
    ['http://localhost:3000', 'http://localhost:3000'],
    ['http://127.0.0.1:3000/', 'http://127.0.0.1:3000']
  ])('reads %s', (input, origin) => expect(serverOrigin(input)).toBe(origin))

  it.each(['http://meow.example.com', 'http://localhost.example.com', 'ftp://meow.example.com', 'https://a:b@meow.example.com', '', 'https://'])(
    'refuses "%s"', input => expect(() => serverOrigin(input)).toThrow())
})

describe('RemoteConnection', () => {
  it('waits longer after every failure, up to a minute, with some spread', () => {
    expect([0, 1, 2, 3].map(n => retryDelay(n, 0.5))).toEqual([1000, 2000, 4000, 8000])
    expect(retryDelay(50, 0.5)).toBe(60_000)
    expect([retryDelay(0, 0), retryDelay(0, 1)]).toEqual([800, expect.closeTo(1200)])
  })

  it('sends the token only in the header, says hello and becomes online after the welcome', async () => {
    const { conn, requests, received, states, until } = await setup()
    expect(conn.send({ t: 'resync', sessionId: 's' })).toBe(false)
    conn.connect()
    await until('online')
    expect(states.map(s => s[0])).toEqual(['connecting', 'online'])
    expect(requests[0].url).toBe('/ws/desktop')
    expect(requests[0].headers.authorization).toBe('Bearer meow_desk_test')
    expect(requests[0].headers.origin).toBeUndefined()
    expect(received).toEqual([{ t: 'hello', protocol: 1, appVersion: '1.0.0', deviceName: 'PC', platform: 'win32' }])
  })

  it('ignores malformed frames and passes on the others', async () => {
    const { conn, sockets, frames, until } = await setup()
    conn.connect()
    await until('online')
    for (const f of ['{oops', '{"t":"new-thing"}', '{"t":"watch","sessions":[]}']) sockets[0].send(f)
    await vi.waitFor(() => expect(frames).toEqual([{ t: 'watch', sessions: [] }]))
  })

  it.each([[4401, 'unlinked'], [4406, 'outdated'], [4409, 'replaced']] as const)('does not come back after close code %i', async (code, state) => {
    const { conn, sockets, attempts, until } = await setup()
    conn.connect()
    await until('online')
    sockets[0].close(code)
    await until(state)
    await settle()
    expect(attempts).toEqual([])
  })

  it('treats a refused token like an unlinked computer, and does not follow a redirect', async () => {
    const refused = await setup({ refuse: 'HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n' })
    refused.conn.connect()
    await refused.until('unlinked')
    const moved = await setup({ refuse: 'HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:1/ws/desktop\r\nContent-Length: 0\r\n\r\n', retryMs: () => 60_000 })
    moved.conn.connect()
    await moved.until('offline')
    expect(moved.states.at(-1)).toEqual(['offline', 'The server answered 302'])
    expect(moved.requests).toHaveLength(1)
  })

  it('comes back after a network failure, and counts attempts until a connection has lasted', async () => {
    const { conn, sockets, attempts, until } = await setup({ stableAfterMs: 1000 })
    conn.connect()
    for (let i = 0; i < 3; i++) {
      await vi.waitFor(() => expect(sockets).toHaveLength(i + 1))
      await until('online')
      if (i === 2) await settle(1100)
      sockets[i].terminate()
      await vi.waitFor(() => expect(attempts).toHaveLength(i + 1))
    }
    expect(attempts).toEqual([0, 1, 0])
  })

  it('gives up on a silent connection', async () => {
    const { conn, sockets, until } = await setup({ deadAfterMs: 50 })
    conn.connect()
    await until('online')
    await vi.waitFor(() => expect(sockets.length).toBeGreaterThan(1))
  })

  it('connect() during a wait starts at once, and close() leaves nothing behind', async () => {
    const { conn, sockets, requests, until } = await setup({ retryMs: () => 60_000 })
    conn.connect()
    await until('online')
    sockets[0].terminate()
    await until('offline')
    conn.connect()
    await until('online')
    conn.close()
    await settle()
    expect(requests).toHaveLength(2)
    expect(conn.send({ t: 'resync', sessionId: 's' })).toBe(false)
  })

  it('never sends a frame over the limit', async () => {
    const { conn, received, until } = await setup()
    conn.connect()
    await until('online')
    expect(conn.send({ t: 'res', id: 'r', result: { text: 'x'.repeat(MAX_FRAME_BYTES) } })).toBe(false)
    expect(conn.send({ t: 'res', id: 'r', result: {} })).toBe(true)
    await vi.waitFor(() => expect(received).toHaveLength(2))
  })
})
