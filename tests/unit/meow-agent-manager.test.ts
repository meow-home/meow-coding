import { describe, expect, it, vi, beforeEach } from 'vitest'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import { MeowAgentManager } from '../../src/main/meow-agent-manager'
import type { MeowAgentManagerDeps } from '../../src/main/meow-agent-manager'
import { makeSessionStore } from '../helpers/session-store'
import { ModelsCatalog } from '../../src/main/models-catalog'
import { createDefaultTools } from '../../src/main/agent/tools/registry'
import { SnapshotStore } from '../../src/main/agent/snapshot'
import { AppDatabase } from '../../src/main/db/app-database'
import { TruncationStore } from '../../src/main/agent/truncation'
import { SubagentTranscriptStore } from '../../src/main/agent/subagent-transcript-store'
import { TaskHistoryStore } from '../../src/main/agent/task-history-store'
import { ToolImageStore } from '../../src/main/tool-images'
import { CommandStore } from '../../src/main/agent/commands'
import { SavedPermissions } from '../../src/main/agent/saved-permissions'
import type { SavedPermission } from '../../src/main/agent/saved-permissions'
import type { LlmClient, LlmStreamOptions, LlmStreamPart } from '../../src/main/agent/llm'
import { sessionAffinity } from '../../src/main/agent/llm'
import { DRAFT_SESSION_ID, type AgentConfig, type ChatEvent, type PromptResponse } from '../../src/shared/types'
import type { ToolDefinition } from '../../src/main/agent/tools/types'
import type { Vault } from '../../src/main/vault'
import { COMPACTION_MARKER } from '../../src/main/agent/compact'
import type { SessionRunner } from '../../src/main/agent/loop'

/** In-memory Vault stand-in so provider tests can exercise keyRef storage. */
class FakeVault implements Vault {
  private map = new Map<string, string>()
  isAvailable(): boolean { return true }
  saveSecret(ref: string, secret: string): void { this.map.set(ref, secret) }
  saveSecretObject(ref: string, secret: unknown): void { this.map.set(ref, JSON.stringify(secret)) }
  getSecret(ref: string): string | null { return this.map.get(ref) ?? null }
  getSecretObject<T>(ref: string): T | null {
    const raw = this.getSecret(ref)
    return raw === null ? null : JSON.parse(raw) as T
  }
  hasSecret(ref: string): boolean { return this.map.has(ref) }
  deleteSecret(ref: string): void { this.map.delete(ref) }
  mask(secret: string): string { return secret.length <= 8 ? '••••' : `${secret.slice(0, 4)}…${secret.slice(-4)}` }
}

const MEOW_AGENT: AgentConfig = {
  id: 'a1', name: 'meow', templateId: 'meow', cwd: '/proj', kind: 'native'
}
const PTY_AGENT: AgentConfig = {
  id: 'a2', name: 'opencode', templateId: 'opencode', cwd: '/proj'
}

interface StubLlmOptions {
  hangUntilAbort?: boolean
  // Hangs only the subagent's stream (cheap-model) until its signal aborts, so
  // a background subagent can be observed still running after the parent turn.
  hangSubagentUntilAbort?: boolean
  partsQueue?: LlmStreamPart[][]
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(r => { resolve = r })
  return { promise, resolve }
}

export interface StubConnections {
  getChatEndpoint: (accountId: string) => { baseUrl: string; apiKey: string } | null
  getActiveCodexModels?: () => Promise<import('../../src/shared/types').ModelRef[]>
  getCodexVariantOptions?: (accountId: string, model: string, selectedVariant: string | undefined) => Promise<Record<string, Record<string, unknown>> | undefined>
}

async function makeManager(opts: StubLlmOptions & {
  configPath?: string
  catalog?: ModelsCatalog
  connections?: StubConnections
  tools?: ToolDefinition[]
  prices?: Record<string, { input?: number; output?: number }>
  onPromptStateChange?: (agentId: string, pending: boolean) => void
  onAgentAvailable?: (agentId: string) => void
  onUserMessage?: (agentId: string, message: { text: string; displayText?: string }) => void
  notify?: { notify: (opts: { title: string; body: string; agentId?: string; onActivate?: () => void }) => void }
  notifications?: { needsInput?: boolean; onDone?: boolean }
  vault?: Vault
  subagents?: SubagentTranscriptStore
  taskHistory?: TaskHistoryStore
  toolImages?: ToolImageStore
  computer?: MeowAgentManagerDeps['computer']
} = {}) {
  const cfgDir = mkdtempSync(path.join(tmpdir(), 'meow-mgr-cfg-'))
  const defaultCfg = path.join(cfgDir, 'meow.json')
  if (!opts.configPath) {
    writeFileSync(defaultCfg, JSON.stringify({
      provider: { test: { apiKey: 'sk-test', models: ['test-model'] } },
      model: 'test',
      maxContextTokens: 128000,
      maxOutputTokens: 32000
    }))
  }
  const store = makeSessionStore()
  const snapshots = new SnapshotStore(AppDatabase.memory())
  const permEntries: SavedPermission[] = []
  const savedPermissions = new SavedPermissions({
    load: () => permEntries,
    save: (next) => permEntries.splice(0, permEntries.length, ...next)
  })
  const events: ChatEvent[] = []
  const llmCalls: string[][] = []
  const llmSystems: string[] = []
  const llmMessages: Array<{ role: string; content: unknown }>[] = []
  const llmVariants: Array<Record<string, unknown> | undefined> = []
  const llmModels: string[] = []
  const llmOutputCaps: Array<number | undefined> = []
  const llmAffinities: Array<string | undefined> = []
  const hangState = { resolved: 0 }
  let onRetryCaptured: ((info: { attempt: number; maxAttempts: number; delayMs: number; unbounded?: boolean }) => void) | undefined
  let llmClient: LlmClient
  const createLlm = vi.fn((_provider?: unknown, _apiKey?: unknown, _baseUrl?: unknown, _opts?: { onRetry?: (info: { attempt: number; maxAttempts: number; delayMs: number; unbounded?: boolean }) => void }): LlmClient => {
    onRetryCaptured = _opts?.onRetry
    llmClient = {
      async *stream(request: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
        llmCalls.push((request.tools ?? []).map(t => t.name))
        llmSystems.push(request.system)
        llmMessages.push(request.messages as { role: string; content: unknown }[])
        llmVariants.push(request.variantOptions)
        llmModels.push(request.model)
        llmOutputCaps.push(request.maxOutputTokens)
        llmAffinities.push(request.affinity)
        if (opts.hangUntilAbort) {
          await new Promise<void>(resolve => {
            if (request.signal?.aborted) return resolve()
            request.signal?.addEventListener('abort', () => resolve(), { once: true })
          })
          yield { kind: 'finish' }
          return
        }
        if (opts.hangSubagentUntilAbort && request.model === 'cheap-model') {
          yield { kind: 'text', text: 'background answer' }
          await new Promise<void>(resolve => {
            if (request.signal?.aborted) { hangState.resolved++; return resolve() }
            request.signal?.addEventListener('abort', () => { hangState.resolved++; resolve() }, { once: true })
          })
          yield { kind: 'finish' }
          return
        }
        const parts = (opts.partsQueue ?? []).shift() ??
          [{ kind: 'text', text: 'hi' }, { kind: 'finish' }]
        for (const p of parts) yield p
      }
    }
    return llmClient
  })
  const connections = opts.connections
  const manager = new MeowAgentManager({
    configPath: opts.configPath ?? defaultCfg,
    store,
    snapshots,
    savedPermissions,
    tools: opts.tools ? new Map(opts.tools.map(t => [t.name, t])) : createDefaultTools(),
    createLlm,
    catalog: opts.catalog,
    truncation: new TruncationStore(path.join(cfgDir, 'truncation')),
    commands: new CommandStore(path.join(cfgDir, 'commands.json')),
    prices: opts.prices ?? { 'test/test-model': { input: 1, output: 2 } },
    connections,
    onPromptStateChange: opts.onPromptStateChange,
    onAgentAvailable: opts.onAgentAvailable,
    onUserMessage: opts.onUserMessage as never,
    notify: opts.notify as never,
    notifications: opts.notifications as never,
    vault: opts.vault,
    subagents: opts.subagents,
    taskHistory: opts.taskHistory,
    toolImages: opts.toolImages,
    computer: opts.computer,
    env: { ANTHROPIC_API_KEY: 'sk-test' } as NodeJS.ProcessEnv
  })
  manager.setOnEvent(e => events.push(e))
  await manager.init([{ ...MEOW_AGENT }, { ...PTY_AGENT }])
  return { manager, store, events, createLlm, savedPermissions, llmCalls, llmSystems, llmMessages, llmVariants, llmModels, llmOutputCaps, llmAffinities, hangState, onRetryCaptured, snapshots }
}

