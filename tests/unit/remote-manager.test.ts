import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentConfig } from '../../src/shared/types'
import type { RemoteStatus } from '../../src/shared/remote-types'
import { RemoteManager, TOKEN_REF, type RemoteAgentRuntime, type RemoteManagerDeps } from '../../src/main/remote/manager'
import type { RemoteLink } from '../../src/main/remote/config-file'
import { FakeRelay, TOKEN } from '../helpers/fake-relay'

const cleanup: (() => void)[] = []
afterEach(() => { for (const f of cleanup.splice(0)) f() })

async function setup(over: Partial<RemoteManagerDeps> & { linked?: boolean; noVault?: boolean } = {}) {
  const relay = new FakeRelay()
  const origin = await relay.listen()
  const agents: AgentConfig[] = [
    { id: 's1', name: 'Fix login', templateId: 'meow', cwd: 'C:\\code\\web-shop', kind: 'native' },
    { id: 's2', name: 'Private', templateId: 'meow', cwd: 'C:\\code\\diary', kind: 'native' }
  ]
  const disk: { link: RemoteLink | null } = {
    link: over.linked ? { origin, deviceId: 'd1', account: { name: 'Linh', email: 'linh@example.com' } } : null
  }
  const secrets = new Map<string, string>(over.linked ? [[TOKEN_REF, TOKEN]] : [])
  const statuses: RemoteStatus[] = []
  const logs: string[] = []
  const opened: string[] = []
  const runtime = {
    hasAgent: () => true, isRunning: () => false, getPendingPrompt: () => null, listQueued: () => [], getTodos: () => [],
    listTranscriptWindow: () => ({ items: [], hasMore: false })
  } as unknown as RemoteAgentRuntime
  const manager = new RemoteManager({
    config: { load: () => disk.link, save: l => { disk.link = l }, clear: () => { disk.link = null } },
    vault: { isAvailable: () => !over.noVault, saveSecret: (k, v) => void secrets.set(k, v), getSecret: k => secrets.get(k) ?? null, deleteSecret: k => void secrets.delete(k) },
    hello: { appVersion: '1.0.0', deviceName: 'PC-Home', platform: 'win32' },
    agents: () => agents,
    saveSwitch: (id, on) => { agents.find(a => a.id === id)!.remote = on || undefined },
    updatedAt: () => 7,
    bashAllowed: cwd => cwd.endsWith('diary'),
    runtime,
    respond: () => true,
    shrinkImage: () => null,
    openExternal: async url => { opened.push(url) },
    onStatus: s => statuses.push(s),
    log: m => logs.push(m),
    pollMs: 10,
    connection: { retryMs: () => 10 },
    ...over
  })
  cleanup.push(() => { manager.close(); relay.close() })
  const until = (check: () => void) => vi.waitFor(check, { timeout: 3000, interval: 5 })
  const online = () => until(() => expect(manager.status().state).toBe('online'))
  return { relay, origin, agents, disk, secrets, statuses, logs, opened, manager, until, online }
}

