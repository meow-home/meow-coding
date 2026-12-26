import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MeowAgentManager } from '../../src/main/meow-agent-manager'
import { SnapshotStore } from '../../src/main/agent/snapshot'
import { SavedPermissions, type SavedPermission } from '../../src/main/agent/saved-permissions'
import { TruncationStore } from '../../src/main/agent/truncation'
import { CommandStore } from '../../src/main/agent/commands'
import { createDefaultTools } from '../../src/main/agent/tools/registry'
import type { LlmStreamPart } from '../../src/main/agent/llm'
import { AppDatabase } from '../../src/main/db/app-database'
import { createJsonStore } from '../../src/main/json-store'
import { WorkspaceStore } from '../../src/main/workspace-store'
import { RemoteConfigFile } from '../../src/main/remote/config-file'
import { RemoteManager, TOKEN_REF } from '../../src/main/remote/manager'
import { makeSessionStore } from '../helpers/session-store'
import { FakeRelay, TOKEN } from '../helpers/fake-relay'

const cleanup: (() => void | Promise<void>)[] = []
afterEach(async () => { for (const f of cleanup.splice(0)) await f() })
const until = (check: () => void) => vi.waitFor(check, { timeout: 5000, interval: 5 })

/** The app without Electron: real stores, the real agent and the real connection. There is no window at all. */
async function app(steps: (LlmStreamPart[] | Promise<void>)[][]) {
  const dir = mkdtempSync(path.join(tmpdir(), 'meow-remote-'))
  writeFileSync(path.join(dir, 'meow.json'), JSON.stringify({
    provider: { test: { apiKey: 'sk-test', models: ['test-model'] } }, model: 'test', maxContextTokens: 128000, maxOutputTokens: 32000
  }))
  const workspaces = new WorkspaceStore(createJsonStore(path.join(dir, 'workspaces.json')))
  const project = path.join(dir, 'web-shop')
  workspaces.add(project, 'Web shop')
  const add = (name: string) => workspaces.addAgent(project, { name, templateId: 'meow', cwd: project, kind: 'native' }).agents.at(-1)!.id
  const [shared, hidden] = [add('Fix login'), add('Private notes')]

  const saved: SavedPermission[] = []
  const agent = new MeowAgentManager({
    configPath: path.join(dir, 'meow.json'),
    store: makeSessionStore(),
    snapshots: new SnapshotStore(AppDatabase.memory()),
    savedPermissions: new SavedPermissions({ load: () => saved, save: next => { saved.splice(0, saved.length, ...next) } }),
    tools: createDefaultTools(),
    createLlm: () => ({
      async *stream() {
        for (const part of steps.shift() ?? [[{ kind: 'text', text: 'ok' }, { kind: 'finish' }]]) {
          if (part instanceof Promise) await part
          else yield* part
        }
      }
    }),
    truncation: new TruncationStore(path.join(dir, 'truncation')),
    commands: new CommandStore(path.join(dir, 'commands.json')),
    env: {} as NodeJS.ProcessEnv
  } as ConstructorParameters<typeof MeowAgentManager>[0])

  const relay = new FakeRelay()
  const origin = await relay.listen()
  const config = new RemoteConfigFile(path.join(dir, 'remote.json'))
  config.save({ origin, deviceId: 'd1', account: { name: 'Linh', email: 'linh@example.com' } })
  const secrets = new Map([[TOKEN_REF, TOKEN]])
  const remote = new RemoteManager({
    config,
    vault: { isAvailable: () => true, saveSecret: (k, v) => void secrets.set(k, v), getSecret: k => secrets.get(k) ?? null, deleteSecret: k => void secrets.delete(k) },
    hello: { appVersion: '1.0.0', deviceName: 'PC', platform: 'win32' },
    agents: () => workspaces.load().flatMap(w => w.agents),
    saveSwitch: (id, on) => { workspaces.updateAgent(project, id, { remote: on || undefined }) },
    updatedAt: () => 1,
    bashAllowed: cwd => agent.runsBashUnasked(cwd),
    runtime: agent,
    respond: (id, promptId, answer) => agent.respondPrompt(id, promptId, answer),
    shrinkImage: () => null,
    openExternal: async () => {},
    onStatus: () => {},
    log: () => {}
  })
  agent.setOnEvent(e => remote.onChatEvent(e))
  cleanup.push(async () => {
    remote.close()
    relay.close()
    await agent.dispose()
    rmSync(dir, { recursive: true, force: true })
  })
  remote.start()
  await until(() => expect(relay.sessions()).toEqual([]))
  remote.setSession(shared, true)
  await until(() => expect(relay.sessions()).toHaveLength(1))
  return { agent, relay, remote, saved, shared, hidden, project }
}

const ask: LlmStreamPart[] = [{ kind: 'tool-call', toolCallId: 'c1', toolName: 'websearch', toolInput: { query: 'q' } }, { kind: 'finish' }] as LlmStreamPart[]

