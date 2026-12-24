import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HelperDriver, desktopHelperPath, type HelperDriverOptions } from '../../../src/main/computer/driver'
import { PROTOCOL_VERSION } from '../../../src/main/computer/driver-protocol'

// The method name selects what the scripted helper does.
const HELPER = `
const lines = require('node:readline').createInterface({ input: process.stdin })
const reply = (id, result) => process.stdout.write(JSON.stringify({ id, ok: true, result }) + '\\n')
let seen = 0
lines.on('line', line => {
  const { id, method, params } = JSON.parse(line)
  seen++
  if (method === 'hello') return reply(id, { protocol: Number(process.argv[2]) })
  if (method === 'echo') return reply(id, { params, pid: process.pid })
  if (method === 'seen') return reply(id, seen)
  if (method === 'late') { reply(id + 1000, 'someone else'); return setTimeout(() => reply(id, 'mine'), 20) }
  if (method === 'split') {
    const text = JSON.stringify({ id, ok: true, result: 'xin chào' }) + '\\n'
    const bytes = Buffer.from(text)
    const cut = bytes.indexOf(0xc3) + 1
    process.stdout.write(bytes.subarray(0, cut))
    return setTimeout(() => process.stdout.write(bytes.subarray(cut)), 20)
  }
  if (method === 'noise') { process.stdout.write('secret words\\n'); return reply(id, 'ok') }
  if (method === 'fail') return process.stdout.write(JSON.stringify({ id, ok: false, error: { code: 'stale', message: 'moved' } }) + '\\n')
  if (method === 'slow') return setTimeout(() => reply(id, 'slow'), 150)
  if (method === 'escape') { process.stdout.write('{"event":"escape"}\\n'); return reply(id, 'ok') }
  if (method.startsWith('control.')) return reply(id, {})
  if (method === 'exit') process.exit(3)
})
lines.on('close', () => process.exit(0))
`

let dir: string
let driver: HelperDriver
let logs: string[]

function create(options: Partial<HelperDriverOptions> = {}, protocol = PROTOCOL_VERSION): HelperDriver {
  const script = path.join(dir, 'helper.cjs')
  writeFileSync(script, HELPER)
  driver = new HelperDriver({
    file: process.execPath,
    args: [script, String(protocol)],
    log: message => logs.push(message),
    ...options
  })
  return driver
}

const call = (method: string, params: unknown = {}, signal?: AbortSignal): Promise<any> =>
  driver.call(method as never, params as never, signal)

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'meow-driver-'))
  logs = []
})

afterEach(async () => {
  await driver?.dispose()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

describe('HelperDriver', () => {
  it('matches responses by id and ignores an unknown one', async () => {
    create()
    expect(await call('late')).toBe('mine')
  })

  it('joins a response that arrives in pieces, also inside a character', async () => {
    create()
    expect(await call('split')).toBe('xin chào')
  })

  it('skips a line that is not JSON and logs it without its content', async () => {
    create()
    expect(await call('noise')).toBe('ok')
    expect(logs.join('\n')).toContain('not JSON')
    expect(logs.join('\n')).not.toContain('secret')
  })

  it('passes on the error code of the helper', async () => {
    create()
    await expect(call('fail')).rejects.toMatchObject({ code: 'stale', message: 'moved' })
  })

  it('runs one request at a time', async () => {
    create()
    const order: string[] = []
    await Promise.all([
      call('slow').then(() => order.push('slow')),
      call('echo').then(() => order.push('echo'))
    ])
    expect(order).toEqual(['slow', 'echo'])
  })

  it('kills a helper that does not answer and starts a new one for the next call', async () => {
    create({ timeoutMs: 1_500 })
    const { pid } = await call('echo')
    const hung = call('never')
    const queued = call('echo')
    await expect(hung).rejects.toMatchObject({ code: 'timeout', message: 'app not responding' })
    expect((await queued).pid).not.toBe(pid)
    await vi.waitFor(() => expect(alive(pid)).toBe(false))
  })

  it('rejects the running call when the helper exits, then recovers', async () => {
    create()
    await expect(call('exit')).rejects.toMatchObject({ code: 'exited' })
    expect((await call('echo', { a: 1 })).params).toEqual({ a: 1 })
  })

  it('rejects at once on abort, and never sends a call that was aborted while waiting', async () => {
    create()
    await call('echo')
    const running = new AbortController()
    const waiting = new AbortController()
    const first = call('slow', {}, running.signal)
    const second = call('echo', {}, waiting.signal)
    await new Promise(resolve => setTimeout(resolve, 50))
    running.abort()
    waiting.abort()
    await expect(first).rejects.toMatchObject({ code: 'aborted' })
    await expect(second).rejects.toMatchObject({ code: 'aborted' })
    // hello, echo, slow, seen
    expect(await call('seen')).toBe(4)
  })

  it('refuses a helper that speaks another version and names both', async () => {
    create({}, PROTOCOL_VERSION + 6)
    await expect(call('echo')).rejects.toMatchObject({
      code: 'version',
      message: expect.stringMatching(new RegExp(`${PROTOCOL_VERSION + 6}.*${PROTOCOL_VERSION}`))
    })
  })

  it('says so when the helper is missing', async () => {
    create({ file: path.join(dir, 'missing.exe') })
    await expect(call('echo')).rejects.toMatchObject({ code: 'not-installed', message: 'computer use helper is not installed' })
  })

  it('stops the helper after the idle time', async () => {
    create({ idleMs: 100 })
    const { pid } = await call('echo')
    await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 5_000 })
    expect((await call('echo')).pid).not.toBe(pid)
  })

  it('ends the helper on dispose, rejects what is running and refuses new calls', async () => {
    create()
    const { pid } = await call('echo')
    const running = call('never')
    const rejected = expect(running).rejects.toMatchObject({ code: 'exited' })
    await new Promise(resolve => setTimeout(resolve, 20))
    await driver.dispose()
    await rejected
    await vi.waitFor(() => expect(alive(pid)).toBe(false))
    await expect(call('echo')).rejects.toMatchObject({ code: 'exited' })
  })
})

describe('desktopHelperPath', () => {
  it('depends on whether the app is packaged', () => {
    expect(desktopHelperPath({ packaged: true, resourcesPath: 'R', appPath: 'A' })).toBe(path.join('R', 'desktop-helper', 'meow-desktop.exe'))
    expect(desktopHelperPath({ packaged: false, resourcesPath: 'R', appPath: 'A' }))
      .toBe(path.join('A', 'out', 'desktop-helper', 'win32-x64', 'meow-desktop.exe'))
  })
})

describe('events', () => {
  it('passes on Esc and the end of the helper', async () => {
    create()
    const events: string[] = []
    driver.onEvent(event => events.push(event))
    expect(await call('escape')).toBe('ok')
    expect(events).toEqual(['escape'])
    await call('exit').catch(() => {})
    expect(events).toEqual(['escape', 'exited'])
  })

  it('keeps an idle helper during full control', async () => {
    create({ idleMs: 40 })
    const events: string[] = []
    driver.onEvent(event => events.push(event))
    await call('control.start')
    await new Promise(resolve => setTimeout(resolve, 150))
    expect(events).toEqual([])
    await call('control.stop')
    await vi.waitFor(() => expect(events).toEqual(['exited']))
  })
})