describe('linking', () => {
  it('links after the browser approved and the user confirmed the account', async () => {
    const { relay, origin, disk, secrets, statuses, opened, manager, until, online } = await setup()
    manager.start()
    const waiting = await manager.linkStart(origin)
    expect(waiting.pairing).toMatchObject({ step: 'waiting', code: 'ABCD-EFGH' })
    // From the address the user typed, not from the answer of the server.
    expect(opened).toEqual([`${origin}/pair?code=ABCD-EFGH`])
    expect(JSON.parse(relay.requests[0].body)).toEqual({ deviceName: 'PC-Home', platform: 'win32' })
    relay.approve()
    await until(() => expect(manager.status().pairing).toEqual({ step: 'confirm', account: { name: 'Linh', email: 'linh@example.com' }, host: new URL(origin).host }))
    expect(secrets.size).toBe(0)
    expect(relay.connections).toBe(0)
    manager.linkConfirm(true)
    await online()
    expect(secrets.get(TOKEN_REF)).toBe(TOKEN)
    expect(disk.link).toMatchObject({ origin, deviceId: 'd1' })
    expect(manager.status()).toMatchObject({ host: new URL(origin).host, account: { name: 'Linh' } })
    expect(JSON.stringify([statuses, disk])).not.toContain(TOKEN)
    await until(() => expect(relay.sessions()).toEqual([]))
  })

  it('stores nothing and tells the server when it is not the account of the user', async () => {
    const { relay, origin, disk, secrets, manager, until } = await setup()
    relay.approve()
    await manager.linkStart(origin)
    await until(() => expect(manager.status().pairing?.step).toBe('confirm'))
    expect(manager.linkConfirm(false)).toEqual({ state: 'unlinked', sessions: [], watching: {} })
    await until(() => expect(relay.revoked()).toBe(1))
    expect([disk.link, secrets.size]).toEqual([null, 0])
  })

  it.each(['denied', 'expired'])('ends with a message when the request was %s', async status => {
    const { relay, origin, manager, until } = await setup()
    relay.poll = () => ({ status: 200, body: { status } })
    await manager.linkStart(origin)
    await until(() => expect(manager.status()).toMatchObject({ state: 'unlinked', error: expect.stringMatching(/denied|expired/) }))
    expect(manager.status().pairing).toBeUndefined()
  })

  it('keeps polling through server errors', async () => {
    const { relay, origin, manager, until } = await setup()
    relay.poll = () => ({ status: 502, body: {} })
    await manager.linkStart(origin)
    await until(() => expect(relay.requests.length).toBeGreaterThan(3))
    expect(manager.status().pairing?.step).toBe('waiting')
    relay.approve()
    await until(() => expect(manager.status().pairing?.step).toBe('confirm'))
  })

  it('stops polling when cancelled', async () => {
    const { relay, origin, manager } = await setup()
    await manager.linkStart(origin)
    expect(manager.linkCancel().pairing).toBeUndefined()
    await new Promise(r => setTimeout(r, 30))
    const count = relay.requests.length
    await new Promise(r => setTimeout(r, 50))
    expect(relay.requests.length).toBe(count)
  })

  it('does not start without a safe place for the token, or with an unsafe address', async () => {
    const noVault = await setup({ noVault: true })
    expect((await noVault.manager.linkStart(noVault.origin)).error).toContain('securely')
    expect(noVault.relay.requests).toEqual([])
    const { manager } = await setup()
    expect((await manager.linkStart('http://meow.example.com')).error).toContain('https://')
  })

  it.each([[404, 'does not support'], [429, 'Too many attempts']])('explains status %i of the server', async (status, text) => {
    const { relay, origin, manager } = await setup()
    relay.start = () => ({ status, body: {} })
    expect((await manager.linkStart(origin)).error).toContain(text)
  })

  it('refuses a code it cannot show safely', async () => {
    const { relay, origin, opened, manager } = await setup()
    relay.start = () => ({ status: 200, body: { pairingId: 'p', secret: 's', code: 'x&next=//evil' } })
    expect((await manager.linkStart(origin)).error).toContain('does not support')
    expect(opened).toEqual([])
  })
})

describe('sessions', () => {
  it('lists only the sessions that are switched on, and forgets them when switched off', async () => {
    const { relay, manager, until, online } = await setup({ linked: true })
    manager.start()
    await online()
    await until(() => expect(relay.sessions()).toEqual([]))
    expect(manager.setSession('s1', true).sessions).toEqual([{ id: 's1', name: 'Fix login', project: 'web-shop' }])
    await until(() => expect(relay.sessions()).toEqual([{ id: 's1', name: 'Fix login', project: 'web-shop', model: null, mode: 'build', status: 'idle', updatedAt: 7 }]))
    manager.setSession('s1', false)
    await until(() => expect(relay.sessions()).toEqual([]))
    expect(await relay.call('session.open', 's1')).toMatchObject({ error: { code: 'NOT_SHARED' } })
    expect(JSON.stringify(relay.frames)).not.toMatch(/Private|diary|code\\\\/)
  })

  it('cannot be switched on without a link', async () => {
    const { agents, manager } = await setup()
    manager.start()
    manager.setSession('s1', true)
    expect(agents[0].remote).toBeUndefined()
  })

  it('counts the pages that watch a shared session', async () => {
    const { relay, manager, until, online } = await setup({ linked: true })
    manager.start()
    await online()
    manager.setSession('s1', true)
    relay.watch('s1', 's2')
    await until(() => expect(manager.status().watching).toEqual({ s1: 1 }))
  })

  it('gives the address of a shared session, and warns about a saved rule for bash', async () => {
    const { origin, manager } = await setup({ linked: true })
    manager.start()
    manager.setSession('s1', true)
    expect(manager.sessionInfo('s1')).toEqual({ link: `${origin}/remote/d1/s1`, bashAllowed: false })
    expect(manager.sessionInfo('s2')).toEqual({ link: null, bashAllowed: true })
  })
})

