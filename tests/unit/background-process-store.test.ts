import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { BackgroundProcessStore, type BgExitInfo } from '../../src/main/agent/background-process-store'

const dir = mkdtempSync(path.join(tmpdir(), 'meow-bg-'))

function makeStore(over: Partial<ConstructorParameters<typeof BackgroundProcessStore>[0]> = {}) {
  const exits: BgExitInfo[] = []
  const store = new BackgroundProcessStore({
    getSessionId: () => 'sess-1',
    onExit: (i) => exits.push(i),
    ...over
  })
  return { store, exits }
}

async function waitFor(fn: () => boolean, ms = 8000): Promise<void> {
  const start = Date.now()
  while (!fn()) {
    if (Date.now() - start > ms) throw new Error('timeout waiting for condition')
    await new Promise(r => setTimeout(r, 50))
  }
}

describe('BackgroundProcessStore', () => {
  it('captures output and advances the read offset', async () => {
    const { store } = makeStore()
    const r = store.start('a1', 'echo BG_MARKER', dir)
    expect('id' in r).toBe(true)
    const id = (r as { id: string }).id
    await waitFor(() => {
      const out = store.readNew(id)
      return 'text' in out && out.text.includes('BG_MARKER')
    })
  }, 20000)

  it('fires onExit with the captured sessionId and exit code', async () => {
    const { store, exits } = makeStore({ getSessionId: () => 'sess-42' })
    const r = store.start('a1', process.platform === 'win32' ? 'exit 2' : 'exit 2', dir) as { id: string }
    await waitFor(() => exits.length === 1)
    expect(exits[0].sessionId).toBe('sess-42')
    expect(exits[0].exitCode).toBe(2)
    expect(exits[0].id).toBe(r.id)
  }, 20000)

  it('enforces the per-agent limit', () => {
    const { store } = makeStore({ maxPerAgent: 2 })
    const cmd = process.platform === 'win32' ? 'ping -n 20 127.0.0.1' : 'sleep 20'
    store.start('a1', cmd, dir)
    store.start('a1', cmd, dir)
    const third = store.start('a1', cmd, dir)
    expect('error' in third).toBe(true)
    store.killAllForAgent('a1')
  })

  it('filters output lines by regex', async () => {
    const { store } = makeStore()
    const cmd = 'printf "alpha\\nbeta\\ngamma\\n"'
    const r = store.start('a1', cmd, dir) as { id: string }
    await waitFor(() => {
      const out = store.readNew(r.id, 'beta')
      return 'text' in out && out.text.includes('beta') && !out.text.includes('alpha')
    })
  }, 20000)

  it('trims the buffer and marks truncation', async () => {
    const { store } = makeStore({ maxBufferBytes: 40, maxBufferLines: 1000 })
    const cmd = `${process.execPath} -e "for(let i=1;i<=50;i++) console.log('LINE'+i)"`
    const r = store.start('a1', cmd, dir) as { id: string }
    await waitFor(() => {
      const out = store.readNew(r.id)
      return 'text' in out && out.text.includes('…truncated…')
    })
  }, 20000)

  it('unknown ids return errors', () => {
    const { store } = makeStore()
    expect('error' in store.readNew('nope')).toBe(true)
    expect('error' in store.kill('nope')).toBe(true)
  })

  it('stays readable across repeated reads after exit (not deleted on first read)', async () => {
    const { store, exits } = makeStore()
    const r = store.start('a1', 'echo BG_DONE', dir) as { id: string }
    await waitFor(() => exits.some(e => e.id === r.id))
    const first = store.readNew(r.id)
    expect('error' in first).toBe(false)
    expect('status' in first && first.status).toBe('exited')
    // A second read must not fail with "unknown id"; it returns no new text
    // but still reports the exited status until the TTL sweep removes it.
    const second = store.readNew(r.id)
    expect('error' in second).toBe(false)
    expect('text' in second && second.text).toBe('')
    expect('status' in second && second.status).toBe('exited')
  }, 20000)

  it('emits data and exit events and exposes inspect()', async () => {
    const { store } = makeStore()
    const chunks: string[] = []
    let exitedCode: number | null | undefined
    store.on('data', (e: { id: string; chunk: string }) => chunks.push(e.chunk))
    store.on('exit', (e: { id: string; exitCode: number | null }) => { exitedCode = e.exitCode })
    const r = store.start('a1', 'echo EV_MARKER', dir) as { id: string }
    await waitFor(() => chunks.join('').includes('EV_MARKER') && exitedCode !== undefined)
    expect(chunks.join('')).toContain('EV_MARKER')
    expect(exitedCode).toBe(0)
    const info = store.inspect(r.id)
    expect(info?.status).toBe('exited')
    expect(store.inspect('nope')).toBeUndefined()
  }, 20000)

  it('list(agentId) returns running and exited entries for that agent', async () => {
    const { store } = makeStore()
    const a = store.start('a1', 'echo L1', dir) as { id: string }
    store.start('a2', 'sleep 5', dir)
    await waitFor(() => store.inspect(a.id)?.status === 'exited')
    const list = store.list('a1')
    expect(list.length).toBe(1)
    expect(list[0].command).toBe('echo L1')
    expect(list[0].status).toBe('exited')
    expect(list[0].endedAt).toBeGreaterThanOrEqual(list[0].startedAt)
    expect(store.list('a2')[0].endedAt).toBeUndefined()
    store.killAllForAgent('a2')
  }, 20000)

  it('waitForNew resolves as soon as new output arrives', async () => {
    const { store } = makeStore()
    const { id } = store.start('a1', 'sleep 1 && echo LATE_MARKER && sleep 20', dir) as { id: string }
    store.readNew(id)
    const before = store.listenerCount('data')
    const started = Date.now()
    await store.waitForNew(id, 15000)
    expect(Date.now() - started).toBeLessThan(10000)
    await waitFor(() => {
      const r = store.readNew(id)
      return 'text' in r && r.text.includes('LATE_MARKER')
    })
    expect(store.listenerCount('data')).toBe(before)
    store.kill(id)
  }, 30000)

  it('waitForNew resolves on timeout and cleans up its listeners', async () => {
    const { store } = makeStore()
    const { id } = store.start('a1', 'sleep 20', dir) as { id: string }
    const before = { data: store.listenerCount('data'), exit: store.listenerCount('exit') }
    const started = Date.now()
    await store.waitForNew(id, 300)
    const elapsed = Date.now() - started
    expect(elapsed).toBeGreaterThanOrEqual(250)
    expect(elapsed).toBeLessThan(5000)
    expect(store.listenerCount('data')).toBe(before.data)
    expect(store.listenerCount('exit')).toBe(before.exit)
    store.kill(id)
  }, 20000)

  it('waitForNew resolves immediately on abort', async () => {
    const { store } = makeStore()
    const { id } = store.start('a1', 'sleep 20', dir) as { id: string }
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 100)
    const started = Date.now()
    await store.waitForNew(id, 15000, controller.signal)
    expect(Date.now() - started).toBeLessThan(5000)
    store.kill(id)
  }, 20000)

  it('waitForNew returns at once for an unknown id or an exited shell', async () => {
    const { store, exits } = makeStore()
    const started = Date.now()
    await store.waitForNew('deadbeef', 5000)
    const { id } = store.start('a1', 'exit 0', dir) as { id: string }
    await waitFor(() => exits.length === 1)
    await store.waitForNew(id, 5000)
    expect(Date.now() - started).toBeLessThan(4000)
  }, 20000)
})