describe('remote control against a relay', () => {
  it('works with a session of a project that was never opened: send, prompt, answer, switch off', async () => {
    const { agent, relay, remote, saved, shared, hidden, project } = await app([[ask]])
    expect(agent.hasAgent(shared)).toBe(false)
    relay.watch(shared)
    const opened = await relay.call('session.open', shared)
    expect(opened.result).toMatchObject({ session: { name: 'Fix login', project: 'web-shop', status: 'idle' }, seq: 0, transcript: { items: [], hasMore: false }, pendingPrompt: null })

    expect(await relay.call('session.send', shared, { clientId: 'c1', text: 'Search it' })).toMatchObject({ result: { accepted: true } })
    await until(() => expect(relay.sessions()![0].status).toBe('waiting'))
    const promptId = agent.getPendingPrompt(shared)!.promptId
    expect((await relay.call('session.open', shared)).result.pendingPrompt).toMatchObject({ promptId, kind: 'permission', call: { tool: 'websearch' } })
    expect(await relay.call('session.respond', shared, { promptId, allow: false, always: true })).toMatchObject({ error: { code: 'BAD_REQUEST' } })
    expect(await relay.call('session.respond', shared, { promptId, allow: false })).toMatchObject({ result: { ok: true } })
    expect(await relay.call('session.respond', shared, { promptId, allow: true })).toMatchObject({ error: { code: 'PROMPT_GONE' } })
    await until(() => expect(relay.sessions()![0].status).toBe('idle'))
    expect(saved).toEqual([])

    const events = relay.events(shared)
    expect(events.map(e => e.seq)).toEqual(events.map((_, i) => i + 1))
    const types = events.map(e => e.event.type)
    for (const type of ['user-message', 'prompt-request', 'prompt-resolved', 'tool-result', 'text-delta', 'done']) expect(types).toContain(type)
    expect(events.find(e => e.event.type === 'user-message')!.event).toMatchObject({ message: { text: 'Search it', via: 'remote' } })

    const state = (await relay.call('session.open', shared)).result
    expect(state.seq).toBe(relay.events(shared).at(-1)!.seq)
    expect(state.transcript.items.map((i: { kind: string }) => i.kind)).toContain('tool')

    expect(await relay.call('session.open', hidden)).toMatchObject({ error: { code: 'NOT_SHARED' } })
    remote.setSession(shared, false)
    expect(await relay.call('session.send', shared, { clientId: 'c2', text: 'x' })).toMatchObject({ error: { code: 'NOT_SHARED' } })
    const everything = JSON.stringify(relay.frames)
    expect(everything).not.toContain('Private notes')
    expect(everything).not.toContain(hidden)
    expect(everything).not.toContain(JSON.stringify(project).slice(1, -1))
  })

  it('shows what was already written to a page opened in the middle of an answer, without repeating it', async () => {
    let go!: () => void
    const pause = new Promise<void>(r => { go = r })
    const { relay, shared } = await app([[[{ kind: 'text', text: 'First half' }] as LlmStreamPart[], pause, [{ kind: 'text', text: ', second half' }, { kind: 'finish' }] as LlmStreamPart[]]])
    await relay.call('session.send', shared, { clientId: 'c1', text: 'Tell me' })
    relay.watch(shared)
    let state: any
    await vi.waitFor(async () => {
      state = (await relay.call('session.open', shared)).result
      expect(state.transcript.items.at(-1)).toMatchObject({ kind: 'message', message: { role: 'assistant', text: 'First half' } })
    }, { timeout: 5000 })
    expect(state.transcript.items.at(-1).message.id).toMatch(/^live:/)
    go()
    await until(() => expect(relay.events(shared).at(-1)?.event.type).toBe('done'))
    const later = relay.events(shared).filter(e => e.seq > state.seq && e.event.type === 'text-delta').map(e => (e.event as unknown as { delta: string }).delta)
    expect(later.join('')).toBe(', second half')
    const done = (await relay.call('session.open', shared)).result.transcript.items
    expect(done.filter((i: any) => i.message?.role === 'assistant').map((i: any) => i.message.text)).toEqual(['First half, second half'])
  })
})

describe('images', () => {
  it('sends a picture a reply shows and no other file', async () => {
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(32)])
    const { agent, relay, shared, project } = await app([[[{ kind: 'text', text: 'Here: ![screen](shot.png)' }, { kind: 'finish' }]]])
    mkdirSync(project, { recursive: true })
    writeFileSync(path.join(project, 'shot.png'), png)
    writeFileSync(path.join(project, 'private.png'), png)
    await relay.call('session.send', shared, { clientId: 'c1', text: 'show me' })
    await until(() => expect(agent.isRunning(shared)).toBe(false))
    await until(() => expect(JSON.stringify(agent.listTranscriptWindow(shared).items)).toContain('shot.png'))
    expect(await relay.call('session.image', shared, { src: 'shot.png' })).toMatchObject({ result: { mimeType: 'image/png', data: png.toString('base64') } })
    expect(await relay.call('session.image', shared, { src: 'private.png' })).toMatchObject({ error: { code: 'BAD_REQUEST' } })
  })
})