describe('ending the link', () => {
  it('unlinking here switches everything off and tells the server', async () => {
    const { relay, agents, disk, secrets, manager, online } = await setup({ linked: true })
    manager.start()
    await online()
    manager.setSession('s1', true)
    expect(await manager.unlink()).toEqual({ state: 'unlinked', sessions: [], watching: {} })
    expect(relay.revoked()).toBe(1)
    expect([agents[0].remote, disk.link, secrets.size]).toEqual([undefined, null, 0])
  })

  it('unlinking without a connection still works, and says what is left to do', async () => {
    const { relay, manager } = await setup({ linked: true })
    manager.start()
    relay.close()
    expect(await manager.unlink()).toMatchObject({ state: 'unlinked', error: expect.stringContaining('web app') })
  })

  it('being unlinked from the web switches everything off', async () => {
    const { relay, agents, disk, manager, until, online } = await setup({ linked: true })
    manager.start()
    await online()
    manager.setSession('s1', true)
    relay.drop(4401)
    await until(() => expect(manager.status()).toMatchObject({ state: 'unlinked', error: expect.stringContaining('unlinked') }))
    expect([agents[0].remote, disk.link]).toEqual([undefined, null])
  })

  it('switches old sessions off when the token cannot be read any more', async () => {
    const { agents, secrets, manager } = await setup({ linked: true })
    agents[0].remote = true
    secrets.clear()
    manager.start()
    expect(manager.status()).toMatchObject({ state: 'unlinked', sessions: [], error: expect.any(String) })
    expect(agents[0].remote).toBeUndefined()
  })
})

describe('connection', () => {
  it('comes back after an interruption with the sessions still on', async () => {
    const { relay, manager, until, online } = await setup({ linked: true })
    manager.start()
    await online()
    manager.setSession('s1', true)
    relay.drop()
    await until(() => expect(relay.connections).toBe(2))
    await until(() => expect(relay.sessions()).toHaveLength(1))
  })

  it('stays away when another copy took over, until the user reconnects', async () => {
    const { relay, manager, until, online } = await setup({ linked: true })
    manager.start()
    await online()
    relay.drop(4409)
    await until(() => expect(manager.status().state).toBe('replaced'))
    manager.resumed()
    await new Promise(r => setTimeout(r, 50))
    expect(relay.connections).toBe(1)
    manager.reconnect()
    await online()
  })
})

describe('images', () => {
  it('looks through older pages of the session, and stops at its start', async () => {
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(32)])
    const message = (id: string, dataUrl?: string) => ({ kind: 'message', message: { id, role: 'user', text: '', createdAt: 1, ...(dataUrl ? { images: [{ id: 'i', name: 'a.png', mimeType: 'image/png', size: 1, dataUrl }] } : {}) } })
    const pages: (string | undefined)[] = []
    const { relay, manager, online } = await setup({
      linked: true,
      runtime: {
        hasAgent: () => true, isRunning: () => false, getPendingPrompt: () => null, listQueued: () => [], getTodos: () => [],
        listTranscriptWindow: (_: string, opts?: { beforeId?: string }) => {
          pages.push(opts?.beforeId)
          return opts?.beforeId ? { items: [message('old', `data:image/png;base64,${png.toString('base64')}`)], hasMore: false } : { items: [message('new')], hasMore: true }
        }
      } as unknown as RemoteAgentRuntime
    })
    manager.start()
    await online()
    manager.setSession('s1', true)
    expect(await relay.call('session.image', 's1', { itemId: 'old', index: 0 })).toMatchObject({ result: { data: png.toString('base64') } })
    expect(pages).toEqual([undefined, 'new'])
    expect(await relay.call('session.image', 's1', { itemId: 'nowhere', index: 0 })).toMatchObject({ error: { code: 'BAD_REQUEST' } })
  })
})
