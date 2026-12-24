import { describe, expect, it, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createTaskTool } from '../../src/main/agent/tools/task'
import { createDefaultTools } from '../../src/main/agent/tools/registry'
import { BUILTIN_ROLES } from '../../src/main/agent/subagent-roles'
import { PARALLEL_TOOLS_NOTE } from '../../src/main/agent/prompt'
import type { ToolPermissionContext } from '../../src/main/agent/permission'
import type { LlmClient, LlmStreamOptions, LlmStreamPart } from '../../src/main/agent/llm'
import type { ToolContext, SubagentToolEvent, ToolDefinition } from '../../src/main/agent/tools/types'

const { subagentRunners } = vi.hoisted(() => ({
  subagentRunners: [] as Array<{ agentId: string; turn?: number; hasHooks: boolean }>
}))

vi.mock('../../src/main/agent/loop', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/main/agent/loop')>()
  return {
    ...actual,
    SessionRunner: class extends actual.SessionRunner {
      constructor(deps: ConstructorParameters<typeof actual.SessionRunner>[0]) {
        super(deps)
        subagentRunners.push({ agentId: deps.agentId, turn: deps.turn, hasHooks: Boolean(deps.hooks) })
      }
    }
  }
})

const dirs: string[] = []

function tempDir(): string {
  const d = mkdtempSync(path.join(tmpdir(), 'meow-task-'))
  dirs.push(d)
  return d
}

function agentProject(name: string, tools: string): string {
  const cwd = tempDir()
  mkdirSync(path.join(cwd, '.meow', 'agents'), { recursive: true })
  writeFileSync(
    path.join(cwd, '.meow', 'agents', `${name}.md`),
    ['---', `name: ${name}`, `tools: ${tools}`, '---', `You are ${name}.`].join('\n')
  )
  return cwd
}

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
  subagentRunners.length = 0
})

function stubLlm(partsQueue: LlmStreamPart[][], onRequest?: (req: LlmStreamOptions) => void): LlmClient {
  return {
    async *stream(request: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
      onRequest?.(request)
      const parts = partsQueue.shift() ?? [{ kind: 'text', text: 'ok' }, { kind: 'finish' }]
      for (const p of parts) yield p
    }
  }
}

class StubLlm implements LlmClient {
  calls: LlmStreamOptions[] = []

  async *stream(opts: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
    this.calls.push(opts)
    yield { kind: 'text', text: 'sub result' }
    yield { kind: 'finish' }
  }
}

function stubTool(name: string): ToolDefinition {
  return { name, description: name, schema: { parse: () => ({}) } as never, run: async () => ({ output: 'x' }) }
}

function allowAll(mode: 'build' | 'plan' = 'build'): () => ToolPermissionContext {
  return () => ({ mode, rules: { '*': 'allow' }, isSavedAllow: () => false, canPrompt: true })
}

const ctx: ToolContext = { cwd: '', ask: async () => null }

