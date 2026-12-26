import { describe, expect, it, vi } from 'vitest'
import { CLIENT_ID_MEMORY, RemoteGate, type RemoteSessionPort } from '../../src/main/remote/gate'
import { requestParams } from '../../src/main/remote/frames'
import type { RemoteMethod, RemoteSessionState } from '../../src/shared/remote-protocol'

const PARAMS: Record<RemoteMethod, object> = {
  'session.open': {},
  'session.transcript': { beforeId: 'm1' },
  'session.send': { clientId: 'c1', text: 'secret text' },
  'session.stop': {},
  'session.respond': { promptId: 'p1', allow: true },
  'session.queue.remove': { itemId: 'q1' },
  'session.queue.edit': { itemId: 'q1', text: 'new' },
  'session.queue.sendNow': { itemId: 'q1' },
  'session.image': { src: 'shot.png' }
}
const METHODS = Object.keys(PARAMS) as RemoteMethod[]

function setup(over: Partial<RemoteSessionPort> = {}) {
  const logs: string[] = []
  const port = {
    isShared: vi.fn((id: string) => id === 's1'),
    ensureReady: vi.fn(async () => {}),
    open: vi.fn(() => ({ seq: 1 }) as RemoteSessionState),
    transcript: vi.fn(() => ({ items: [], hasMore: false })),
    image: vi.fn(async () => ({ mimeType: 'image/png', data: 'AAAA' })),
    queueFull: vi.fn(() => false),
    send: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    sendQueuedNow: vi.fn(async () => {}),
    promptKind: vi.fn((_: string, id: string) => id === 'p1' ? 'permission' as const : null),
    respond: vi.fn(() => true),
    queuedText: vi.fn((_: string, id: string) => id === 'q1' ? 'queued' : null),
    removeQueued: vi.fn(),
    editQueued: vi.fn(),
    ...over
  } satisfies RemoteSessionPort
  const gate = new RemoteGate(port, m => logs.push(m))
  const call = (method: string, params: object | undefined = PARAMS[method as RemoteMethod], sessionId = 's1') => gate.handle({ method, sessionId, params })
  return { port, logs, call }
}
const code = (code: string) => ({ error: { code, message: expect.any(String) } })