describe('MeowAgentManager', () => {
  it('registers native agents and ignores pty agents', async () => {
    const { manager } = await makeManager()
    expect(manager.isNative('a1')).toBe(true)
    expect(manager.isNative('a2')).toBe(false)
  })

  it('tracks and restores background state per agent', async () => {
    const { manager } = await makeManager()
    expect(manager.isBackground('a1')).toBe(false)
    manager.setBackground('a1', true)
    expect(manager.isBackground('a1')).toBe(true)
    manager.setBackground('a1', false)
    expect(manager.isBackground('a1')).toBe(false)
  })

  it('seeds background state from the stored agent config on register', async () => {
    const { manager } = await makeManager()
    manager.addAgent({ ...MEOW_AGENT, id: 'a9', background: true })
    expect(manager.isBackground('a9')).toBe(true)
  })

  it('send appends the user message and emits events', async () => {
    const { manager, store, events } = await makeManager()
    await manager.send('a1', 'hello')
    const messages = manager.listMessages('a1')
    expect(messages.map(m => m.role)).toEqual(['user', 'assistant'])
    expect(messages[0].text).toBe('hello')
    expect(events.some(e => e.type === 'text-delta')).toBe(true)
    expect(events.some(e => e.type === 'done' && e.reason === 'complete')).toBe(true)
    expect(manager.isRunning('a1')).toBe(false)
  })

  it('forks the active session to a new agent at a streamed answer', async () => {
    const { manager, events } = await makeManager()
    await manager.send('a1', 'hello')
    await manager.send('a1', 'second')
    const stored = events.flatMap(e => (e.type === 'assistant-stored' ? [e.messageId] : []))
    expect(stored).toHaveLength(2)

    expect(manager.forkSession('a1', 'f1', stored[0])).toBe(true)
    await manager.ensureAgent({ ...MEOW_AGENT, id: 'f1' })
    expect(manager.listMessages('f1').map(m => m.id)).toEqual(manager.listMessages('a1').slice(0, 2).map(m => m.id))

    await manager.send('f1', 'another way')
    expect(manager.listMessages('f1').filter(m => m.role === 'user').map(m => m.text)).toEqual(['hello', 'another way'])
    expect(manager.listMessages('a1').filter(m => m.role === 'user').map(m => m.text)).toEqual(['hello', 'second'])
    expect(manager.forkSession('a1', 'f2', 'missing')).toBe(false)
  })

  it('invokes onUserMessage for each user message (drives session auto-naming)', async () => {
    const seen: Array<{ agentId: string; text: string; displayText?: string }> = []
    const { manager } = await makeManager({
      onUserMessage: (agentId, m) => seen.push({ agentId, text: m.text, displayText: m.displayText })
    })
    await manager.send('a1', 'Fix the login bug')
    expect(seen).toHaveLength(1)
    expect(seen[0].agentId).toBe('a1')
    expect(seen[0].displayText ?? seen[0].text).toBe('Fix the login bug')
  })

  it('emits turn-started when a turn begins, including queued drains', async () => {
    const { manager, events } = await makeManager({ hangUntilAbort: true })
    const first = manager.send('a1', 'first')
    await new Promise(r => setTimeout(r, 20))
    expect(events.some(e => e.type === 'turn-started' && e.agentId === 'a1')).toBe(true)
    // Queue a second message; when the first is stopped the queue drains into a
    // new turn that also signals turn-started so the UI can restore Stop.
    void manager.send('a1', 'second')
    manager.stop('a1')
    await new Promise(r => setTimeout(r, 30))
    const started = events.filter(e => e.type === 'turn-started')
    expect(started.length).toBeGreaterThanOrEqual(2)
    expect(manager.isRunning('a1')).toBe(true)
    manager.stop('a1')
    await first
  })

  it('stopAndDrain appends an aborted tool result before the next queued user message', async () => {
    // Tool that hangs until the turn is aborted, then settles like bash does
    // (process-tree kill takes a few ms) so its result is appended late.
    const hangTool: ToolDefinition = {
      name: 'hangtool',
      description: 'hangs until aborted',
      schema: { type: 'object' },
      run: async (_input, ctx) => {
        await new Promise<void>(resolve => {
          if (ctx.signal?.aborted) return resolve()
          ctx.signal?.addEventListener('abort', () => setTimeout(resolve, 40), { once: true })
        })
        return { error: 'hangtool: aborted by user' }
      }
    }
    const cfgDir = mkdtempSync(path.join(tmpdir(), 'meow-mgr-race-'))
    const cfgPath = path.join(cfgDir, 'meow.json')
    writeFileSync(cfgPath, JSON.stringify({
      provider: { test: { apiKey: 'sk-test', models: ['test-model'] } },
      model: 'test',
      permission: { hangtool: 'allow' }
    }))
    const { manager } = await makeManager({
      configPath: cfgPath,
      tools: [hangTool],
      partsQueue: [
        [{ kind: 'tool-call', toolCallId: 'tc1', toolName: 'hangtool', toolInput: {} }, { kind: 'finish' }],
        [{ kind: 'text', text: 'second reply' }, { kind: 'finish' }]
      ]
    })
    const first = manager.send('a1', 'first')
    await new Promise(r => setTimeout(r, 30)) // turn 1 is now hanging inside hangtool
    void manager.send('a1', 'second') // queued while running
    await manager.stopAndDrain('a1')
    await first

    const roles = manager.listTranscript('a1').map(t => t.kind === 'message' ? t.message.role : 'tool')
    const userIdx = roles.map((r, i) => r === 'user' ? i : -1).filter(i => i >= 0)
    const toolIdx = roles.map((r, i) => r === 'tool' ? i : -1).filter(i => i >= 0)
    expect(userIdx).toHaveLength(2)
    expect(toolIdx).toHaveLength(1)
    // The aborted tool result must land before the queued user message — an
    // orphan tool item after it breaks every subsequent LLM request (400).
    expect(toolIdx[0]).toBeLessThan(userIdx[1])
  })

  it('stores a sub-agent feed so the pane keeps it after a remount', async () => {
    const subagents = new SubagentTranscriptStore(AppDatabase.memory())
    const { manager, events } = await makeManager({
      subagents,
      partsQueue: [
        [
          { kind: 'tool-call', toolCallId: 'tc1', toolName: 'task', toolInput: { description: 'Check the build', prompt: 'run the build' } },
          { kind: 'finish' }
        ],
        // The sub-agent's own turn.
        [{ kind: 'text', text: 'build is green' }, { kind: 'finish' }],
        [{ kind: 'text', text: 'done' }, { kind: 'finish' }]
      ]
    })
    await manager.send('a1', 'please check')

    const started = events.find(e => e.type === 'subagent-event' && e.sub === 'start')
    expect(started).toBeDefined()
    const taskId = (started as Extract<ChatEvent, { type: 'subagent-event' }>).taskId
    const record = manager.getSubagent('a1', taskId)
    expect(record).toBeDefined()
    // The title the model gave the sub-agent, and its whole feed (prompt,
    // streamed text) — not just the last event.
    expect(record!.description).toBe('Check the build')
    const parts = record!.parts ?? []
    expect(parts.some(part => part.kind === 'user' && part.text === 'run the build')).toBe(true)
    expect(parts.some(part => part.kind === 'text' && part.text.includes('build is green'))).toBe(true)

    const listed = manager.listSubagents('a1')
    expect(listed.map(row => row.taskId)).toContain(taskId)
    expect(listed.find(row => row.taskId === taskId)!.description).toBe('Check the build')
  })

  it('send() stores images on the user message', async () => {
    const { manager } = await makeManager()
    const img = { id: 'i1', name: 'a.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,AAA', size: 3 }
    await manager.send('a1', 'look at this', [img])
    const messages = manager.listMessages('a1')
    expect(messages[0].text).toBe('look at this')
    expect(messages[0].images).toEqual([img])
  })

  it('listTranscript returns the full transcript including tool steps', async () => {
    const { manager } = await makeManager({
      partsQueue: [
        [
          { kind: 'text', text: 'reading...' },
          { kind: 'tool-call', toolCallId: 'tc1', toolName: 'read', toolInput: { file_path: 'x' } },
          { kind: 'finish' }
        ],
        [{ kind: 'text', text: 'done' }, { kind: 'finish' }]
      ]
    })
    manager.newSession('a1')
    await manager.send('a1', 'read x')
    const transcript = manager.listTranscript('a1')
    const kinds = transcript.map(t => t.kind)
    expect(kinds).toEqual(['message', 'message', 'tool', 'message'])
    const toolItem = transcript.find(t => t.kind === 'tool')
    expect(toolItem && toolItem.kind === 'tool' ? toolItem.tool.tool : '').toBe('read')
  })

  it('emits an error when no api key is configured', async () => {
    const { manager, events } = await makeManager()
    manager.newSession('a1')
    // rebuild manager without key
    const tmpDir = mkdtempSync(path.join(tmpdir(), 'meow-mgr-err-'))
    const store = makeSessionStore()
    const snapshots = new SnapshotStore(AppDatabase.memory())
    const permEntries: SavedPermission[] = []
    const savedPermissions = new SavedPermissions({ load: () => permEntries, save: (n) => permEntries.splice(0, permEntries.length, ...n) })
    const evts: ChatEvent[] = []
    const m2 = new MeowAgentManager({
      configPath: '/nonexistent/meow.json',
      store,
      snapshots,
      savedPermissions,
      tools: createDefaultTools(),
      createLlm: () => ({ async *stream() { yield { kind: 'finish' } } }),
      truncation: new TruncationStore(path.join(tmpDir, 'truncation2')),
      env: {}
    })
    m2.setOnEvent(e => evts.push(e))
    await m2.init([{ ...MEOW_AGENT }])
    await m2.send('a1', 'hi')
    rmSync(tmpDir, { recursive: true, force: true })
    expect(evts.some(e => e.type === 'error')).toBe(true)
    expect((evts.find(e => e.type === 'error') as Extract<ChatEvent, { type: 'error' }>).message).toContain('[meow]')
  })

  it('stop aborts a running turn and emits done stopped', async () => {
    const { manager, events } = await makeManager({ hangUntilAbort: true })
    const sendPromise = manager.send('a1', 'go')
    await new Promise(r => setTimeout(r, 20))
    expect(manager.isRunning('a1')).toBe(true)
    manager.stop('a1')
    await sendPromise
    expect(events.some(e => e.type === 'done' && e.reason === 'stopped')).toBe(true)
    expect(manager.isRunning('a1')).toBe(false)
  })

  it('persists a turn error to the transcript and marks it retryable', async () => {
    const { manager, events } = await makeManager({
      partsQueue: [
        [{ kind: 'text', text: 'partial answer' }, { kind: 'error', error: 'API Error: 500' }]
      ]
    })
    await manager.send('a1', 'do the thing')
    const errorEvent = events.find(e => e.type === 'error') as Extract<ChatEvent, { type: 'error' }> | undefined
    expect(errorEvent?.message).toContain('API Error: 500')
    expect(errorEvent?.retryable).toBe(true)
    const errorItem = manager.listTranscript('a1').find(i => i.kind === 'error')
    expect(errorItem && errorItem.kind === 'error' ? errorItem.error.message : '').toContain('API Error: 500')
    expect(errorItem && errorItem.kind === 'error' ? errorItem.error.id : '').toBe(errorEvent?.errorId)
  })

  it('retryTurn drops the error card and resumes the turn with a continuation prompt', async () => {
    const { manager, events, llmMessages } = await makeManager({
      partsQueue: [
        [{ kind: 'text', text: 'partial answer' }, { kind: 'error', error: 'API Error: 500' }],
        [{ kind: 'text', text: 'finished' }, { kind: 'finish' }]
      ]
    })
    await manager.send('a1', 'do the thing')
    const errorEvent = events.find(e => e.type === 'error') as Extract<ChatEvent, { type: 'error' }>
    expect(manager.listTranscript('a1').some(i => i.kind === 'error')).toBe(true)

    await manager.retryTurn('a1', errorEvent.errorId!)

    expect(manager.listTranscript('a1').some(i => i.kind === 'error')).toBe(false)
    expect(events.some(e => e.type === 'error-removed' && e.errorId === errorEvent.errorId)).toBe(true)
    // The retry instruction is a system-reminder, so it never renders as a user bubble.
    const lastTurn = llmMessages[llmMessages.length - 1]
    const lastUser = [...lastTurn].reverse().find(m => m.role === 'user')
    expect(String(lastUser?.content)).toContain('<system-reminder>')
    expect(String(lastUser?.content)).toContain('Continue')
    // The retry instruction is persisted like CONTINUE_TRUNCATED_PROMPT, but it
    // starts with <system-reminder> so the renderer never shows it as a bubble.
    const userTexts = manager.listMessages('a1').filter(m => m.role === 'user').map(m => m.text)
    expect(userTexts).toHaveLength(2)
    expect(userTexts[1].startsWith('<system-reminder>')).toBe(true)
  })

  it('retryTurn is a no-op while a turn is already running', async () => {
    const { manager, events } = await makeManager({ hangUntilAbort: true })
    const sendPromise = manager.send('a1', 'first')
    await new Promise(r => setTimeout(r, 20))
    await manager.retryTurn('a1', 'missing')
    expect(events.some(e => e.type === 'error-removed')).toBe(false)
    manager.stop('a1')
    await sendPromise
  })

  it('queues messages sent while a turn is running and drains them serially', async () => {
    const { manager, events } = await makeManager({
      partsQueue: [
        [
          { kind: 'tool-call', toolCallId: 'tc1', toolName: 'websearch', toolInput: { query: 'q' } },
          { kind: 'finish' }
        ],
        [{ kind: 'text', text: 'r1' }, { kind: 'finish' }],
        [{ kind: 'text', text: 'r2' }, { kind: 'finish' }]
      ]
    })
    manager.newSession('a1')
    const sendPromise = manager.send('a1', 'first')
    // Wait for the first turn to block on a permission prompt.
    await new Promise<void>(resolve => {
      const t = setInterval(() => {
        if (events.some(e => e.type === 'prompt-request')) {
          clearInterval(t)
          resolve()
        }
      }, 5)
    })
    expect(manager.isRunning('a1')).toBe(true)
    await manager.send('a1', 'second')
    await manager.send('a1', 'third')
    const q = manager.listQueued('a1')
    expect(q.map(m => m.text)).toEqual(['second', 'third'])
    expect(events.some(e => e.type === 'queue-updated' && e.queue.length === 2)).toBe(true)
    // Allow the permission prompt → first turn completes → queue drains serially.
    await manager.respondPrompt('a1', events.find(e => e.type === 'prompt-request')!.promptId, { allow: true })
    await sendPromise
    expect(manager.listQueued('a1')).toEqual([])
    const msgs = manager.listMessages('a1').filter(m => m.role === 'user').map(m => m.text)
    expect(msgs).toContain('second')
    expect(msgs).toContain('third')
  })

  it('marks remote messages, sent directly, steered into the running turn or drained from the queue', async () => {
    const call = (id: string) => [{ kind: 'tool-call' as const, toolCallId: id, toolName: 'websearch', toolInput: { query: 'q' } }, { kind: 'finish' as const }]
    const text = [{ kind: 'text' as const, text: 'ok' }, { kind: 'finish' as const }]
    const { manager, events } = await makeManager({ partsQueue: [call('t1'), text, text, text] })
    manager.newSession('a1')
    const turn = manager.send('a1', 'direct', undefined, undefined, 'remote')
    const prompt = await vi.waitFor(() => {
      const info = manager.getPendingPrompt('a1')
      expect(info).not.toBeNull()
      return info!
    })
    await manager.send('a1', 'steered', undefined, undefined, 'remote')
    await manager.send('a1', 'local')
    expect(manager.listQueued('a1').map(q => q.via)).toEqual(['remote', undefined])
    manager.respondPrompt('a1', prompt.promptId, { allow: true })
    await turn
    const users = manager.listMessages('a1').filter(m => m.role === 'user')
    expect(users.map(m => [m.text, m.via])).toEqual([['direct', 'remote'], ['steered', 'remote'], ['local', undefined]])
    expect(events.flatMap(e => e.type === 'user-message' ? [e.message.via] : [])).toEqual(['remote', 'remote', undefined])
  })

  it('keeps the remote mark of a queued message that starts its own turn', async () => {
    const { manager } = await makeManager({ hangUntilAbort: true })
    const turn = manager.send('a1', 'first')
    await vi.waitFor(() => expect(manager.isRunning('a1')).toBe(true))
    await manager.send('a1', 'next', undefined, undefined, 'remote')
    const next = manager.sendQueuedNow('a1', manager.listQueued('a1')[0].id)
    await vi.waitFor(() => expect(manager.listMessages('a1').find(m => m.text === 'next')?.via).toBe('remote'))
    manager.stop('a1')
    await Promise.all([turn, next])
  })

  it('removeQueued and editQueued update the queue', async () => {
    const { manager, events } = await makeManager({ hangUntilAbort: true })
    const sendPromise = manager.send('a1', 'first')
    await new Promise(r => setTimeout(r, 20))
    await manager.send('a1', 'second')
    const q = manager.listQueued('a1')
    const second = q[0]
    manager.editQueued('a1', second.id, 'second-edited')
    expect(manager.listQueued('a1')[0].text).toBe('second-edited')
    manager.removeQueued('a1', second.id)
    expect(manager.listQueued('a1')).toEqual([])
    expect(events.some(e => e.type === 'queue-updated')).toBe(true)
    // Clear the queue so stop doesn't drain into a hanging turn.
    manager.stop('a1')
    await sendPromise
  })

  it('rejects queuing more than 5 messages', async () => {
    const { manager, events } = await makeManager({ hangUntilAbort: true })
    const sendPromise = manager.send('a1', 'first')
    await new Promise(r => setTimeout(r, 20))
    for (let i = 0; i < 6; i++) await manager.send('a1', `msg ${i}`)
    expect(manager.listQueued('a1')).toHaveLength(5)
    expect(events.some(e => e.type === 'error')).toBe(true)
    // Clear the queue so stop doesn't drain into a hanging turn.
    for (const m of manager.listQueued('a1')) manager.removeQueued('a1', m.id)
    manager.stop('a1')
    await sendPromise
  })

  it('respondPrompt allow lets a permission-ask tool run', async () => {
    const prevKey = process.env.TAVILY_API_KEY
    delete process.env.TAVILY_API_KEY
    try {
      const { manager: m2, events: evts } = await makeManager({
        partsQueue: [
          [
            { kind: 'tool-call', toolCallId: 'tc1', toolName: 'websearch', toolInput: { query: 'meow' } },
            { kind: 'finish' }
          ],
          [{ kind: 'text', text: 'ok' }, { kind: 'finish' }]
        ]
      })
      m2.newSession('a1')
      const sendPromise = m2.send('a1', 'search web')
      // wait for prompt-request, then allow
      await new Promise<void>(resolve => {
        const t = setInterval(() => {
          const p = evts.find(e => e.type === 'prompt-request') as Extract<ChatEvent, { type: 'prompt-request' }> | undefined
          if (p) {
            clearInterval(t)
            m2.respondPrompt('a1', p.promptId, { allow: true } satisfies PromptResponse)
            resolve()
          }
        }, 5)
      })
      await sendPromise
      const result = evts.find(e => e.type === 'tool-result') as Extract<ChatEvent, { type: 'tool-result' }>
      expect(result).toBeDefined()
      expect(result.call.permission).toBe('allowed')
      expect(result.call.error).toMatch(/TAVILY_API_KEY/)
    } finally {
      if (prevKey !== undefined) process.env.TAVILY_API_KEY = prevKey
    }
  })

  it('getPendingPrompt returns the in-flight permission prompt so a remounted panel can restore it', async () => {
    const { manager, events } = await makeManager({
      partsQueue: [
        [
          { kind: 'tool-call', toolCallId: 'tc1', toolName: 'websearch', toolInput: { query: 'meow' } },
          { kind: 'finish' }
        ],
        [{ kind: 'text', text: 'ok' }, { kind: 'finish' }]
      ]
    })
    manager.newSession('a1')
    const sendPromise = manager.send('a1', 'search web')
    // Wait for the permission prompt to be raised, then assert it's queryable.
    await new Promise<void>(resolve => {
      const t = setInterval(() => {
        const p = events.find(e => e.type === 'prompt-request') as Extract<ChatEvent, { type: 'prompt-request' }> | undefined
        if (p) {
          clearInterval(t)
          const info = manager.getPendingPrompt('a1')
          expect(info).not.toBeNull()
          expect(info!.promptId).toBe(p.promptId)
          expect(info!.kind).toBe('permission')
          expect(info!.call?.tool).toBe('websearch')
          // Resolve so the turn can finish and the test doesn't hang.
          manager.respondPrompt('a1', p.promptId, { allow: true } satisfies PromptResponse)
          resolve()
        }
      }, 5)
    })
    await sendPromise
    // After resolution the prompt is no longer pending.
    expect(manager.getPendingPrompt('a1')).toBeNull()
  })

  it('getPendingPrompt returns the access card of a sub-agent, and Always saves nothing for it', async () => {
    const access = { reason: 'r', apps: [{ id: 'a', name: 'A', tier: 'full' as const }] }
    let answer: boolean | undefined
    const tool: ToolDefinition = {
      name: 'computer_request_access', description: 'x', schema: z.object({}),
      run: async (_input, ctx) => {
        answer = await ctx.askComputerAccess!(access)
        return { output: 'x' }
      }
    }
    const call = (toolName: string, toolInput: Record<string, unknown>) =>
      [{ kind: 'tool-call' as const, toolCallId: toolName, toolName, toolInput }, { kind: 'finish' as const }]
    const text = [{ kind: 'text' as const, text: 'ok' }, { kind: 'finish' as const }]
    const { manager, savedPermissions } = await makeManager({
      computer: { tools: () => [tool], state: () => ({ apps: [] }) },
      partsQueue: [call('task', { description: 'd', prompt: 'p' }), call(tool.name, {}), text, text]
    })
    const save = vi.spyOn(savedPermissions, 'save')
    manager.newSession('a1')
    const turn = manager.send('a1', 'go')
    const info = await vi.waitFor(() => {
      const pending = manager.getPendingPrompt('a1')
      expect(pending).toMatchObject({ kind: 'computer-access', access })
      return pending!
    })
    manager.respondPrompt('a1', info.promptId, { allow: true, always: true })
    await turn
    expect(answer).toBe(true)
    expect(save).not.toHaveBeenCalled()
  })

  it('emits onPromptStateChange and listPendingPrompts while an agent waits on input', async () => {
    const states: Array<{ agentId: string; pending: boolean }> = []
    const { manager, events } = await makeManager({
      partsQueue: [
        [
          { kind: 'tool-call', toolCallId: 'tc1', toolName: 'websearch', toolInput: { query: 'meow' } },
          { kind: 'finish' }
        ],
        [{ kind: 'text', text: 'ok' }, { kind: 'finish' }]
      ],
      onPromptStateChange: (agentId, pending) => states.push({ agentId, pending })
    })
    manager.newSession('a1')
    expect(manager.listPendingPrompts()).toEqual([])
    const sendPromise = manager.send('a1', 'search web')
    // Wait for the permission prompt, then assert the pending state + list.
    await new Promise<void>(resolve => {
      const t = setInterval(() => {
        const p = events.find(e => e.type === 'prompt-request') as Extract<ChatEvent, { type: 'prompt-request' }> | undefined
        if (!p) return
        clearInterval(t)
        expect(states.some(s => s.agentId === 'a1' && s.pending)).toBe(true)
        expect(manager.listPendingPrompts()).toEqual([{ agentId: 'a1' }])
        manager.respondPrompt('a1', p.promptId, { allow: true } satisfies PromptResponse)
        resolve()
      }, 5)
    })
    await sendPromise
    expect(manager.listPendingPrompts()).toEqual([])
    expect(states.some(s => s.agentId === 'a1' && !s.pending)).toBe(true)
  })

  describe('prompt-resolved', () => {
    async function asking() {
      const made = await makeManager({
        partsQueue: [
          [{ kind: 'tool-call', toolCallId: 'tc1', toolName: 'websearch', toolInput: { query: 'q' } }, { kind: 'finish' }],
          [{ kind: 'text', text: 'ok' }, { kind: 'finish' }]
        ]
      })
      made.manager.newSession('a1')
      const turn = made.manager.send('a1', 'go')
      const promptId = await vi.waitFor(() => {
        const info = made.manager.getPendingPrompt('a1')
        expect(info).not.toBeNull()
        return info!.promptId
      })
      const resolved = () => made.events.filter(e => e.type === 'prompt-resolved')
      return { ...made, turn, promptId, resolved }
    }

    it('is emitted once on an answer, and only the first answer counts', async () => {
      const { manager, turn, promptId, resolved } = await asking()
      expect(manager.respondPrompt('a1', 'nope', { allow: true })).toBe(false)
      expect(manager.respondPrompt('a2', promptId, { allow: true })).toBe(false)
      expect(resolved()).toEqual([])
      expect(manager.respondPrompt('a1', promptId, { allow: true })).toBe(true)
      expect(manager.respondPrompt('a1', promptId, { allow: false })).toBe(false)
      await turn
      expect(resolved()).toEqual([{ type: 'prompt-resolved', agentId: 'a1', promptId }])
    })

    it('brings back another prompt that is still waiting', async () => {
      const { manager, events, turn, promptId } = await asking()
      const inner = manager as unknown as { awaitPrompt(agentId: string, promptId: string, tool: undefined, info: object): Promise<PromptResponse | null> }
      const second = inner.awaitPrompt('a1', 'p2', undefined, { promptId: 'p2', kind: 'question', question: 'Which one?' })
      manager.respondPrompt('a1', promptId, { allow: false })
      expect(events.filter(e => e.type === 'prompt-request').at(-1)).toMatchObject({ promptId: 'p2', question: 'Which one?' })
      expect([manager.promptKind('a1', 'p2'), manager.promptKind('a2', 'p2'), manager.promptKind('a1', promptId)]).toEqual(['question', null, null])
      manager.respondPrompt('a1', 'p2', { text: 'this' })
      await Promise.all([second, turn])
    })

    it('is emitted once on Stop', async () => {
      const { manager, turn, promptId, resolved } = await asking()
      manager.stop('a1')
      await turn
      expect(resolved()).toEqual([{ type: 'prompt-resolved', agentId: 'a1', promptId }])
    })

    it('is emitted when the turn was already aborted while asking', async () => {
      const { manager, turn, promptId, resolved } = await asking()
      const inner = manager as unknown as {
        controllers: Map<string, AbortController>
        awaitPrompt(agentId: string, promptId: string, tool: undefined, info: object): Promise<PromptResponse | null>
      }
      inner.controllers.get('a1')!.abort()
      expect(await inner.awaitPrompt('a1', 'late', undefined, { promptId: 'late', kind: 'question' })).toBeNull()
      expect(resolved()).toEqual([{ type: 'prompt-resolved', agentId: 'a1', promptId: 'late' }])
      manager.respondPrompt('a1', promptId, { allow: false })
      await turn
    })
  })

  it('question tool fires an OS "Input needed" notification while waiting', async () => {
    const calls: Array<{ title: string; body: string; agentId?: string }> = []
    const { manager, events } = await makeManager({
      partsQueue: [
        [
          { kind: 'tool-call', toolCallId: 'tc1', toolName: 'question', toolInput: { question: 'Proceed?' } },
          { kind: 'finish' }
        ],
        [{ kind: 'text', text: 'ok' }, { kind: 'finish' }]
      ],
      notify: { notify: (o) => calls.push(o) },
      notifications: { needsInput: true, onDone: false }
    })
    manager.newSession('a1')
    const sendPromise = manager.send('a1', 'ask')
    await new Promise<void>(resolve => {
      const t = setInterval(() => {
        const p = events.find(e => e.type === 'prompt-request') as Extract<ChatEvent, { type: 'prompt-request' }> | undefined
        if (!p || p.kind !== 'question') return
        clearInterval(t)
        // The notification must fire exactly while the agent waits on the user.
        expect(calls.length).toBe(1)
        expect(calls[0].title).toBe('[meow] Input needed')
        expect(calls[0].agentId).toBe('a1')
        manager.respondPrompt('a1', p.promptId, { text: 'yes' })
        resolve()
      }, 5)
    })
    await sendPromise
  })

  it('suppresses the needs-input notification when notifications.needsInput is false', async () => {
    const calls: Array<{ title: string }> = []
    const { manager, events } = await makeManager({
      partsQueue: [
        [
          { kind: 'tool-call', toolCallId: 'tc1', toolName: 'question', toolInput: { question: 'Proceed?' } },
          { kind: 'finish' }
        ],
        [{ kind: 'text', text: 'ok' }, { kind: 'finish' }]
      ],
      notify: { notify: (o) => calls.push(o) },
      configPath: (() => {
        // needsInput lives in meow.json and is read at construction; default
        // is true, so write a config that disables it to exercise the gate.
        const dir = mkdtempSync(path.join(tmpdir(), 'meow-noinput-'))
        const p = path.join(dir, 'meow.json')
        writeFileSync(p, JSON.stringify({
          provider: { test: { apiKey: 'sk-test', models: ['test-model'] } },
          model: 'test',
          notifications: { needsInput: false, onDone: false }
        }))
        return p
      })()
    })
    manager.newSession('a1')
    const sendPromise = manager.send('a1', 'ask')
    await new Promise<void>(resolve => {
      const t = setInterval(() => {
        const p = events.find(e => e.type === 'prompt-request') as Extract<ChatEvent, { type: 'prompt-request' }> | undefined
        if (!p || p.kind !== 'question') return
        clearInterval(t)
        expect(calls).toHaveLength(0)
        manager.respondPrompt('a1', p.promptId, { text: 'yes' })
        resolve()
      }, 5)
    })
    await sendPromise
  })

  it('newSession creates a new empty session and keeps history', async () => {
    const { manager, store } = await makeManager()
    await manager.send('a1', 'x')
    expect(manager.listSessions('a1')).toHaveLength(1)
    const oldId = manager.listSessions('a1')[0].id
    manager.newSession('a1')
    expect(manager.listMessages('a1')).toEqual([])
    expect(manager.listSessions('a1')).toHaveLength(2)
    expect(store.get(oldId)?.items.length).toBeGreaterThan(0)
  })

  it('decides image support from the setting, then the catalog, then no', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-mgr-vision-'))
    const toolImages = new ToolImageStore(path.join(dir, 'img'), bytes => ({ bytes, mimeType: 'image/png', width: 1, height: 1 }))
    const saved = await toolImages.save('s', Buffer.from('pixels'), 'image/png')
    const shot = { name: 'read', description: 'read', schema: { parse: () => ({}) } as never, run: async () => ({ output: 'x', images: [saved!] }) }
    const sentImage = async (catalogFlag?: boolean, setting?: boolean): Promise<boolean> => {
      const configPath = path.join(dir, `${catalogFlag}-${setting}.json`)
      writeFileSync(configPath, JSON.stringify({
        provider: { test: { apiKey: 'k', models: ['m'], ...(setting === undefined ? {} : { imageModels: { m: setting } }) } }, model: 'test'
      }))
      const input = catalogFlag ? ['text', 'image'] : ['text']
      const catalog = new ModelsCatalog(`${configPath}.catalog`, (async () => ({
        ok: true,
        json: async () => ({ test: { models: { m: catalogFlag === undefined ? {} : { modalities: { input } } } } })
      })) as unknown as typeof fetch)
      const { manager, llmMessages } = await makeManager({
        configPath, catalog, toolImages, tools: [shot],
        partsQueue: [[{ kind: 'tool-call', toolCallId: 'c1', toolName: 'read', toolInput: {} }, { kind: 'finish' }]]
      })
      await manager.send('a1', 'look')
      return JSON.stringify(llmMessages[1]).includes(Buffer.from('pixels').toString('base64'))
    }
    expect(await sentImage()).toBe(false)
    expect(await sentImage(true)).toBe(true)
    expect(await sentImage(false)).toBe(false)
    expect(await sentImage(true, false)).toBe(false)
    expect(await sentImage(undefined, true)).toBe(true)
  })

  it('stores the images a tool saves under the session that is running', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'meow-mgr-img-'))
    const toolImages = new ToolImageStore(root, bytes => ({ bytes, mimeType: 'image/png', width: 1, height: 1 }))
    const shot: ToolDefinition = {
      name: 'read', description: 'read', schema: { parse: () => ({}) } as never,
      run: async (_input, ctx) => ({ output: 'x', images: [(await ctx.saveImage!(Buffer.from('p'), 'image/png'))!] })
    }
    const { manager, store } = await makeManager({
      toolImages, tools: [shot],
      partsQueue: [[{ kind: 'tool-call', toolCallId: 'c1', toolName: 'read', toolInput: {} }, { kind: 'finish' }]]
    })
    await manager.send('a1', 'look')
    const session = manager.listSessions('a1')[0].id
    const call = store.transcript(session).find(it => it.kind === 'tool')
    expect(call?.kind === 'tool' && path.dirname(call.tool.images![0].path)).toBe(path.join(root, session))
  })

  it('keeps the image overrides when a provider is edited', async () => {
    const configPath = path.join(mkdtempSync(path.join(tmpdir(), 'meow-mgr-img-')), 'meow.json')
    writeFileSync(configPath, JSON.stringify({ provider: { test: { apiKey: 'k', models: ['m'], imageModels: { m: true } } }, model: 'test' }))
    const { manager } = await makeManager({ configPath })
    const settings = await manager.connectProvider('test', '', 'http://localhost:1', ['m'])
    expect(settings.providers.find(p => p.id === 'test')?.imageModels).toEqual({ m: true })
  })

  it('removeAgent deletes the image folders of its sessions only', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'meow-mgr-img-'))
    const toolImages = new ToolImageStore(root, bytes => ({ bytes, mimeType: 'image/png', width: 1, height: 1 }))
    const { manager } = await makeManager({ toolImages })
    await manager.send('a1', 'hello')
    await toolImages.save(manager.listSessions('a1')[0].id, Buffer.from('x'), 'image/png')
    await toolImages.save('other', Buffer.from('x'), 'image/png')
    manager.removeAgent('a1')
    expect(readdirSync(root)).toEqual(['other'])
  })

  it('removeAgent deletes the agent sessions', async () => {
    const { manager, store } = await makeManager()
    await manager.send('a1', 'hello')
    expect(manager.listSessions('a1')).toHaveLength(1)
    manager.removeAgent('a1')
    expect(manager.isNative('a1')).toBe(false)
    expect(manager.listSessions('a1')).toHaveLength(0)
    // store no longer holds the orphaned session
    expect(store.list('a1')).toHaveLength(0)
  })

  it('undo removes the last turn transcript and redo restores it', async () => {
    const { manager, store } = await makeManager()
    // Seed a snapshot turn so undo has history to pop.
    const file = path.join(tmpdir(), 'meow-undo-f.txt')
    writeFileSync(file, 'original')
    const snapshots = (manager as unknown as { deps: { snapshots: import('../../src/main/agent/snapshot').SnapshotStore } }).deps.snapshots
    snapshots.beginTurn('a1')
    snapshots.snapshot('a1', file, 'original')
    snapshots.commitTurn('a1')

    await manager.send('a1', 'first')
    expect(manager.listMessages('a1').map(m => m.role)).toEqual(['user', 'assistant'])
    expect(await manager.undo('a1')).toBe(true)
    expect(manager.listMessages('a1')).toEqual([])
    expect(readFileSync(file, 'utf-8')).toBe('original')
    expect(manager.redo('a1')).toBe(true)
    expect(manager.listMessages('a1').map(m => m.role)).toEqual(['user', 'assistant'])
    // redo re-inserts the turn, so another undo works
    expect(manager.redo('a1')).toBe(false)
    expect(await manager.undo('a1')).toBe(true)
    rmSync(file, { force: true })
  })

  it('undo returns false when there is no snapshot history', async () => {
    const { manager } = await makeManager()
    manager.newSession('a1')
    expect(await manager.undo('a1')).toBe(false)
  })

  it('renameSession updates the title', async () => {
    const { manager } = await makeManager()
    const s = manager.listSessions('a1')[0] ?? manager.newSession('a1')
    const renamed = manager.renameSession('a1', s.id, 'My custom title')
    expect(renamed?.title).toBe('My custom title')
    expect(manager.listSessions('a1')[0].title).toBe('My custom title')
  })

  it('offers computer use from the next turn after it is turned on, and nothing while it is off', async () => {
    let on = false
    const status: ToolDefinition = { name: 'computer_status', description: 'x', schema: z.object({}), run: async () => ({}) }
    const { manager, llmCalls, llmMessages, events } = await makeManager({
      computer: { tools: () => (on ? [status] : []), state: () => ({ apps: [] }) }
    })
    const turn = async (text: string): Promise<void> => {
      const before = events.filter(e => e.type === 'done').length
      await manager.send('a1', text)
      await vi.waitFor(() => expect(events.filter(e => e.type === 'done').length).toBe(before + 1))
    }
    await turn('one')
    expect(llmCalls.at(-1)).not.toContain('computer_status')
    expect(JSON.stringify(llmMessages.at(-1))).not.toContain('Computer use:')
    on = true
    await manager.reload()
    await turn('two')
    expect(llmCalls.at(-1)).toContain('computer_status')
    expect(JSON.stringify(llmMessages.at(-1))).toContain('Computer use:')
    on = false
    await manager.reload()
    await turn('three')
    expect(llmCalls.at(-1)).not.toContain('computer_status')
  })

  it('getSettings has no built-in provider presets', async () => {
    const { manager } = await makeManager()
    const s = manager.getSettings()
    expect(s.providers.map(p => p.id)).not.toContain('anthropic')
    expect(s.providers.map(p => p.id)).not.toContain('openai')
    expect(s.providers[0].models).toEqual(['test-model'])
  })

  it('saveSettings writes config and reloads with the new provider/key', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-mgr-'))
    try {
      const configPath = path.join(dir, 'meow.json')
      const { manager, createLlm } = await makeManager({ configPath })
      createLlm.mockClear()
      const saved = await manager.saveSettings({
        defaultProvider: 'deepseek',
        providers: [
          { id: 'deepseek', apiKey: 'sk-ds', baseUrl: 'https://api.deepseek.com/v1', models: ['deepseek-chat'] }
        ]
      })
      expect(saved.defaultProvider).toBe('deepseek')
      const lastCall = createLlm.mock.calls[createLlm.mock.calls.length - 1]
      expect(lastCall[0]).toBe('deepseek')
      expect(lastCall[1]).toBe('sk-ds')
      expect(lastCall[2]).toBe('https://api.deepseek.com/v1')
      expect(manager.isNative('a1')).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('saveSettings round-trips context/compaction settings through disk', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-ctx-'))
    try {
      const { manager } = await makeManager({ configPath: path.join(dir, 'meow.json') })
      const base = manager.getSettings()
      const draft = {
        ...base,
        maxSteps: 42,
        compaction: { ...base.compaction, auto: false, buffer: 12345, keepTokens: 6789, tailTurns: 5, toolOutputMaxChars: 9999 },
        toolOutput: { maxBytes: 11111, maxLines: 222 },
        notifications: { needsInput: false, onDone: true },
        mcpOutput: { maxTokens: 33333 }
      }
      const saved = await manager.saveSettings(draft)
      expect(saved.maxSteps).toBe(42)
      const reread = manager.getSettings()
      expect(reread.maxSteps).toBe(42)
      expect(reread.compaction).toMatchObject({
        auto: false, buffer: 12345, keepTokens: 6789, tailTurns: 5, toolOutputMaxChars: 9999
      })
      expect(reread.toolOutput).toEqual({ maxBytes: 11111, maxLines: 222 })
      expect(reread.notifications).toEqual({ needsInput: false, onDone: true })
      expect(reread.mcpOutput).toEqual({ maxTokens: 33333 })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('plan mode denies a write tool call', async () => {
    const { manager, events } = await makeManager({
      partsQueue: [
        [{ kind: 'tool-call', toolCallId: 'tc1', toolName: 'write', toolInput: { file_path: 'x', content: 'y' } }, { kind: 'finish' }],
        [{ kind: 'text', text: 'ok' }, { kind: 'finish' }]
      ]
    })
    manager.setMode('a1', 'plan')
    await manager.send('a1', 'write x')
    const result = events.find(e => e.type === 'tool-result') as Extract<ChatEvent, { type: 'tool-result' }>
    expect(result.call.permission).toBe('denied')
    expect(result.call.error).toMatch(/not permitted in the current mode/)
  })

  it('setMode rebuilds the runner system prompt with a plan note', async () => {
    const { manager, llmSystems } = await makeManager({
      partsQueue: [[{ kind: 'text', text: 'a' }, { kind: 'finish' }], [{ kind: 'text', text: 'b' }, { kind: 'finish' }]]
    })
    await manager.send('a1', 'first')
    expect(llmSystems[0]).not.toMatch(/PLAN MODE/)
    manager.setMode('a1', 'plan')
    await manager.send('a1', 'second')
    expect(llmSystems[1]).toMatch(/PLAN MODE/)
  })

  it('setMode while a turn is running applies the new mode to the next turn', async () => {
    const { manager, llmSystems } = await makeManager({
      partsQueue: [
        [{ kind: 'text', text: 'a' }, { kind: 'finish' }],
        [{ kind: 'text', text: 'b' }, { kind: 'finish' }]
      ]
    })
    // send() starts the turn synchronously (running set before any await), so
    // setMode below runs mid-turn — the common "switch mode during chat" case.
    const first = manager.send('a1', 'first')
    expect(manager.isRunning('a1')).toBe(true)
    manager.setMode('a1', 'plan')
    await first
    expect(llmSystems[0]).not.toMatch(/PLAN MODE/)
    await manager.send('a1', 'second')
    expect(llmSystems[1]).toMatch(/PLAN MODE/)
  })

  it('does not drop a message whose registration is superseded', async () => {
    const { manager, llmSystems } = await makeManager({
      partsQueue: [[{ kind: 'text', text: 'a' }, { kind: 'finish' }]]
    })
    const service = (manager as unknown as { limitsService: { resolveLimits(...a: unknown[]): Promise<unknown> } }).limitsService
    vi.spyOn(service, 'resolveLimits').mockImplementation(async () => {
      await new Promise(r => setTimeout(r, 10))
      return { context: 128000, output: 32000 }
    })
    // Each switch drops the runner and starts a new registration while the send waits for its own.
    manager.setMode('a1', 'plan')
    const sent = manager.send('a1', 'hello')
    manager.setMode('a1', 'build')
    await sent
    expect(llmSystems).toHaveLength(1)
    expect(llmSystems[0]).not.toMatch(/PLAN MODE/)
  })

  it('builds a structured harness system prompt with labeled sections', async () => {
    const { manager, llmSystems } = await makeManager({
      partsQueue: [[{ kind: 'text', text: 'hi' }, { kind: 'finish' }]]
    })
    await manager.send('a1', 'hi')
    expect(llmSystems[0]).toMatch(/# Identity & how to work/)
    expect(llmSystems[0]).toMatch(/# Memory/)
    expect(llmSystems[0]).toMatch(/Precedence: project instructions/)
  })

  it('sends the active session affinity and follows a session switch', async () => {
    const { manager, llmAffinities } = await makeManager({
      partsQueue: [
        [{ kind: 'text', text: 'a' }, { kind: 'finish' }],
        [{ kind: 'text', text: 'b' }, { kind: 'finish' }]
      ]
    })
    await manager.send('a1', 'first')
    const firstSession = manager.listSessions('a1')[0].id
    expect(llmAffinities[0]).toBe(sessionAffinity(firstSession))
    expect(llmAffinities[0]).not.toContain(firstSession)
    manager.newSession('a1')
    await manager.send('a1', 'second')
    const secondSession = manager.listSessions('a1').find(s => s.id !== firstSession)?.id
    expect(secondSession).toBeTruthy()
    expect(llmAffinities[1]).toBe(sessionAffinity(secondSession))
    expect(llmAffinities[1]).not.toBe(llmAffinities[0])
  })

  it('injects a turn-start <system-reminder> with the environment into the messages', async () => {
    const { manager, llmMessages } = await makeManager({
      partsQueue: [[{ kind: 'text', text: 'hi' }, { kind: 'finish' }]]
    })
    await manager.send('a1', 'hi')
    const first = llmMessages[0]?.[0] as { role?: string; content?: unknown } | undefined
    expect(first?.role).toBe('user')
    expect(String(first?.content ?? '')).toContain('<system-reminder>')
    expect(String(first?.content ?? '')).toContain('Environment:')
  })

  it('setVariant passes a clamped variant descriptor to the llm stream', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-var-stream-'))
    try {
      const cfgPath = path.join(dir, 'meow.json')
      writeFileSync(cfgPath, JSON.stringify({
        provider: { test: { apiKey: 'sk-test', models: ['test-model'] } },
        model: 'test'
      }))
      const catalog = new ModelsCatalog(path.join(dir, 'models.json'), async () =>
        ({ ok: true, json: async () => ({
          test: {
            name: 'Test',
            npm: '@ai-sdk/openai-compatible',
            models: {
              'test-model': { reasoning: true, reasoning_options: [{ type: 'effort', values: ['low', 'high'] }] }
            }
          }
        }) }) as unknown as Response)
      const { manager, llmVariants } = await makeManager({ configPath: cfgPath, catalog })
      await manager.send('a1', 'first')
      expect(llmVariants[0]).toBeUndefined()
      manager.setVariant('a1', 'high')
      await manager.send('a1', 'second')
      expect(llmVariants[1]).toEqual({ openaiCompatible: { reasoningEffort: 'high' } })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('setVariant clamps an out-of-allow value to undefined', async () => {
    const { manager } = await makeManager()
    await manager.send('a1', 'first')
    manager.setVariant('a1', 'xhigh')
    const stored = manager.getVariant('a1')
    expect(stored).toBeUndefined()
  })

  it('setVariant keeps an allow-listed value', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-var-'))
    try {
      const cfgPath = path.join(dir, 'meow.json')
      writeFileSync(cfgPath, JSON.stringify({
        provider: { test: { apiKey: 'sk-test', models: ['test-model'] } },
        model: 'test'
      }))
      const catalog = new ModelsCatalog(path.join(dir, 'models.json'), async () =>
        ({ ok: true, json: async () => ({
          test: {
            name: 'Test',
            npm: '@ai-sdk/openai-compatible',
            models: {
              'test-model': { reasoning: true, reasoning_options: [{ type: 'effort', values: ['low', 'medium', 'high'] }] }
            }
          }
        }) }) as unknown as Response)
      const { manager } = await makeManager({ configPath: cfgPath, catalog })
      await manager.send('a1', 'first')
      manager.setVariant('a1', 'low')
      expect(manager.getVariant('a1')).toBe('low')
      manager.setVariant('a1', 'max')
      expect(manager.getVariant('a1')).toBeUndefined()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('connectProvider syncs models and baseUrl from the catalog', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-conn-'))
    try {
      const catalog = new ModelsCatalog(path.join(dir, 'models.json'), async () =>
        ({ ok: true, json: async () => ({
          deepseek: { name: 'DeepSeek', api: 'https://api.deepseek.com', models: { 'deepseek-chat': {}, 'deepseek-reasoner': {} } }
        }) }) as unknown as Response)
      const { manager } = await makeManager({ configPath: path.join(dir, 'meow.json'), catalog })
      const settings = await manager.connectProvider('deepseek', 'sk-ds')
      expect(settings.providers).toHaveLength(1)
      expect(settings.providers[0]).toMatchObject({
        id: 'deepseek', apiKey: 'sk-ds', baseUrl: 'https://api.deepseek.com',
        models: ['deepseek-chat', 'deepseek-reasoner']
      })
      expect(settings.defaultProvider).toBe('deepseek')
      const catalogList = await manager.listProviderCatalog()
      expect(catalogList.find(c => c.id === 'deepseek')).toMatchObject({ id: 'deepseek', modelCount: 2 })
      expect(catalogList.find(c => c.id === 'openai')).toBeDefined()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('connectProvider syncs ollama-cloud models from the server, not the catalog', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-ollama-'))
    try {
      // Catalog lists bare `deepseek-v4-flash` / `kimi-k2.5` (404 on the
      // server); the live /models endpoint returns the actual tags.
      const catalog = new ModelsCatalog(path.join(dir, 'models.json'), async url => {
        if (String(url).endsWith('/models')) {
          return { ok: true, json: async () => ({
            data: [
              { id: 'glm-5.1' },
              { id: 'deepseek-v4-flash:0731' },
              { id: 'deepseek-v4-flash:preview' }
            ]
          }) } as unknown as Response
        }
        return { ok: true, json: async () => ({
          'ollama-cloud': {
            name: 'Ollama Cloud',
            api: 'https://ollama.com/v1',
            models: { 'kimi-k2.5': {}, 'deepseek-v4-flash': {} }
          }
        }) } as unknown as Response
      })
      const { manager } = await makeManager({ configPath: path.join(dir, 'meow.json'), catalog })
      const settings = await manager.connectProvider('ollama-cloud', 'ollama_abc')
      const provider = settings.providers.find(p => p.id === 'ollama-cloud')
      expect(provider?.baseUrl).toBe('https://ollama.com/v1')
      expect(provider?.models).toEqual(['glm-5.1', 'deepseek-v4-flash:0731', 'deepseek-v4-flash:preview'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('connectProvider normalizes an ollama-cloud baseUrl missing /v1', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-ollama-'))
    try {
      const catalog = new ModelsCatalog(path.join(dir, 'models.json'), async url => {
        if (String(url).endsWith('/models')) {
          return { ok: true, json: async () => ({ data: [{ id: 'glm-5.1' }] }) } as unknown as Response
        }
        return { ok: true, json: async () => ({
          'ollama-cloud': { name: 'Ollama Cloud', api: 'https://ollama.com/v1', models: {} }
        }) } as unknown as Response
      })
      const { manager } = await makeManager({ configPath: path.join(dir, 'meow.json'), catalog })
      // A baseUrl of https://ollama.com/api 404s on /chat/completions; it must
      // be normalized to the /v1 endpoint before saving and syncing models.
      const settings = await manager.connectProvider('ollama-cloud', 'ollama_abc', 'https://ollama.com/api')
      const provider = settings.providers.find(p => p.id === 'ollama-cloud')
      expect(provider?.baseUrl).toBe('https://ollama.com/v1')
      expect(provider?.models).toEqual(['glm-5.1'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('connectProvider falls back to the catalog when ollama-cloud /models fails', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-ollama-'))
    try {
      // The /models call resolves without `data`, so fetchLiveModels returns
      // null and the static catalog list is kept.
      const catalog = new ModelsCatalog(path.join(dir, 'models.json'), async () =>
        ({ ok: true, json: async () => ({
          'ollama-cloud': {
            name: 'Ollama Cloud',
            api: 'https://ollama.com/v1',
            models: { 'kimi-k2.5': {}, 'glm-5.1': {} }
          }
        }) }) as unknown as Response)
      const { manager } = await makeManager({ configPath: path.join(dir, 'meow.json'), catalog })
      const settings = await manager.connectProvider('ollama-cloud', 'ollama_abc')
      expect(settings.providers.find(p => p.id === 'ollama-cloud')?.models).toEqual(['kimi-k2.5', 'glm-5.1'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('fetchProviderModels returns the live ollama-cloud list using the stored key', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-ollama-'))
    try {
      const catalog = new ModelsCatalog(path.join(dir, 'models.json'), async url => {
        if (String(url).endsWith('/models')) {
          return { ok: true, json: async () => ({ data: [{ id: 'glm-5.1' }, { id: 'qwen3.5:397b' }] }) } as unknown as Response
        }
        return { ok: true, json: async () => ({
          'ollama-cloud': { name: 'Ollama Cloud', api: 'https://ollama.com/v1', models: { 'kimi-k2.5': {} } }
        }) } as unknown as Response
      })
      const { manager } = await makeManager({ configPath: path.join(dir, 'meow.json'), catalog })
      await manager.connectProvider('ollama-cloud', 'ollama_abc')
      expect(await manager.fetchProviderModels('ollama-cloud')).toEqual(['glm-5.1', 'qwen3.5:397b'])
      // Non-live providers still resolve from the catalog.
      expect(await manager.fetchProviderModels('no-such-provider')).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('rejects provider API keys with non-ASCII characters (ByteString guard)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-conn-'))
    try {
      const { manager } = await makeManager({ configPath: path.join(dir, 'meow.json') })
      await expect(manager.connectProvider('openrouter', 'sk-or-v1-ểabc'))
        .rejects.toThrow(/ASCII/)
      // A valid printable-ASCII key still connects.
      const settings = await manager.connectProvider('openrouter', 'sk-or-v1-abc123')
      expect(settings.providers.find(p => p.id === 'openrouter')?.apiKey).toBe('sk-or-v1-abc123')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('disconnectProvider removes a provider and fixes the default', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-conn-'))
    try {
      const catalog = new ModelsCatalog(path.join(dir, 'models.json'), async () =>
        ({ ok: true, json: async () => ({
          deepseek: { name: 'DeepSeek', api: 'https://api.deepseek.com', models: { a: {} } },
          openai: { name: 'OpenAI', api: 'https://api.openai.com/v1', models: { b: {} } }
        }) }) as unknown as Response)
      const { manager } = await makeManager({ configPath: path.join(dir, 'meow.json'), catalog })
      await manager.connectProvider('deepseek', 'sk-ds')
      await manager.connectProvider('openai', 'sk-oa')
      const settings = await manager.disconnectProvider('deepseek')
      expect(settings.providers.map(p => p.id)).toEqual(['openai'])
      expect(settings.defaultProvider).toBe('openai')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('connectProvider keeps the stored key when apiKey is empty (edit baseUrl only)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-edit-'))
    try {
      const catalog = new ModelsCatalog(path.join(dir, 'models.json'), async () =>
        ({ ok: true, json: async () => ({
          deepseek: { name: 'DeepSeek', api: 'https://api.deepseek.com', models: { a: {}, b: {} } }
        }) }) as unknown as Response)
      const { manager } = await makeManager({ configPath: path.join(dir, 'meow.json'), catalog })
      await manager.connectProvider('deepseek', 'sk-ds')
      const settings = await manager.connectProvider('deepseek', '', 'https://custom.example')
      expect(settings.providers).toHaveLength(1)
      expect(settings.providers[0]).toMatchObject({
        id: 'deepseek', apiKey: 'sk-ds', baseUrl: 'https://custom.example',
        models: ['a', 'b']
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('connectProvider replaces the key when a new one is provided', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-key-'))
    try {
      const catalog = new ModelsCatalog(path.join(dir, 'models.json'), async () =>
        ({ ok: true, json: async () => ({
          deepseek: { name: 'DeepSeek', api: 'https://api.deepseek.com', models: { a: {} } }
        }) }) as unknown as Response)
      const { manager } = await makeManager({ configPath: path.join(dir, 'meow.json'), catalog })
      await manager.connectProvider('deepseek', 'sk-old')
      const settings = await manager.connectProvider('deepseek', 'sk-new', 'https://custom.example')
      expect(settings.providers[0].apiKey).toBe('sk-new')
      expect(settings.providers[0].baseUrl).toBe('https://custom.example')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('connectProvider keeps the provider in place on edit and can return to auto-detect', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-order-'))
    try {
      const catalog = new ModelsCatalog(path.join(dir, 'models.json'), async () =>
        ({ ok: true, json: async () => ({}) }) as unknown as Response)
      const { manager } = await makeManager({ configPath: path.join(dir, 'meow.json'), catalog })
      await manager.connectProvider('one', 'k1', 'https://one.example', ['a'], 'openai')
      await manager.connectProvider('two', 'k2', 'https://two.example', ['b'])
      const kept = await manager.connectProvider('one', '', 'https://one.example', ['a'])
      expect(kept.providers.map(p => p.id)).toEqual(['one', 'two'])
      expect(kept.providers[0].providerType).toBe('openai')
      const reset = await manager.connectProvider('one', '', 'https://one.example', ['a'], '')
      expect(reset.providers[0].providerType).toBeUndefined()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('testProvider uses the typed key first, then the stored one', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-test-'))
    try {
      const catalog = new ModelsCatalog(path.join(dir, 'models.json'), (async (_url: string, init?: RequestInit) => {
        const ok = (init?.headers as Record<string, string> | undefined)?.Authorization === 'Bearer stored'
        return { ok, status: ok ? 200 : 401, json: async () => ({ data: [{ id: 'a' }] }) }
      }) as unknown as typeof fetch)
      const { manager } = await makeManager({ configPath: path.join(dir, 'meow.json'), catalog })
      expect(await manager.testProvider('mine', '', 'https://mine.example')).toEqual({ status: 'no-key' })
      await manager.connectProvider('mine', 'stored', 'https://mine.example', ['a'])
      expect(await manager.testProvider('mine', '', 'https://mine.example')).toEqual({ status: 'ok', models: 1 })
      expect(await manager.testProvider('mine', 'typed', 'https://mine.example')).toEqual({ status: 'rejected' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('connectProvider persists providerType on edit', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-ptype-'))
    try {
      const catalog = new ModelsCatalog(path.join(dir, 'models.json'), async () =>
        ({ ok: true, json: async () => ({
          myapi: { name: 'My API', api: 'https://api.example.com', models: { a: {} } }
        }) }) as unknown as Response)
      const { manager } = await makeManager({ configPath: path.join(dir, 'meow.json'), catalog })
      await manager.connectProvider('myapi', 'sk-abc', 'https://api.example.com/v1', ['a'], 'openai')
      // Re-open (edit) with a different providerType — must persist the new value.
      const settings = await manager.connectProvider('myapi', '', 'https://api.example.com/v1', ['a'], 'anthropic')
      expect(settings.providers.find(p => p.id === 'myapi')?.providerType).toBe('anthropic')
      // And survive a fresh read from disk (normalizeProvider must not drop it).
      expect(manager.getSettings().providers.find(p => p.id === 'myapi')?.providerType).toBe('anthropic')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('editing one provider key does not clobber another provider keyRef (Bug 1)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-bug1-'))
    try {
      const catalog = new ModelsCatalog(path.join(dir, 'models.json'), async () =>
        ({ ok: true, json: async () => ({
          opencode: { name: 'opencode', api: 'https://opencode.ai', models: { a: {} } },
          ollama: { name: 'ollama', api: 'https://ollama.com', models: { b: {} } }
        }) }) as unknown as Response)
      const vault = new FakeVault()
      const { manager } = await makeManager({ configPath: path.join(dir, 'meow.json'), catalog, vault })
      // Connect two providers, both vaulted.
      await manager.connectProvider('opencode', 'sk-opencode')
      await manager.connectProvider('ollama', 'sk-ollama')
      expect(vault.getSecret('provider:opencode')).toBe('sk-opencode')
      expect(vault.getSecret('provider:ollama')).toBe('sk-ollama')
      // Edit opencode's key only.
      await manager.connectProvider('opencode', 'sk-opencode-new')
      // ollama's vaulted key must be untouched.
      expect(vault.getSecret('provider:ollama')).toBe('sk-ollama')
      expect(vault.getSecret('provider:opencode')).toBe('sk-opencode-new')
      // And both providers resolve their own keys.
      const settings = manager.getSettings()
      const ollama = settings.providers.find(p => p.id === 'ollama')
      expect(ollama?.keyRef).toBe('provider:ollama')
      expect(ollama?.apiKey).toBe('')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('editing one provider key survives a saveSettings round-trip for other providers (Bug 1 full flow)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-bug1b-'))
    try {
      const catalog = new ModelsCatalog(path.join(dir, 'models.json'), async () =>
        ({ ok: true, json: async () => ({
          opencode: { name: 'opencode', api: 'https://opencode.ai', models: { a: {} } },
          ollama: { name: 'ollama', api: 'https://ollama.com', models: { b: {} } }
        }) }) as unknown as Response)
      const vault = new FakeVault()
      const { manager } = await makeManager({ configPath: path.join(dir, 'meow.json'), catalog, vault })
      await manager.connectProvider('opencode', 'sk-opencode')
      await manager.connectProvider('ollama', 'sk-ollama')
      // Renderer flow: getSettings → edit opencode key → saveSettings(result).
      const before = manager.getSettings()
      const edited = await manager.connectProvider('opencode', 'sk-opencode-new')
      const saved = await manager.saveSettings(edited)
      // ollama's keyRef + vault secret must survive the whole round-trip.
      expect(vault.getSecret('provider:ollama')).toBe('sk-ollama')
      expect(saved.providers.find(p => p.id === 'ollama')?.keyRef).toBe('provider:ollama')
      expect(saved.providers.find(p => p.id === 'opencode')?.keyRef).toBe('provider:opencode')
      // And a fresh read from disk still resolves ollama's key.
      const fresh = manager.getSettings()
      expect(fresh.providers.find(p => p.id === 'ollama')?.keyRef).toBe('provider:ollama')
      expect(vault.getSecret('provider:ollama')).toBe('sk-ollama')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('editing opencode-go with real-world 4-provider config keeps ollama-cloud keyRef (Bug 1 real data)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-bug1c-'))
    try {
      const cfgPath = path.join(dir, 'meow.json')
      writeFileSync(cfgPath, JSON.stringify({
        provider: {
          deepseek: { keyRef: 'provider:deepseek', baseUrl: 'https://api.deepseek.com', models: ['deepseek-v4-flash'] },
          'meow-gateway': { keyRef: 'provider:meow-gateway', baseUrl: 'http://127.0.0.1:8317/v1', models: ['meow-model'] },
          'opencode-go': { keyRef: 'provider:opencode-go', baseUrl: 'https://opencode.ai/zen/go/v1', models: ['glm-5.2', 'kimi-k3'] },
          'ollama-cloud': { keyRef: 'provider:ollama-cloud', baseUrl: 'https://ollama.com/v1', models: ['glm-5.2', 'kimi-k3'] }
        },
        model: 'ollama-cloud',
        agents: { meow: { systemPrompt: 'x' } }
      }))
      const vault = new FakeVault()
      vault.saveSecret('provider:deepseek', 'sk-ds')
      vault.saveSecret('provider:meow-gateway', 'sk-gw')
      vault.saveSecret('provider:opencode-go', 'sk-og')
      vault.saveSecret('provider:ollama-cloud', 'sk-oc')
      const { manager } = await makeManager({ configPath: cfgPath, vault })
      // Edit opencode-go's key only (renderer passes the full model list).
      const edited = await manager.connectProvider('opencode-go', 'sk-og-new', 'https://opencode.ai/zen/go/v1', ['glm-5.2', 'kimi-k3'])
      // ollama-cloud's keyRef + vault secret must survive.
      expect(vault.getSecret('provider:ollama-cloud')).toBe('sk-oc')
      expect(edited.providers.find(p => p.id === 'ollama-cloud')?.keyRef).toBe('provider:ollama-cloud')
      expect(edited.providers.find(p => p.id === 'opencode-go')?.keyRef).toBe('provider:opencode-go')
      // Default provider must stay ollama-cloud.
      expect(edited.defaultProvider).toBe('ollama-cloud')
      // Fresh read from disk.
      const fresh = manager.getSettings()
      expect(fresh.providers.find(p => p.id === 'ollama-cloud')?.keyRef).toBe('provider:ollama-cloud')
      expect(vault.getSecret('provider:ollama-cloud')).toBe('sk-oc')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('connectProvider preserves models when the provider is missing from the catalog', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-manual-'))
    try {
      const catalog = new ModelsCatalog(path.join(dir, 'models.json'), async () =>
        ({ ok: true, json: async () => ({
          deepseek: { name: 'DeepSeek', api: 'https://api.deepseek.com', models: { a: {}, b: {} } }
        }) }) as unknown as Response)
      const { manager } = await makeManager({ configPath: path.join(dir, 'meow.json'), catalog })
      // Connected while the provider existed in the catalog...
      await manager.connectProvider('deepseek', 'sk-ds')
      // ...then the provider disappears from models.dev; re-saving must keep models.
      const catalogNow = new ModelsCatalog(path.join(dir, 'models.json'), async () =>
        ({ ok: true, json: async () => ({}) }) as unknown as Response)
      const { manager: manager2 } = await makeManager({ configPath: path.join(dir, 'meow.json'), catalog: catalogNow })
      const settings = await manager2.connectProvider('deepseek', 'sk-ds2')
      expect(settings.providers[0].apiKey).toBe('sk-ds2')
      expect(settings.providers[0].models).toEqual(['a', 'b'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('connectProvider uses manually typed models for an OpenAI-compatible provider', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-manual-models-'))
    try {
      // Catalog has no models for this provider — only the hand-typed list
      // should survive (endpoint /models is never reached).
      const catalog = new ModelsCatalog(path.join(dir, 'models.json'), async () =>
        ({ ok: true, json: async () => ({}) }) as unknown as Response)
      const { manager } = await makeManager({ configPath: path.join(dir, 'meow.json'), catalog })
      const settings = await manager.connectProvider('my-api', 'sk-abc', 'https://api.example.com/v1', ['model-a', 'model-b'])
      const provider = settings.providers.find(p => p.id === 'my-api')
      expect(provider?.baseUrl).toBe('https://api.example.com/v1')
      expect(provider?.models).toEqual(['model-a', 'model-b'])
      expect(settings.defaultProvider).toBe('my-api')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('connectProvider prefers manual models over the live /models sync', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-manual-pref-'))
    try {
      const catalog = new ModelsCatalog(path.join(dir, 'models.json'), async url => {
        if (String(url).endsWith('/models')) {
          return { ok: true, json: async () => ({ data: [{ id: 'live-a' }, { id: 'live-b' }] }) } as unknown as Response
        }
        return { ok: true, json: async () => ({}) } as unknown as Response
      })
      const { manager } = await makeManager({ configPath: path.join(dir, 'meow.json'), catalog })
      const settings = await manager.connectProvider('my-api', 'sk-abc', 'https://api.example.com/v1', ['typed-1'])
      expect(settings.providers.find(p => p.id === 'my-api')?.models).toEqual(['typed-1'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('fetchProviderModels live-syncs any provider with a baseUrl and key', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-live-any-'))
    try {
      const catalog = new ModelsCatalog(path.join(dir, 'models.json'), async url => {
        if (String(url).endsWith('/models')) {
          return { ok: true, json: async () => ({ data: [{ id: 'glm-5.1' }, { id: 'qwen3.5:397b' }] }) } as unknown as Response
        }
        return { ok: true, json: async () => ({}) } as unknown as Response
      })
      const { manager } = await makeManager({ configPath: path.join(dir, 'meow.json'), catalog })
      await manager.connectProvider('my-api', 'sk-abc', 'https://api.example.com/v1', [])
      expect(await manager.fetchProviderModels('my-api')).toEqual(['glm-5.1', 'qwen3.5:397b'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('executes multiple allow tool calls in a turn in parallel', async () => {
    const { manager, events } = await makeManager({
      partsQueue: [
        [
          { kind: 'tool-call', toolCallId: 'tc1', toolName: 'read', toolInput: { file_path: 'a' } },
          { kind: 'tool-call', toolCallId: 'tc2', toolName: 'read', toolInput: { file_path: 'b' } },
          { kind: 'finish' }
        ],
        [{ kind: 'text', text: 'ok' }, { kind: 'finish' }]
      ]
    })
    await manager.send('a1', 'read two files')
    const results = events.filter(e => e.type === 'tool-result')
    expect(results).toHaveLength(2)
    expect(results.map(r => r.call.tool)).toEqual(['read', 'read'])
  })

  it('plan mode hides write tools from the model', async () => {
    const { manager, llmCalls } = await makeManager({
      partsQueue: [[{ kind: 'text', text: 'hi' }, { kind: 'finish' }]]
    })
    manager.setMode('a1', 'plan')
    await manager.send('a1', 'hi')
    const names = llmCalls[0] ?? []
    expect(names).toContain('read')
    expect(names).not.toContain('write')
    expect(names).not.toContain('edit')
    expect(names).not.toContain('apply-patch')
  })

  it('always allow saves the permission for the next turn', async () => {
    const { manager, events } = await makeManager({
      partsQueue: [
        [{ kind: 'tool-call', toolCallId: 'tc1', toolName: 'bash', toolInput: { command: 'echo hi' } }, { kind: 'finish' }],
        [{ kind: 'text', text: 'done' }, { kind: 'finish' }],
        [{ kind: 'tool-call', toolCallId: 'tc2', toolName: 'bash', toolInput: { command: 'echo hi' } }, { kind: 'finish' }],
        [{ kind: 'text', text: 'done2' }, { kind: 'finish' }]
      ]
    })
    manager.newSession('a1')

    const first = manager.send('a1', 'run bash')
    await new Promise<void>(resolve => {
      const t = setInterval(() => {
        const p = events.find(e => e.type === 'prompt-request') as Extract<ChatEvent, { type: 'prompt-request' }> | undefined
        if (p) {
          clearInterval(t)
          manager.respondPrompt('a1', p.promptId, { allow: true, always: true })
          resolve()
        }
      }, 5)
    })
    await first
    expect(events.some(e => e.type === 'prompt-request')).toBe(true)

    events.length = 0
    await manager.send('a1', 'run bash again')
    expect(events.some(e => e.type === 'prompt-request')).toBe(false)
    const result = events.find(e => e.type === 'tool-result') as Extract<ChatEvent, { type: 'tool-result' }>
    expect(result.call.permission).toBe('allowed')
  })

  it('plan mode still prompts for bash even with a saved always-allow', async () => {
    const { manager, events, savedPermissions } = await makeManager({
      partsQueue: [
        [{ kind: 'tool-call', toolCallId: 'tc1', toolName: 'bash', toolInput: { command: 'echo hi' } }, { kind: 'finish' }]
      ]
    })
    savedPermissions.save('/proj', 'bash')
    manager.setMode('a1', 'plan')

    const run = manager.send('a1', 'run bash')
    await new Promise<void>(resolve => {
      const t = setInterval(() => {
        if (events.some(e => e.type === 'prompt-request')) {
          clearInterval(t)
          resolve()
        }
      }, 5)
    })
    expect(events.some(e => e.type === 'prompt-request')).toBe(true)
    manager.stop('a1')
    await run
    const result = events.find(e => e.type === 'tool-result') as Extract<ChatEvent, { type: 'tool-result' }>
    expect(result.call.permission).toBe('denied')
  })

  it('lists built-in commands and runs one via the runner', async () => {
    const { manager, events } = await makeManager()
    const list = manager.listCommands('/proj')
    expect(list.map(c => c.name)).toContain('init')
    const p = manager.runCommand('a1', 'init', '')
    await new Promise(r => setTimeout(r, 20))
    // command sends a message to the agent → running then done
    expect(manager.isRunning('a1')).toBe(false)
    await p
    expect(events.some(e => e.type === 'done')).toBe(true)
  })

  it('stores the raw slash input as displayText while the resolved prompt reaches the LLM', async () => {
    const { manager, events } = await makeManager()
    await manager.runCommand('a1', 'init', 'custom arg')
    const echo = events.find(e => e.type === 'user-message') as Extract<ChatEvent, { type: 'user-message' }>
    expect(echo.message.displayText).toBe('/init custom arg')
    expect(echo.message.text).toContain('Create an AGENTS.md file for this project')
    // The resolved prompt is what gets persisted and later sent to the model.
    const stored = manager.listMessages('a1').find(m => m.role === 'user')
    expect(stored?.text).toBe(echo.message.text)
  })

  it('frontend-design bubble shows the raw slash input, not the resolved template', async () => {
    const { manager, events } = await makeManager()
    expect(manager.listCommands('/proj').map(c => c.name)).toContain('frontend-design')
    await manager.runCommand('a1', 'frontend-design', 'tôi test')
    const echo = events.find(e => e.type === 'user-message') as Extract<ChatEvent, { type: 'user-message' }>
    expect(echo.message.displayText).toBe('/frontend-design tôi test')
    expect(echo.message.text).toContain('Use the `frontend-design` skill')
    expect(echo.message.text).toContain('User request:')
    expect(echo.message.text).toContain('tôi test')
    // Renderer shows displayText ?? text → the raw slash input.
    expect(echo.message.displayText ?? echo.message.text).toBe('/frontend-design tôi test')
  })

  it('queues displayText alongside the resolved text when a turn is running', async () => {
    const { manager, events } = await makeManager({ hangUntilAbort: true })
    const run = manager.send('a1', 'first')
    await new Promise<void>(resolve => {
      const t = setInterval(() => {
        if (events.some(e => e.type === 'turn-started')) {
          clearInterval(t)
          resolve()
        }
      }, 5)
    })
    manager.send('a1', 'Create an AGENTS.md file for this project', undefined, '/init queued')
    const queued = manager.listQueued('a1')
    expect(queued[0]?.displayText).toBe('/init queued')
    expect(queued[0]?.text).toContain('Create an AGENTS.md')
    // Stopping turn 1 drains the queue into a new hanging turn; stop again to release it.
    manager.stop('a1')
    await new Promise(r => setTimeout(r, 30))
    manager.stop('a1')
    await run
  })

  it('runs /new as a system command that creates a new session without calling the LLM', async () => {
    const { manager, events, createLlm } = await makeManager()
    expect(manager.listCommands('/proj').map(c => c.name)).toContain('new')
    const before = manager.listSessions('a1')[0]?.id
    createLlm.mockClear()
    await manager.runCommand('a1', 'new', '')
    const after = manager.listSessions('a1')[0]?.id
    expect(after).toBeDefined()
    expect(after).not.toBe(before)
    expect(events.some(e => e.type === 'session-created')).toBe(true)
    expect(createLlm).not.toHaveBeenCalled()
    expect(events.some(e => e.type === 'done')).toBe(false)
  })

  function runnerOf(manager: MeowAgentManager, agentId: string): SessionRunner {
    return (manager as unknown as { runners: Map<string, SessionRunner> }).runners.get(agentId)!
  }

  it('lists /compact as a built-in system command', async () => {
    const { manager } = await makeManager()
    const compact = manager.listCommands('/proj').find(c => c.name === 'compact')
    expect(compact?.type).toBe('system')
  })

  it('runs /compact while idle: summarizes with focus, no turn, no user bubble', async () => {
    const { manager, events, llmMessages } = await makeManager()
    await manager.send('a1', 'one')
    await manager.send('a1', 'two')
    await manager.send('a1', 'three')
    events.length = 0
    await manager.runCommand('a1', 'compact', 'keep the plan')
    const types = events.map(e => e.type)
    expect(types).toEqual(expect.arrayContaining(['compaction-start', 'compacted']))
    expect(types).not.toContain('turn-started')
    expect(types).not.toContain('user-message')
    expect(manager.isRunning('a1')).toBe(false)
    expect(manager.listMessages('a1')[0]?.text).toBe(COMPACTION_MARKER)
    expect(JSON.stringify(llmMessages[llmMessages.length - 1])).toContain('keep the plan')
  })

  it('queues a prompt sent during an idle /compact and runs it afterwards', async () => {
    const { manager, events } = await makeManager()
    const gate = deferred<void>()
    const spy = vi.spyOn(runnerOf(manager, 'a1'), 'compactNow').mockImplementation(async () => {
      await gate.promise
      return { kind: 'nothing' }
    })
    const p = manager.runCommand('a1', 'compact', '')
    await new Promise(r => setTimeout(r, 10))
    expect(manager.isRunning('a1')).toBe(true)
    await manager.send('a1', 'while compacting')
    expect(manager.listQueued('a1').map(q => q.text)).toContain('while compacting')
    gate.resolve()
    await p
    expect(spy).toHaveBeenCalledWith(undefined, expect.any(AbortSignal))
    expect(events.some(e => e.type === 'user-message' && e.message.text.includes('while compacting'))).toBe(true)
    expect(manager.isRunning('a1')).toBe(false)
  })

  it('stop() aborts an idle /compact', async () => {
    const { manager } = await makeManager()
    let seen: AbortSignal | undefined
    vi.spyOn(runnerOf(manager, 'a1'), 'compactNow').mockImplementation(async (_focus, signal) => {
      seen = signal
      await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true }))
      return { kind: 'aborted' }
    })
    const p = manager.runCommand('a1', 'compact', '')
    await new Promise(r => setTimeout(r, 10))
    manager.stop('a1')
    await p
    expect(seen?.aborted).toBe(true)
    expect(manager.isRunning('a1')).toBe(false)
  })

  it('defers /compact to the next step when a turn is running', async () => {
    const { manager, events } = await makeManager({ hangUntilAbort: true })
    const spy = vi.spyOn(runnerOf(manager, 'a1'), 'requestCompact')
    const run = manager.send('a1', 'first')
    await new Promise<void>(resolve => {
      const t = setInterval(() => {
        if (events.some(e => e.type === 'turn-started')) { clearInterval(t); resolve() }
      }, 5)
    })
    await manager.runCommand('a1', 'compact', 'focus text')
    expect(spy).toHaveBeenCalledWith('focus text')
    manager.stop('a1')
    await run
  })

  it('reports a missing API key instead of compacting', async () => {
    const cfgDir = mkdtempSync(path.join(tmpdir(), 'meow-mgr-nokey-'))
    const configPath = path.join(cfgDir, 'meow.json')
    writeFileSync(configPath, JSON.stringify({ provider: { test: { models: ['test-model'] } }, model: 'test' }))
    const { manager, events } = await makeManager({ configPath })
    await manager.runCommand('a1', 'compact', '')
    const error = events.find(e => e.type === 'error') as Extract<ChatEvent, { type: 'error' }> | undefined
    expect(error?.message).toContain('No provider/API key configured')
    expect(manager.isRunning('a1')).toBe(false)
  })

  it('stop() during an idle /compact does not clobber a newer turn', async () => {
    const { manager } = await makeManager({ hangUntilAbort: true })
    const gate = deferred<void>()
    vi.spyOn(runnerOf(manager, 'a1'), 'compactNow').mockImplementation(async (_focus, signal) => {
      await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true }))
      await gate.promise
      return { kind: 'aborted' }
    })
    const p = manager.runCommand('a1', 'compact', '')
    await new Promise(r => setTimeout(r, 10))
    expect(manager.isRunning('a1')).toBe(true)
    manager.stop('a1')
    const run = manager.send('a1', 'second')
    await new Promise(r => setTimeout(r, 10))
    expect(manager.isRunning('a1')).toBe(true)
    // Let the aborted compaction's finally run only after the new turn has claimed the slot.
    gate.resolve()
    await p
    expect(manager.isRunning('a1')).toBe(true)
    manager.stop('a1')
    await run
  })

  it('signals availability once an idle /compact releases the slot', async () => {
    const availableWhileRunning: boolean[] = []
    const ref: { manager?: MeowAgentManager } = {}
    const onAgentAvailable = vi.fn((agentId: string) => { availableWhileRunning.push(ref.manager!.isRunning(agentId)) })
    const { manager } = await makeManager({ onAgentAvailable })
    ref.manager = manager
    vi.spyOn(runnerOf(manager, 'a1'), 'compactNow').mockResolvedValue({ kind: 'nothing' })
    await manager.runCommand('a1', 'compact', '')
    expect(onAgentAvailable).toHaveBeenCalledTimes(1)
    expect(onAgentAvailable).toHaveBeenCalledWith('a1')
    expect(availableWhileRunning).toEqual([false])
  })

  it('does not signal availability when a newer turn owns the slot after stop()', async () => {
    const onAgentAvailable = vi.fn()
    const { manager } = await makeManager({ hangUntilAbort: true, onAgentAvailable })
    const gate = deferred<void>()
    vi.spyOn(runnerOf(manager, 'a1'), 'compactNow').mockImplementation(async (_focus, signal) => {
      await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true }))
      await gate.promise
      return { kind: 'aborted' }
    })
    const p = manager.runCommand('a1', 'compact', '')
    await new Promise(r => setTimeout(r, 10))
    manager.stop('a1')
    const run = manager.send('a1', 'second')
    await new Promise(r => setTimeout(r, 10))
    gate.resolve()
    await p
    expect(onAgentAvailable).not.toHaveBeenCalled()
    manager.stop('a1')
    await run
  })
  describe('idle auto-compaction', () => {
    type IdleInternals = {
      maybeCompactIdle(): Promise<void>
      lastUsageByAgent: Map<string, unknown>
      limitsService: { resolveLimits(...args: unknown[]): Promise<unknown> }
      running: Set<string>
    }

    async function idleSetup() {
      const { manager } = await makeManager()
      const internals = manager as unknown as IdleInternals
      internals.lastUsageByAgent.set('a1', { input: 200000, output: 0, total: 200000 })
      const gate = deferred<void>()
      vi.spyOn(internals.limitsService, 'resolveLimits').mockImplementation(async () => {
        await gate.promise
        return { context: 128000, output: 32000 }
      })
      const compactIdle = vi.spyOn(runnerOf(manager, 'a1'), 'compactIdle').mockResolvedValue(undefined)
      return { internals, gate, compactIdle }
    }

    it('compacts an idle session over the threshold', async () => {
      const { internals, gate, compactIdle } = await idleSetup()
      const p = internals.maybeCompactIdle()
      gate.resolve()
      await p
      expect(compactIdle).toHaveBeenCalledTimes(1)
    })

    it('skips the session when it became busy while its limits resolved', async () => {
      const { internals, gate, compactIdle } = await idleSetup()
      const p = internals.maybeCompactIdle()
      await new Promise(r => setTimeout(r, 10))
      internals.running.add('a1')
      gate.resolve()
      await p
      expect(compactIdle).not.toHaveBeenCalled()
      internals.running.delete('a1')
    })
  })
  it('rejects a second /compact while one is already in flight', async () => {
    const { manager, events } = await makeManager()
    const gate = deferred<void>()
    const compactNowSpy = vi.spyOn(runnerOf(manager, 'a1'), 'compactNow').mockImplementation(async () => {
      await gate.promise
      return { kind: 'nothing' }
    })
    const requestCompactSpy = vi.spyOn(runnerOf(manager, 'a1'), 'requestCompact')
    const p = manager.runCommand('a1', 'compact', 'first')
    await new Promise(r => setTimeout(r, 10))
    await manager.runCommand('a1', 'compact', 'second')
    expect(requestCompactSpy).not.toHaveBeenCalled()
    expect(events.some(e => e.type === 'notice' && e.text === '[meow] Compaction already in progress.')).toBe(true)
    expect(compactNowSpy).toHaveBeenCalledTimes(1)
    gate.resolve()
    await p
  })

  it('reports cost in the done event and accumulates session usage', async () => {
    const { manager, events, store } = await makeManager({
      partsQueue: [[{ kind: 'text', text: 'hi' }, { kind: 'finish', tokens: { input: 1000, output: 500, total: 1500 } }]]
    })
    manager.newSession('a1')
    await manager.send('a1', 'hello')
    const done = events.find(e => e.type === 'done') as Extract<ChatEvent, { type: 'done' }>
    expect(done.cost).toBeGreaterThan(0)
    const sessionId = manager.listSessions('a1')[0].id
    const usage = store.get(sessionId)?.usage
    expect(usage?.input).toBe(1000)
    expect(usage?.cost).toBeCloseTo(done.cost ?? 0, 10)
  })

  it('getContextInfo reports the config limit and the auto-compact threshold', async () => {
    const { manager } = await makeManager()
    const info = await manager.getContextInfo('a1')
    // config mặc định: maxContextTokens 128000, compaction.auto true, buffer
    // auto-scale 15% = 19200. Ngưỡng còn trừ output reserve (32000) vì phần
    // model sắp viết ra cũng chiếm context — bỏ qua nó thì prompt đầy cửa sổ
    // rồi bị từ chối giữa chừng.
    expect(info.limit).toBe(128000)
    expect(info.compactThreshold).toBe(76800)
    expect(info.sessionCost).toBe(0)
  })

  it('getContextInfo returns nulls for an unknown agent', async () => {
    const { manager } = await makeManager()
    expect(await manager.getContextInfo('nope')).toEqual({ limit: null, compactThreshold: null, sessionCost: 0 })
  })

  it('emits a usage event with the accumulated session cost', async () => {
    const { manager, events } = await makeManager({
      partsQueue: [[
        { kind: 'text', text: 'hi' },
        { kind: 'finish', tokens: { input: 1_000_000, output: 1_000_000, total: 2_000_000, cacheRead: 500_000 } }
      ]]
    })
    await manager.send('a1', 'hello')
    const usage = events.find(e => e.type === 'usage')
    expect(usage).toBeDefined()
    expect(usage?.type === 'usage' && usage.tokens.total).toBe(2_000_000)
    // giá test: input 1 $/M, output 2 $/M → 1 + 2 = 3 (cacheRead không có giá → 0)
    expect(usage?.type === 'usage' && usage.sessionCost).toBeCloseTo(3, 10)
    // "in" hiển thị gộp cache-read để khớp prompt_tokens của provider dashboard
    expect(usage?.type === 'usage' && usage.sessionTokens.input).toBe(1_500_000)
    expect(usage?.type === 'usage' && usage.sessionTokens.output).toBe(1_000_000)
  })

  it('bills the summary call of /compact to the session', async () => {
    const step = (text: string) => [{ kind: 'text' as const, text }, { kind: 'finish' as const, tokens: { input: 1000, output: 0, total: 1000 } }]
    const { manager, events } = await makeManager({ partsQueue: [step('a'), step('b'), step('c'), step('## Objective\nx')] })
    for (const text of ['one', 'two', 'three']) await manager.send('a1', text)
    events.length = 0
    await manager.runCommand('a1', 'compact', '')
    const usage = events.filter(e => e.type === 'usage')
    expect(events.some(e => e.type === 'compacted')).toBe(true)
    // Test price: input 1 $/M, so three turns and one summary cost 0.004.
    expect(usage).toEqual([expect.objectContaining({ outsideContext: true, sessionCost: expect.closeTo(0.004, 10) })])
    expect(manager.getStats().totalCost).toBeCloseTo(0.004, 10)
  })

  it('getStats aggregates usage across sessions', async () => {
    const { manager } = await makeManager({
      partsQueue: [
        [{ kind: 'text', text: 'a' }, { kind: 'finish', tokens: { input: 500, output: 300, total: 800, cacheRead: 200 } }],
        [{ kind: 'text', text: 'b' }, { kind: 'finish', tokens: { input: 200, output: 100, total: 300 } }]
      ]
    })
    await manager.send('a1', 'first')
    manager.newSession('a1')
    await manager.send('a1', 'second')
    const stats = manager.getStats()
    // totalTokens gồm cache-read (500+300+200) + (200+100) = 1300
    expect(stats.totalTokens).toBe(1300)
    expect(stats.totalCost).toBeGreaterThan(0)
    expect(stats.perModel['test-model']).toBeDefined()
    expect(stats.perModel['test-model'].tokens).toBe(1300)
    expect(stats.perSession).toHaveLength(2)
  })

  it('task tool resolves a requested subagent model to a dedicated llm', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-subagent-'))
    try {
      const configPath = path.join(dir, 'meow.json')
      writeFileSync(configPath, JSON.stringify({
        provider: {
          test: { apiKey: 'sk-test', models: ['test-model'] },
          p1: { apiKey: 'sk-p1', models: ['m1', 'm2'] }
        },
        model: 'test'
      }))
      const { manager, llmModels, createLlm } = await makeManager({
        configPath,
        partsQueue: [
          [
            { kind: 'tool-call', toolCallId: 'tc1', toolName: 'task', toolInput: { prompt: 'sub x', model: 'p1/m2' } },
            { kind: 'finish' }
          ],
          [{ kind: 'text', text: 'sub result' }, { kind: 'finish' }],
          [{ kind: 'text', text: 'done' }, { kind: 'finish' }]
        ]
      })
      manager.newSession('a1')
      await manager.send('a1', 'sub x')
      // The subagent ran on a dedicated p1 client using the requested m2 model.
      expect(createLlm.mock.calls.some(c => c[0] === 'p1' && c[1] === 'sk-p1')).toBe(true)
      expect(llmModels).toContain('m2')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('passes the active session affinity to a subagent started by the task tool', async () => {
    const { manager, llmAffinities } = await makeManager({
      partsQueue: [
        [
          { kind: 'tool-call', toolCallId: 'tc1', toolName: 'task', toolInput: { prompt: 'sub x' } },
          { kind: 'finish' }
        ],
        [{ kind: 'text', text: 'sub result' }, { kind: 'finish' }],
        [{ kind: 'text', text: 'done' }, { kind: 'finish' }]
      ]
    })
    const session = manager.newSession('a1')
    await manager.send('a1', 'sub x')
    const expected = sessionAffinity(session.id)
    // Parent step, the subagent's step, the parent's step after it.
    expect(llmAffinities).toEqual([expected, expected, expected])
  })

  it('routes a codex account agent through the account-scoped local endpoint', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-codex-'))
    try {
      const configPath = path.join(dir, 'meow.json')
      writeFileSync(configPath, JSON.stringify({
        provider: {
          codex: { models: ['gpt-5.3-codex'] }
        },
        model: 'codex'
      }))
      const connections: StubConnections = {
        getChatEndpoint: () => ({ baseUrl: 'http://127.0.0.1:43123/v1', apiKey: 'local-account-scoped-key' })
      }
      const { manager, createLlm } = await makeManager({ configPath, connections })
      manager.addAgent({
        id: 'codex-1', name: 'meow', templateId: 'meow', cwd: '/proj', kind: 'native',
        model: 'codex/gpt-5.3-codex', accountId: 'acct-a'
      })
      manager.setModel('codex-1', { provider: 'codex', accountId: 'acct-a', model: 'gpt-5.3-codex' })
      // register awaits resolveLimits before constructing the llm client, so
      // the fire-and-forget rebuild lands on the microtask queue.
      await new Promise(r => setTimeout(r, 0))
      expect(createLlm).toHaveBeenCalledWith(
        'codex',
        'local-account-scoped-key',
        'http://127.0.0.1:43123/v1',
        expect.objectContaining({ onReducedBudget: expect.any(Function) }),
        undefined,
        undefined
      )
      expect(createLlm.mock.calls.some(c => c[0] === 'codex' && c[1] === 'local-account-scoped-key')).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('uses only provider-synced Codex variants and revalidates the runner selection', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-codex-variants-'))
    try {
      const configPath = path.join(dir, 'meow.json')
      writeFileSync(configPath, JSON.stringify({ provider: { codex: { models: ['gpt-5.6'] } }, model: 'codex' }))
      const connections: StubConnections = {
        getChatEndpoint: () => ({ baseUrl: 'http://127.0.0.1:43123/v1', apiKey: 'local-key' }),
        getActiveCodexModels: vi.fn(async () => [{ provider: 'codex', accountId: 'acct-a', model: 'gpt-5.6', variants: ['low', 'ultra'] }]),
        getCodexVariantOptions: vi.fn(async (_accountId, _model, selected) =>
          selected === 'ultra' ? { openaiCompatible: { reasoningEffort: 'ultra' } } : undefined)
      }
      const { manager, llmVariants } = await makeManager({ configPath, connections })
      manager.addAgent({
        id: 'codex-variants', name: 'meow', templateId: 'meow', cwd: '/proj', kind: 'native',
        model: 'codex/gpt-5.6', accountId: 'acct-a'
      })
      expect(await manager.getAvailableVariants('codex-variants')).toEqual(['low', 'ultra'])
      manager.setVariant('codex-variants', 'ultra')
      await manager.send('codex-variants', 'use ultra')
      expect(llmVariants.at(-1)).toEqual({ openaiCompatible: { reasoningEffort: 'ultra' } })

      manager.setVariant('codex-variants', 'stale')
      await manager.send('codex-variants', 'validate stale effort')
      expect(manager.getVariant('codex-variants')).toBeUndefined()
      await manager.send('codex-variants', 'stale effort')
      expect(llmVariants.at(-1)).toBeUndefined()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('does not let an obsolete Codex registration restore a stale effort', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-codex-race-'))
    try {
      const configPath = path.join(dir, 'meow.json')
      writeFileSync(configPath, JSON.stringify({ provider: { codex: { models: ['gpt-5.6'] } }, model: 'codex' }))
      const ultra = deferred<Record<string, Record<string, unknown>> | undefined>()
      const getCodexVariantOptions = vi.fn(async (_accountId: string, _model: string, selected: string | undefined) =>
        selected === 'ultra' ? ultra.promise : undefined)
      const { manager, llmVariants } = await makeManager({
        configPath,
        connections: {
          getChatEndpoint: () => ({ baseUrl: 'http://127.0.0.1:43123/v1', apiKey: 'local-key' }),
          getActiveCodexModels: async () => [],
          getCodexVariantOptions
        }
      })
      manager.addAgent({
        id: 'codex-race', name: 'meow', templateId: 'meow', cwd: '/proj', kind: 'native',
        model: 'codex/gpt-5.6', accountId: 'acct-a'
      })
      await Promise.resolve()
      manager.setVariant('codex-race', 'ultra')
      await new Promise<void>(resolve => {
        const check = () => {
          if (getCodexVariantOptions.mock.calls.some(call => call[2] === 'ultra')) resolve()
          else queueMicrotask(check)
        }
        check()
      })
      manager.setVariant('codex-race', 'stale')
      ultra.resolve({ openaiCompatible: { reasoningEffort: 'ultra' } })
      await Promise.resolve()
      await manager.send('codex-race', 'do not use stale ultra')
      expect(manager.getVariant('codex-race')).toBeUndefined()
      expect(llmVariants.at(-1)).toBeUndefined()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('does not recreate an agent removed while Codex variant validation is pending', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-codex-remove-race-'))
    try {
      const configPath = path.join(dir, 'meow.json')
      writeFileSync(configPath, JSON.stringify({ provider: { codex: { models: ['gpt-5.6'] } }, model: 'codex' }))
      const ultra = deferred<Record<string, Record<string, unknown>> | undefined>()
      const getCodexVariantOptions = vi.fn(async (_accountId: string, _model: string, selected: string | undefined) =>
        selected === 'ultra' ? ultra.promise : undefined)
      const { manager } = await makeManager({
        configPath,
        connections: {
          getChatEndpoint: () => ({ baseUrl: 'http://127.0.0.1:43123/v1', apiKey: 'local-key' }),
          getActiveCodexModels: async () => [],
          getCodexVariantOptions
        }
      })
      manager.addAgent({
        id: 'codex-remove-race', name: 'meow', templateId: 'meow', cwd: '/proj', kind: 'native',
        model: 'codex/gpt-5.6', accountId: 'acct-a'
      })
      await Promise.resolve()
      manager.setVariant('codex-remove-race', 'ultra')
      await new Promise<void>(resolve => {
        const check = () => {
          if (getCodexVariantOptions.mock.calls.some(call => call[2] === 'ultra')) resolve()
          else queueMicrotask(check)
        }
        check()
      })
      manager.removeAgent('codex-remove-race')
      ultra.resolve({ openaiCompatible: { reasoningEffort: 'ultra' } })
      await Promise.resolve()
      expect(manager.isNative('codex-remove-race')).toBe(false)
      expect((manager as unknown as { runners: Map<string, unknown> }).runners.has('codex-remove-race')).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('never requires an api key for a codex account agent', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-codex-'))
    try {
      const configPath = path.join(dir, 'meow.json')
      writeFileSync(configPath, JSON.stringify({
        provider: { codex: { models: ['gpt-5.3-codex'] } },
        model: 'codex'
      }))
      const { manager, createLlm } = await makeManager({ configPath, connections: { getChatEndpoint: () => null } })
      manager.addAgent({
        id: 'codex-2', name: 'meow', templateId: 'meow', cwd: '/proj', kind: 'native',
        model: 'codex/gpt-5.3-codex', accountId: 'acct-a'
      })
      manager.setModel('codex-2', { provider: 'codex', accountId: 'acct-a', model: 'gpt-5.3-codex' })
      const config = (manager as unknown as { resolved: Map<string, unknown> }).resolved.get('codex-2') as { apiKey: string | null }
      expect(config.apiKey).toBeNull()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('task tool reports a requested subagent model with no api key', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-subagent-'))
    try {
      const configPath = path.join(dir, 'meow.json')
      writeFileSync(configPath, JSON.stringify({
        provider: {
          test: { apiKey: 'sk-test', models: ['test-model'] },
          p1: { apiKeyEnv: 'MEOW_UNSET_KEY', models: ['m1', 'm2'] }
        },
        model: 'test'
      }))
      const { manager, llmModels, createLlm, llmMessages } = await makeManager({
        configPath,
        partsQueue: [
          [
            { kind: 'tool-call', toolCallId: 'tc1', toolName: 'task', toolInput: { prompt: 'sub x', model: 'p1/m2' } },
            { kind: 'finish' }
          ],
          [{ kind: 'text', text: 'sub result' }, { kind: 'finish' }],
          [{ kind: 'text', text: 'done' }, { kind: 'finish' }]
        ]
      })
      manager.newSession('a1')
      await manager.send('a1', 'sub x')
      // No client is built for the keyless provider; the tool returns the error
      // to the parent, which continues on its own model.
      expect(createLlm.mock.calls.some(c => c[0] === 'p1')).toBe(false)
      expect(llmModels.every(m => m === 'test-model')).toBe(true)
      expect(JSON.stringify(llmMessages.at(-1))).toContain('has no API key configured')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('runs the next default subagent on the model selected after setModel', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-subagent-'))
    try {
      const configPath = path.join(dir, 'meow.json')
      writeFileSync(configPath, JSON.stringify({
        provider: {
          test: { apiKey: 'sk-test', models: ['test-model'] },
          other: { apiKey: 'sk-other', models: ['other-model'] }
        },
        model: 'test'
      }))
      const { manager, llmModels } = await makeManager({
        configPath,
        partsQueue: [
          [
            { kind: 'tool-call', toolCallId: 'tc1', toolName: 'task', toolInput: { prompt: 'sub x' } },
            { kind: 'finish' }
          ],
          [{ kind: 'text', text: 'sub result' }, { kind: 'finish' }],
          [{ kind: 'text', text: 'done' }, { kind: 'finish' }]
        ]
      })
      manager.newSession('a1')
      manager.setModel('a1', { provider: 'other', model: 'other-model' })
      await manager.send('a1', 'go')
      // Parent step, then the subagent it spawned, then the parent's next step.
      expect(llmModels).toEqual(['other-model', 'other-model', 'other-model'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('returns an unknown requested model as a tool error and keeps the turn going', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-subagent-'))
    try {
      const configPath = path.join(dir, 'meow.json')
      writeFileSync(configPath, JSON.stringify({
        provider: {
          test: { apiKey: 'sk-test', models: ['test-model'] },
          p1: { apiKey: 'sk-p1', models: ['m1', 'm2'] }
        },
        model: 'test'
      }))
      const { manager, events, llmMessages } = await makeManager({
        configPath,
        partsQueue: [
          [
            { kind: 'tool-call', toolCallId: 'tc1', toolName: 'task', toolInput: { prompt: 'sub x', model: 'ghost/nope' } },
            { kind: 'finish' }
          ],
          [{ kind: 'text', text: 'done' }, { kind: 'finish' }]
        ]
      })
      manager.newSession('a1')
      await manager.send('a1', 'go')
      const toolResult = JSON.stringify(llmMessages.at(-1))
      expect(toolResult).toContain('[meow] Model')
      expect(toolResult).toContain('ghost/nope')
      expect(toolResult).toContain('is not configured')
      expect(toolResult).toContain('test/test-model')
      // The parent took its next step and finished.
      expect(llmMessages).toHaveLength(2)
      expect(events.some(e => e.type === 'done')).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('emits a retry ChatEvent when the LLM client reports a retry', async () => {
    const { manager, events, onRetryCaptured } = await makeManager({
      partsQueue: [[{ kind: 'text', text: 'hi' }, { kind: 'finish' }]]
    })
    await manager.send('a1', 'hi')
    onRetryCaptured?.({ attempt: 2, maxAttempts: 10, delayMs: 300, unbounded: true })
    expect(events).toContainEqual({
      type: 'retry', agentId: 'a1', attempt: 2, maxAttempts: 10, delayMs: 300, unbounded: true
    })
  })
})

describe('MeowAgentManager resolveRequestedModel', () => {
  function configWith(providers: Array<[string, string[]]>): string {
    const cfgDir = mkdtempSync(path.join(tmpdir(), 'meow-mgr-requested-'))
    const cfgPath = path.join(cfgDir, 'meow.json')
    writeFileSync(cfgPath, JSON.stringify({
      provider: Object.fromEntries(providers.map(([id, models]) => [id, { apiKey: `sk-${id}`, models }])),
      model: providers[0]?.[0] ?? ''
    }))
    return cfgPath
  }

  it('resolves an exact provider/model reference', async () => {
    const { manager } = await makeManager()
    expect(await manager.resolveRequestedModel('test/test-model')).toEqual({ provider: 'test', model: 'test-model' })
    expect(await manager.resolveRequestedModel('test-model')).toEqual({ provider: 'test', model: 'test-model' })
  })

  it('resolves a fuzzy unique name', async () => {
    const { manager } = await makeManager({ configPath: configWith([['anthropic', ['claude-sonnet-4-5']]]) })
    expect(await manager.resolveRequestedModel('claude sonnet')).toEqual({
      provider: 'anthropic', model: 'claude-sonnet-4-5'
    })
  })

  it('lists the tied candidates when a requested model is ambiguous', async () => {
    const { manager } = await makeManager({
      configPath: configWith([['alpha', ['shared-model']], ['beta', ['shared-model']]])
    })
    await expect(manager.resolveRequestedModel('shared-model')).rejects.toThrow(
      /ambiguous.*alpha\/shared-model, beta\/shared-model/
    )
  })

  it('lists the available models when a requested model is unknown', async () => {
    const { manager } = await makeManager()
    await expect(manager.resolveRequestedModel('nope')).rejects.toThrow(/not configured.*test\/test-model/)
  })

  it('reports when no models are configured at all', async () => {
    const { manager } = await makeManager({ configPath: configWith([]) })
    await expect(manager.resolveRequestedModel('nope')).rejects.toThrow(
      '[meow] No models are configured. Add a provider in Settings.'
    )
  })
})

describe('MeowAgentManager subagents', () => {
  function configWithSubagentModel(): string {
    const cfgDir = mkdtempSync(path.join(tmpdir(), 'meow-mgr-sub-'))
    const cfgPath = path.join(cfgDir, 'meow.json')
    writeFileSync(cfgPath, JSON.stringify({
      provider: {
        test: { apiKey: 'sk-test', models: ['test-model'] },
        cheap: { apiKey: 'sk-cheap', models: ['cheap-model'] }
      },
      model: 'test',
      permission: { task: 'allow', read: 'allow' }
    }))
    return cfgPath
  }

  function spawnResearch(background: boolean): LlmStreamPart[] {
    return [{
      kind: 'tool-call',
      toolCallId: 't1',
      toolName: 'task',
      toolInput: { prompt: 'cheap task', model: 'cheap/cheap-model', background }
    }, { kind: 'finish' }]
  }

  it('bills subagent usage at the subagent model price', async () => {
    const { manager, events } = await makeManager({
      configPath: configWithSubagentModel(),
      prices: {
        'test/test-model': { input: 1, output: 2 },
        'cheap/cheap-model': { input: 1, output: 1 }
      },
      partsQueue: [
        spawnResearch(false),
        [{ kind: 'text', text: 'sub answer' }, { kind: 'finish', tokens: { input: 1000, output: 1000, total: 2000 } }],
        [{ kind: 'text', text: 'parent done' }, { kind: 'finish', tokens: { input: 0, output: 0, total: 0 } }]
      ]
    })
    await manager.send('a1', 'go')
    const costs = events.filter(e => e.type === 'usage').map(e => e.sessionCost)
    expect(costs.length).toBeGreaterThan(0)
    // 1000 in + 1000 out at cheap/cheap-model (1/1 per M) = 0.002; the parent
    // step costs 0. Billing at the parent price (1/2) would give 0.003.
    expect(costs[costs.length - 1]).toBeCloseTo(0.002, 6)
  })

  it('cancels a background subagent started in an earlier turn', async () => {
    const { manager, hangState } = await makeManager({
      configPath: configWithSubagentModel(),
      hangSubagentUntilAbort: true,
      partsQueue: [
        spawnResearch(true),
        [{ kind: 'text', text: 'parent done' }, { kind: 'finish' }]
      ]
    })
    await manager.send('a1', 'go')
    // The turn's controller is gone, but the background subagent is still alive.
    expect(hangState.resolved).toBe(0)
    manager.stop('a1')
    await new Promise(r => setTimeout(r, 20))
    expect(hangState.resolved).toBe(1)
  })

  it('delivers a background subagent result to the session that spawned it', async () => {
    const { manager, store, hangState } = await makeManager({
      configPath: configWithSubagentModel(),
      hangSubagentUntilAbort: true,
      partsQueue: [
        spawnResearch(true),
        [{ kind: 'text', text: 'parent done' }, { kind: 'finish' }]
      ]
    })
    await manager.send('a1', 'go')
    const spawned = manager.listSessions('a1')[0]
    manager.newSession('a1')
    await new Promise(r => setTimeout(r, 20))
    expect(hangState.resolved).toBe(1)
    const items = store.get(spawned.id)?.items ?? []
    const texts = items
      .filter((i): i is { kind: 'message'; message: { role: 'assistant'; text: string } } => i.kind === 'message')
      .map(i => i.message.text)
    expect(texts.some(t => t.includes('background answer'))).toBe(true)
  })

  it('preserves image attachments when running a slash command', async () => {
    const { manager, store } = await makeManager({
      partsQueue: [[{ kind: 'text', text: 'response' }, { kind: 'finish' }]]
    })
    const images = [{ mediaType: 'image/png', dataUrl: 'data:image/png;base64,xyz' }]
    await manager.runCommand('a1', 'init', 'arg', images)
    const sessions = manager.listSessions('a1')
    expect(sessions.length).toBe(1)
    const items = store.get(sessions[0].id)?.items ?? []
    const userMsg = items.find((i): i is { kind: 'message'; message: { role: 'user'; images?: unknown[] } } =>
      i.kind === 'message' && i.message.role === 'user'
    )
    expect(userMsg?.message.images).toEqual(images)
  })

  it('handles draft session model pre-filling and applies model to new agent', async () => {
    const { manager } = await makeManager()
    const initialModel = manager.getAgentModel(DRAFT_SESSION_ID)
    expect(initialModel).not.toBeNull()

    const customModel = { provider: 'test', model: 'test-model' }
    manager.setModel(DRAFT_SESSION_ID, customModel)
    expect(manager.getAgentModel(DRAFT_SESSION_ID)).toEqual(customModel)

    manager.addAgent({ id: 'draft-created', name: 'New session', templateId: 'meow', cwd: '/proj', kind: 'native' })
    expect(manager.getAgentModel('draft-created')).toEqual(customModel)

    expect(manager.getAgentModel(DRAFT_SESSION_ID)).toEqual(initialModel)
  })

  it('persists lastUsedModel when setModel is called and resolves it for draft sessions', async () => {
    const { manager } = await makeManager()
    await manager.saveSettings({
      providers: [
        { id: 'openai', apiKey: 'sk-123', models: ['gpt-4o'] },
        { id: 'anthropic', apiKey: 'sk-456', models: ['claude-3-7-sonnet'] }
      ],
      defaultProvider: 'openai',
      agents: [],
      permission: {},
      mcp: {},
      maxSteps: 100,
      compaction: { auto: true, tailTurns: 2 },
      toolOutput: { maxBytes: 51200, maxLines: 2000 },
      lsp: { enabled: true, diagnosticsTimeoutMs: 3000 }
    })

    manager.setModel('agent-1', { provider: 'anthropic', model: 'claude-3-7-sonnet' })

    const draftModel = manager.getAgentModel(DRAFT_SESSION_ID)
    expect(draftModel).toEqual({ provider: 'anthropic', model: 'claude-3-7-sonnet' })
  })

  it('defaultSessionModel prefers the last used model', async () => {
    const { manager } = await makeManager()
    await manager.saveSettings({
      providers: [
        { id: 'openai', apiKey: 'sk-123', models: ['gpt-4o'] },
        { id: 'anthropic', apiKey: 'sk-456', models: ['claude-3-7-sonnet'] }
      ],
      defaultProvider: 'openai',
      agents: [],
      permission: {},
      mcp: {},
      maxSteps: 100,
      compaction: { auto: true, tailTurns: 2 },
      toolOutput: { maxBytes: 51200, maxLines: 2000 },
      lsp: { enabled: true, diagnosticsTimeoutMs: 3000 }
    })
    manager.setModel('agent-1', { provider: 'anthropic', model: 'claude-3-7-sonnet' })
    expect(manager.defaultSessionModel()).toEqual({ provider: 'anthropic', model: 'claude-3-7-sonnet' })
  })

  it('defaultSessionModel falls back to the default provider when the last used provider is gone', async () => {
    const { manager } = await makeManager()
    const settings = {
      defaultProvider: 'openai',
      agents: [],
      permission: {},
      mcp: {},
      maxSteps: 100,
      compaction: { auto: true, tailTurns: 2 },
      toolOutput: { maxBytes: 51200, maxLines: 2000 },
      lsp: { enabled: true, diagnosticsTimeoutMs: 3000 }
    }
    await manager.saveSettings({
      ...settings,
      providers: [
        { id: 'openai', apiKey: 'sk-123', models: ['gpt-4o'] },
        { id: 'anthropic', apiKey: 'sk-456', models: ['claude-3-7-sonnet'] }
      ]
    })
    manager.setModel('agent-1', { provider: 'anthropic', model: 'claude-3-7-sonnet' })
    await manager.saveSettings({ ...settings, providers: [{ id: 'openai', apiKey: 'sk-123', models: ['gpt-4o'] }] })
    expect(manager.defaultSessionModel()?.provider).toBe('openai')
  })
})

describe('MeowAgentManager draft session file suggestions', () => {
  it('resolves @-file suggestions for a draft session from the active project path', async () => {
    const { manager } = await makeManager()
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-draft-suggest-'))
    try {
      mkdirSync(path.join(dir, 'src'), { recursive: true })
      writeFileSync(path.join(dir, 'src', 'a.ts'), 'x')
      manager.setProjectPath(dir)
      const items = await manager.suggestFiles(DRAFT_SESSION_ID, 'src/')
      expect(items.map(i => i.path)).toContain('src/a.ts')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('still returns nothing for an unknown session id', async () => {
    const { manager } = await makeManager()
    manager.setProjectPath('/proj')
    expect(await manager.suggestFiles('nope', 'src/')).toEqual([])
  })
})

describe('MeowAgentManager output cap', () => {
  it('always sends a bounded max_tokens when no limit is configured or known', async () => {
    const cfgDir = mkdtempSync(path.join(tmpdir(), 'meow-mgr-wire-'))
    const cfgPath = path.join(cfgDir, 'meow.json')
    writeFileSync(cfgPath, JSON.stringify({
      provider: { test: { apiKey: 'sk-test', models: ['test-model'] } },
      model: 'test'
    }))
    const { manager, llmOutputCaps } = await makeManager({ configPath: cfgPath })
    await manager.send('a1', 'hello')
    expect(llmOutputCaps[0]).toBe(32000)
  })

  it('caps max_tokens at half the context window for small-context models', async () => {
    const cfgDir = mkdtempSync(path.join(tmpdir(), 'meow-mgr-wire-'))
    const cfgPath = path.join(cfgDir, 'meow.json')
    writeFileSync(cfgPath, JSON.stringify({
      provider: { test: { apiKey: 'sk-test', models: ['test-model'] } },
      model: 'test',
      maxContextTokens: 32768
    }))
    const { manager, llmOutputCaps } = await makeManager({ configPath: cfgPath })
    await manager.send('a1', 'hello')
    expect(llmOutputCaps[0]).toBe(16384)
  })

  it('passes an explicit maxOutputTokens override through unchanged', async () => {
    const cfgDir = mkdtempSync(path.join(tmpdir(), 'meow-mgr-wire-'))
    const cfgPath = path.join(cfgDir, 'meow.json')
    writeFileSync(cfgPath, JSON.stringify({
      provider: { test: { apiKey: 'sk-test', models: ['test-model'] } },
      model: 'test',
      maxOutputTokens: 50000
    }))
    const { manager, llmOutputCaps } = await makeManager({ configPath: cfgPath })
    await manager.send('a1', 'hello')
    expect(llmOutputCaps[0]).toBe(50000)
  })
})

describe('MeowAgentManager sampling', () => {
  it('hands meow.json sampling overrides to the LLM client', async () => {
    const cfgDir = mkdtempSync(path.join(tmpdir(), 'meow-mgr-sampling-'))
    const cfgPath = path.join(cfgDir, 'meow.json')
    writeFileSync(cfgPath, JSON.stringify({
      provider: { test: { apiKey: 'sk-test', models: ['test-model'] } },
      model: 'test',
      sampling: { 'test-*': { temperature: 0.3 } }
    }))
    const { createLlm } = await makeManager({ configPath: cfgPath })
    expect((createLlm.mock.calls[0] as unknown[])[5]).toEqual({ 'test-*': { temperature: 0.3 } })
  })
})