describe('task subagent roles', () => {
  it('defines the single built-in subagent role', () => {
    expect(BUILTIN_ROLES.map(r => r.name)).toEqual(['subagent'])
  })

  it('a role without the write tool cannot write', async () => {
    const dir = agentProject('reader', 'read')
    ctx.cwd = dir
    const tool = createTaskTool({
      llm: stubLlm([[{ kind: 'tool-call', toolCallId: 'c1', toolName: 'write', toolInput: { file_path: 'x', content: 'y' } }, { kind: 'finish' }]]),
      model: 'm',
      tools: createDefaultTools(),
      permission: allowAll()
    })
    const r = await tool.run({ description: 'try write', prompt: 'write x', subagent_type: 'reader' }, ctx)
    expect(existsSync(path.join(dir, 'x'))).toBe(false)
    expect(r.output).toBeTruthy()
  })

  it('default subagent can write files', async () => {
    const dir = tempDir()
    ctx.cwd = dir
    const tool = createTaskTool({
      llm: stubLlm([
        [{ kind: 'tool-call', toolCallId: 'c1', toolName: 'write', toolInput: { file_path: 'a.txt', content: 'hi' } }, { kind: 'finish' }],
        [{ kind: 'text', text: 'DONE - wrote a.txt' }, { kind: 'finish' }]
      ]),
      model: 'm',
      tools: createDefaultTools(),
      permission: allowAll()
    })
    const r = await tool.run({ description: 'write file', prompt: 'write a.txt' }, ctx)
    expect(readFileSync(path.join(dir, 'a.txt'), 'utf-8')).toBe('hi')
    expect(r.output).toContain('DONE - wrote a.txt')
    expect(r.output).toMatch(/<task id=/)
  })

  it('resumes a subagent session via task_id', async () => {
    const dir = tempDir()
    ctx.cwd = dir
    const requests: string[][] = []
    const llm = stubLlm([
      [{ kind: 'text', text: 'step one result' }, { kind: 'finish' }],
      [{ kind: 'text', text: 'step two result' }, { kind: 'finish' }]
    ], req => requests.push(req.messages.map(m => JSON.stringify(m.content))))
    const tool = createTaskTool({ llm, model: 'm', tools: createDefaultTools(), permission: allowAll() })
    const r1 = await tool.run({ description: 'one', prompt: 'do one' }, ctx)
    const id = /<task id="([^"]+)"/.exec(r1.output ?? '')?.[1]
    expect(id).toBeTruthy()
    const r2 = await tool.run({ description: 'two', prompt: 'do two', task_id: id }, ctx)
    expect(r2.output).toContain('step two result')
    const resumed = requests[1] ?? []
    expect(resumed.some(c => c.includes('step one result'))).toBe(true)
    expect(resumed.some(c => c.includes('do two'))).toBe(true)
  })

  it('constructs the subagent SessionRunner with a real agentId and parent turn', async () => {
    const tool = createTaskTool({
      llm: stubLlm([[{ kind: 'text', text: 'ok' }, { kind: 'finish' }]]),
      model: 'm',
      tools: createDefaultTools(),
      permission: allowAll()
    })
    await tool.run(
      { description: 'explore', prompt: 'find it' },
      { ...ctx, turn: 7 }
    )
    expect(subagentRunners).toHaveLength(1)
    expect(subagentRunners[0].agentId).toMatch(/^sub-subagent-/)
    expect(subagentRunners[0].agentId).not.toBe('sub')
    expect(subagentRunners[0].turn).toBe(7)
  })

  // A subagent that could skip PreToolUse would be a hole in the policy.
  it('passes the parent hooks provider to the subagent runner', async () => {
    const hooks = () => ({
      runPreToolUse: async () => ({}),
      runPostToolUse: async () => ({}),
      runStop: async () => ({ block: false }),
      runUserPromptSubmit: async () => ({}),
      runSessionStart: async () => ({}),
      runSubagentStop: async () => ({ block: false }),
      runPreCompact: async () => {},
      runSessionEnd: async () => {}
    })
    const tool = createTaskTool({
      llm: stubLlm([[{ kind: 'text', text: 'ok' }, { kind: 'finish' }]]),
      model: 'm',
      tools: createDefaultTools(),
      permission: allowAll(),
      hooks
    })
    await tool.run({ description: 'explore', prompt: 'find it' }, ctx)
    expect(subagentRunners[0].hasHooks).toBe(true)
  })

  it('stores sub-agent images through the parent call and reports them to the pane', async () => {
    const image = { path: 'a.jpg', mimeType: 'image/jpeg', width: 1, height: 1 }
    const saveImage = vi.fn(async () => image)
    const shot: ToolDefinition = {
      name: 'read', description: 'read', schema: { parse: () => ({}) } as never,
      run: async (_input, c) => ({ output: 'x', images: [(await c.saveImage!(new Uint8Array(), 'image/png'))!] })
    }
    const events: SubagentToolEvent[] = []
    const tool = createTaskTool({
      llm: stubLlm([[{ kind: 'tool-call', toolCallId: 'c1', toolName: 'read', toolInput: {} }, { kind: 'finish' }]]),
      model: 'm', tools: new Map([['read', shot]]), permission: allowAll()
    })
    await tool.run({ description: 'look', prompt: 'look' }, { ...ctx, saveImage, emitSubagent: (_id, e) => events.push(e) })
    expect(saveImage).toHaveBeenCalledTimes(1)
    expect(events.find(e => e.sub === 'tool-end')?.toolImages).toEqual([image])
  })

  it('sends tool images by what the sub-agent model accepts, not the parent model', async () => {
    const image = { path: 'a.jpg', mimeType: 'image/jpeg', width: 1, height: 1 }
    const shot: ToolDefinition = {
      name: 'read', description: 'read', schema: { parse: () => ({}) } as never, run: async () => ({ output: 'x', images: [image] })
    }
    const sentImage = async (parent: boolean, sub?: boolean): Promise<boolean> => {
      const requests: string[] = []
      const llm = stubLlm(
        [[{ kind: 'tool-call', toolCallId: 'c1', toolName: 'read', toolInput: {} }, { kind: 'finish' }]],
        req => requests.push(JSON.stringify(req.messages))
      )
      const tool = createTaskTool({
        llm, model: 'm', tools: new Map([['read', shot]]), permission: allowAll(),
        acceptsImages: () => parent, loadImage: () => 'QUJD',
        resolveModel: async () => ({ provider: 'p', model: 'other', llm, acceptsImages: () => sub === true })
      })
      await tool.run({ description: 'look', prompt: 'look', ...(sub === undefined ? {} : { model: 'other' }) }, ctx)
      return requests[1].includes('QUJD')
    }
    expect(await sentImage(true)).toBe(true)
    expect(await sentImage(false)).toBe(false)
    expect(await sentImage(true, false)).toBe(false)
    expect(await sentImage(false, true)).toBe(true)
  })

  it('leaves the subagent without hooks when the parent has none', async () => {
    const tool = createTaskTool({
      llm: stubLlm([[{ kind: 'text', text: 'ok' }, { kind: 'finish' }]]),
      model: 'm',
      tools: createDefaultTools(),
      permission: allowAll()
    })
    await tool.run({ description: 'explore', prompt: 'find it' }, ctx)
    expect(subagentRunners[0].hasHooks).toBe(false)
  })

  it('appends the parallel-tools note to every subagent system prompt', async () => {
    const llm = new StubLlm()
    const tool = createTaskTool({
      llm,
      model: 'm',
      tools: createDefaultTools(),
      permission: allowAll()
    })
    await tool.run({ description: 'explore', prompt: 'find it' }, { ...ctx, cwd: tempDir() })
    expect(llm.calls[0]?.system).toContain(PARALLEL_TOOLS_NOTE)
    expect(subagentRunners[0].agentId).toMatch(/^sub-subagent-/)

    const custom = new StubLlm()
    const customTool = createTaskTool({
      llm: custom,
      model: 'm',
      tools: new Map([['read', stubTool('read')]]),
      permission: allowAll()
    })
    const dir = agentProject('reader', 'read')
    await customTool.run({ prompt: 'x', subagent_type: 'reader' }, { cwd: dir, ask: async () => null })
    expect(custom.calls[0]?.system).toContain('You are reader.')
    expect(custom.calls[0]?.system).toContain(PARALLEL_TOOLS_NOTE)
  })

  it('resolves the parent affinity when the subagent starts, so a later session switch does not change it', async () => {
    let current = 'ses_first'
    let resolutions = 0
    const affinities: Array<string | undefined> = []
    let calls = 0
    const llm: LlmClient = {
      async *stream(req: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
        affinities.push(req.affinity)
        current = 'ses_second'
        calls++
        if (calls === 1) yield { kind: 'tool-call', toolCallId: 'c1', toolName: 'read', toolInput: {} }
        else yield { kind: 'text', text: 'done' }
        yield { kind: 'finish' }
      }
    }
    const tool = createTaskTool({
      llm,
      model: 'm',
      tools: new Map([['read', stubTool('read')]]),
      permission: allowAll(),
      affinity: () => {
        resolutions++
        return current
      }
    })
    const r = await tool.run({ prompt: 'x' }, { cwd: tempDir(), ask: async () => null })
    expect(r.error).toBeUndefined()
    expect(resolutions).toBe(1)
    expect(affinities).toEqual(['ses_first', 'ses_first'])
  })

  it('emits subagent events with parentTaskId from the parent task context', async () => {
    const events: Array<{ taskId: string } & SubagentToolEvent> = []
    const tool = createTaskTool({
      llm: stubLlm([[{ kind: 'text', text: 'ok' }, { kind: 'finish' }]]),
      model: 'm',
      tools: createDefaultTools(),
      permission: allowAll()
    })
    await tool.run(
      { description: 'explore', prompt: 'go' },
      { ...ctx, taskId: 'parent-1', emitSubagent: (taskId, e) => events.push({ taskId, ...e }) }
    )
    expect(events.length).toBeGreaterThan(0)
    const delta = events.find(e => e.sub === 'delta')
    expect(delta?.parentTaskId).toBe('parent-1')
    const done = events.find(e => e.sub === 'done')
    expect(done?.parentTaskId).toBe('parent-1')
  })

  it('runs a role defined by a project file', async () => {
    const cwd = mkdtempSync(path.join(tmpdir(), 'meow-task-'))
    dirs.push(cwd)
    mkdirSync(path.join(cwd, '.meow', 'agents'), { recursive: true })
    writeFileSync(
      path.join(cwd, '.meow', 'agents', 'auditor.md'),
      ['---', 'name: auditor', 'tools: read, grep', '---', 'You audit.'].join('\n')
    )
    const llm = new StubLlm()
    const task = createTaskTool({
      llm,
      model: 'm',
      tools: new Map([['read', stubTool('read')], ['grep', stubTool('grep')], ['bash', stubTool('bash')]]),
      permission: allowAll()
    })
    const r = await task.run({ prompt: 'x', subagent_type: 'auditor' }, { cwd, ask: async () => null })
    expect(r.error).toBeUndefined()
    expect(llm.calls[0]?.system).toContain('You audit.')
    expect((llm.calls[0]?.tools ?? []).map(t => t.name).sort()).toEqual(['grep', 'read'])
  })

  it('rejects an unknown role and names the valid ones', async () => {
    const task = createTaskTool({
      llm: new StubLlm(),
      model: 'm',
      tools: new Map([['read', stubTool('read')]]),
      permission: allowAll()
    })
    const r = await task.run({ prompt: 'x', subagent_type: 'nope' }, { cwd: '/proj', ask: async () => null })
    expect(r.error).toContain('nope')
    expect(r.error).toContain('subagent')
  })

  it('lets plan mode reach the task tool at all', async () => {
    const { PLAN_RULES } = await import('../../src/main/agent/permission')
    expect(PLAN_RULES.task).toBe('allow')
  })

  it('narrows the subagent to plan-safe tools in plan mode', async () => {
    const names: string[] = []
    const tool = createTaskTool({
      llm: stubLlm(
        [[{ kind: 'text', text: 'ok' }, { kind: 'finish' }]],
        req => names.push(...(req.tools ?? []).map(t => t.name))
      ),
      model: 'm',
      tools: createDefaultTools(),
      permission: allowAll('plan')
    })
    const r = await tool.run({ prompt: 'x' }, { cwd: tempDir(), ask: async () => null })
    expect(r.error).toBeUndefined()
    expect(names).toContain('read')
    for (const denied of ['write', 'edit', 'apply-patch', 'git']) expect(names).not.toContain(denied)
  })

  it('never hands the excluded tools to the subagent', async () => {
    const names: string[] = []
    const tool = createTaskTool({
      llm: stubLlm(
        [[{ kind: 'text', text: 'ok' }, { kind: 'finish' }]],
        req => names.push(...(req.tools ?? []).map(t => t.name))
      ),
      model: 'm',
      tools: createDefaultTools(),
      permission: allowAll()
    })
    await tool.run({ prompt: 'x' }, { cwd: tempDir(), ask: async () => null })
    expect(names).toContain('write')
    for (const excluded of ['todowrite', 'question', 'monitor']) expect(names).not.toContain(excluded)
  })
})
describe('subagent prompts', () => {
  function askerProject(): string {
    const dir = tempDir()
    mkdirSync(path.join(dir, '.meow', 'agents'), { recursive: true })
    writeFileSync(path.join(dir, '.meow', 'agents', 'asker.md'), [
      '---',
      'name: asker',
      'description: runs a command',
      'tools: bash',
      '---',
      'Ask once, then continue.'
    ].join('\n'))
    return dir
  }

  // bash is the only tool a subagent can reach a permission prompt through:
  // `question` is never handed to a subagent.
  const askBash = (): ToolPermissionContext => ({
    mode: 'build', rules: { bash: 'ask' }, isSavedAllow: () => false, canPrompt: true
  })

  const stubBash = (): ToolDefinition => ({
    name: 'bash', description: 'bash', schema: { parse: () => ({}) } as never, run: async () => ({ output: 'ran' })
  })

  const bashTurns = (): LlmStreamPart[][] => [
    [{ kind: 'tool-call', toolCallId: 'c1', toolName: 'bash', toolInput: { command: 'ls' } }, { kind: 'finish' }],
    [{ kind: 'text', text: 'done' }, { kind: 'finish' }]
  ]

  it('denies ctx.ask in a background subagent instead of parking a prompt', async () => {
    const dir = askerProject()
    const askSpy = vi.fn(async () => null)
    let resolveResult!: (text: string) => void
    const result = new Promise<string>(resolve => { resolveResult = resolve })
    const tool = createTaskTool({
      llm: stubLlm(bashTurns()),
      model: 'm',
      tools: new Map([['bash', stubBash()]]),
      permission: askBash,
      ask: askSpy,
      onBackgroundResult: (_id, text) => resolveResult(text)
    })
    const r = await tool.run(
      { description: 'bg ask', prompt: 'ask', subagent_type: 'asker', background: true },
      { ...ctx, cwd: dir }
    )
    expect(r.output).toContain('running in background')
    expect(await result).toBe('done')
    expect(askSpy).not.toHaveBeenCalled()
  })

  it('lets a foreground subagent bubble its ask to the parent', async () => {
    const dir = askerProject()
    const askSpy = vi.fn(async () => ({ allow: true }))
    const tool = createTaskTool({
      llm: stubLlm(bashTurns()),
      model: 'm',
      tools: new Map([['bash', stubBash()]]),
      permission: askBash,
      ask: askSpy
    })
    const r = await tool.run({ description: 'fg ask', prompt: 'ask', subagent_type: 'asker' }, { ...ctx, cwd: dir })
    expect(askSpy).toHaveBeenCalledTimes(1)
    expect(r.output).toContain('done')
  })
})