describe('RemoteGate', () => {
  it('knows exactly the methods of the protocol', () => {
    expect([...METHODS].sort()).toEqual(Object.keys(requestParams).sort())
  })

  it.each(METHODS)('%s touches nothing of a session that is off, deleted or unknown', async method => {
    const { port, call } = setup({ isShared: vi.fn(() => false) })
    expect(await call(method)).toEqual(code('NOT_SHARED'))
    for (const [name, fn] of Object.entries(port)) if (name !== 'isShared') expect(fn, name).not.toHaveBeenCalled()
  })

  it.each(METHODS)('%s is refused when the session was switched off while it was being prepared', async method => {
    let shared = true
    const { port, call } = setup({ isShared: () => shared, ensureReady: async () => { shared = false } })
    expect(await call(method)).toEqual(code('NOT_SHARED'))
    for (const fn of [port.open, port.transcript, port.image, port.send, port.stop, port.respond, port.removeQueued, port.editQueued, port.sendQueuedNow]) {
      expect(fn).not.toHaveBeenCalled()
    }
  })

  it.each(METHODS)('%s is accepted with the right parameters and refused with an extra one', async method => {
    const { call } = setup()
    expect(await call(method)).toHaveProperty('result')
    expect(await call(method, { ...PARAMS[method], always: true })).toEqual(code('BAD_REQUEST'))
  })

  it('keeps back an image when the session was switched off while it was read', async () => {
    let shared = true
    const { call } = setup({ isShared: () => shared, image: async () => { shared = false; return { mimeType: 'image/png', data: 'AAAA' } } })
    expect(await call('session.image')).toEqual(code('NOT_SHARED'))
  })

  it('says only that an image is not available, not why', async () => {
    const { call, logs } = setup({ image: async () => null })
    expect(await call('session.image', { src: 'C:/private/shot.png' })).toEqual({ error: { code: 'BAD_REQUEST', message: 'This image is not available' } })
    expect(logs.join()).not.toContain('private')
  })

  it.each(['session.delete', 'constructor', 'toString', ''])('refuses the unknown method "%s"', async method => {
    expect(await setup().call(method, {})).toEqual(code('BAD_REQUEST'))
  })

  it('runs a repeated send once', async () => {
    const { port, call } = setup()
    expect(await call('session.send')).toEqual({ result: { accepted: true } })
    expect(await call('session.send')).toEqual({ result: { accepted: true } })
    expect(port.send).toHaveBeenCalledTimes(1)
    expect(port.send).toHaveBeenCalledWith('s1', 'secret text')
  })

  it('runs two simultaneous copies of a send once', async () => {
    const { port, call } = setup()
    await Promise.all([call('session.send'), call('session.send')])
    expect(port.send).toHaveBeenCalledTimes(1)
  })

  it('does not remember a send refused by a full queue', async () => {
    let full = true
    const { port, call } = setup({ queueFull: () => full })
    expect(await call('session.send')).toEqual(code('BUSY'))
    full = false
    await call('session.send')
    expect(port.send).toHaveBeenCalledTimes(1)
  })

  it('forgets the oldest ids first', async () => {
    const { port, call } = setup()
    for (let i = 0; i <= CLIENT_ID_MEMORY; i++) await call('session.send', { clientId: `c${i}`, text: 'x' })
    await call('session.send', { clientId: `c${CLIENT_ID_MEMORY}`, text: 'x' })
    expect(port.send).toHaveBeenCalledTimes(CLIENT_ID_MEMORY + 1)
    await call('session.send', { clientId: 'c0', text: 'x' })
    expect(port.send).toHaveBeenCalledTimes(CLIENT_ID_MEMORY + 2)
  })

  it('answers while the turn still runs, and logs a later failure without its content', async () => {
    let reject!: (err: Error) => void
    const { logs, call } = setup({ send: () => new Promise<void>((_, r) => { reject = r }) })
    expect(await call('session.send')).toEqual({ result: { accepted: true } })
    reject(new Error('secret text in C:/private'))
    await vi.waitFor(() => expect(logs).toHaveLength(1))
    expect(logs[0]).not.toMatch(/secret|private/)
  })

  it('passes an answer on without any other key', async () => {
    const { port, call } = setup()
    expect(await call('session.respond', { promptId: 'p1', allow: false, text: 'no' })).toEqual({ result: { ok: true } })
    expect(port.respond).toHaveBeenCalledWith('s1', 'p1', { allow: false, text: 'no' })
  })

  it('refuses an answer to a prompt that is gone, lost the race, or belongs to the computer', async () => {
    expect(await setup().call('session.respond', { promptId: 'old', allow: true })).toEqual(code('PROMPT_GONE'))
    expect(await setup({ respond: () => false }).call('session.respond')).toEqual(code('PROMPT_GONE'))
    const local = setup({ promptKind: () => 'computer-access' })
    expect(await local.call('session.respond')).toEqual(code('LOCAL_ONLY'))
    expect(local.port.respond).not.toHaveBeenCalled()
  })

  it.each(['session.queue.remove', 'session.queue.edit', 'session.queue.sendNow'] as const)('%s refuses an id that is not in the queue', async method => {
    const { port, call } = setup()
    expect(await call(method, { ...PARAMS[method], itemId: 'transcript-message' })).toEqual(code('BAD_REQUEST'))
    expect(port.removeQueued).not.toHaveBeenCalled()
    expect(port.editQueued).not.toHaveBeenCalled()
    expect(port.sendQueuedNow).not.toHaveBeenCalled()
  })

  it('does not overwrite a queued text the web saw only in part', async () => {
    const { port, call } = setup({ queuedText: () => 'x'.repeat(30_001) })
    expect(await call('session.queue.edit')).toEqual(code('BAD_REQUEST'))
    expect(port.editQueued).not.toHaveBeenCalled()
  })

  it('never throws, and hides the reason of an internal error', async () => {
    const { logs, call } = setup({ ensureReady: async () => { throw new Error('C:/private is missing') } })
    const reply = await call('session.open')
    expect(reply).toEqual(code('INTERNAL'))
    expect(JSON.stringify([reply, logs])).not.toContain('private')
  })
})
