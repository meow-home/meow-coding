import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { formatToolError, LOW_GAIN_COMPACT, MAX_INTERRUPT_RETRIES, MAX_STOP_BLOCKS, NOTHING_TO_COMPACT, SessionRunner } from '../../src/main/agent/loop'
import { CLEARED_OUTPUT, COMPACTION_MARKER, COMPACTION_SYSTEM } from '../../src/main/agent/compact'
import type { LoopDeps } from '../../src/main/agent/loop'
import type { LlmClient, LlmStreamOptions, LlmStreamPart } from '../../src/main/agent/llm'
import type { ToolDefinition, ToolRunResult } from '../../src/main/agent/tools/types'
import type { HooksRunner, PostToolUseResult, PreToolUseResult, StopResult } from '../../src/main/agent/hooks'
import type { TranscriptItem } from '../../src/main/agent/message'
import type { ChatEvent, ChatMessage, ChatTurnContext, TodoItem, ToolCallData } from '../../src/shared/types'
import { TODO_NUDGE_AFTER_CALLS, todoCarryOverNote } from '../../src/main/agent/todo-nudge'
import { renderContext, renderContextUpdate } from '../../src/main/agent/turn-context'
import { questionTool } from '../../src/main/agent/tools/question'

class StubLlm implements LlmClient {
  queue: LlmStreamPart[][] = []
  calls: LlmStreamOptions[] = []

  async *stream(opts: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
    this.calls.push(opts)
    const parts = this.queue.shift() ?? [
      { kind: 'tool-call' as const, toolCallId: 'tc-auto', toolName: 'todowrite', toolInput: { todos: [] } },
      { kind: 'finish' as const }
    ]
    for (const p of parts) yield p
  }
}

function stubTool(name: string, run?: ToolDefinition['run']): ToolDefinition {
  return {
    name,
    description: name,
    schema: { parse: () => ({}) } as never,
    run: run ?? (async () => ({ output: `${name} ran` }))
  }
}

interface Harness {
  runner: SessionRunner
  events: ChatEvent[]
  items: TranscriptItem[]
  llm: StubLlm
  ask: ReturnType<typeof vi.fn>
  decide: ReturnType<typeof vi.fn>
  appended: { messages: number; tools: number }
}

function makeHarness(overrides: Partial<LoopDeps> = {}): Harness {
  const llm = new StubLlm()
  const items: TranscriptItem[] = []
  const events: ChatEvent[] = []
  const appended = { messages: 0, tools: 0 }
  const ask = vi.fn(async () => null)
  const decide = vi.fn(() => 'allow' as const)
  const deps: LoopDeps = {
    agentId: 'a1',
    model: 'test-model',
    system: 'You are a test agent.',
    cwd: '/proj',
    llm,
    tools: new Map<string, ToolDefinition>(),
    decidePermission: decide,
    ask,
    maxSteps: 10,
    onEvent: (e) => events.push(e),
    getItems: () => items,
    appendMessage: (m: ChatMessage) => {
      items.push({ kind: 'message', message: m })
      appended.messages++
    },
    appendTool: (t: ToolCallData) => {
      items.push({ kind: 'tool', tool: t })
      appended.tools++
    },
    ...overrides
  }
  return { runner: new SessionRunner(deps), events, items, llm, ask, decide, appended }
}

function textParts(...texts: string[]): LlmStreamPart[] {
  return [...texts.map(t => ({ kind: 'text' as const, text: t })), { kind: 'finish' as const }]
}

describe('formatToolError', () => {
  it('returns Error.message for Error instances', () => {
    expect(formatToolError(new Error('boom'))).toBe('boom')
  })

  it('passes plain strings through', () => {
    expect(formatToolError('boom')).toBe('boom')
  })

  it('JSON-stringifies plain objects instead of "[object Object]"', () => {
    expect(formatToolError({ code: 42, msg: 'x' })).toBe('{"code":42,"msg":"x"}')
  })

  it('falls back to String() for unserializable values', () => {
    expect(formatToolError(null)).toBe('null')
    const circular: Record<string, unknown> = {}
    circular.self = circular
    expect(formatToolError(circular)).toBe('[object Object]')
  })
})

describe('SessionRunner', () => {
  it('streams a text-only turn and finishes complete', async () => {
    const h = makeHarness()
    h.llm.queue = [textParts('hel', 'lo')]
    h.runner.run()
    await new Promise(r => setTimeout(r, 20))
    expect(h.events.map(e => e.type)).toEqual(['step-start', 'text-delta', 'text-delta', 'done'])
    expect(h.events[3]).toEqual({ type: 'done', agentId: 'a1', reason: 'complete' })
    expect(h.appended.messages).toBe(1)
    expect(h.items[0].kind === 'message' && h.items[0].message.role).toBe('assistant')
  })

  it('executes a tool call and feeds its result back to the model', async () => {
    const runSpy = vi.fn(async () => ({ output: 'file content' }))
    const h = makeHarness({
      tools: new Map([['read', stubTool('read', runSpy)]])
    })
    h.llm.queue = [
      [
        { kind: 'text', text: 'reading...' },
        { kind: 'tool-call', toolCallId: 'tc1', toolName: 'read', toolInput: { file_path: 'a.ts' } },
        { kind: 'finish' }
      ],
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))

    const types = h.events.map(e => e.type)
    expect(types).toContain('tool-start')
    expect(types).toContain('tool-result')
    expect(runSpy).toHaveBeenCalledWith({ file_path: 'a.ts' }, expect.anything())

    const secondMessages = h.llm.calls[1]?.messages ?? []
    const toolMsg = secondMessages.find(m => m.role === 'tool')
    expect(toolMsg).toBeDefined()
    expect(JSON.stringify(toolMsg)).toContain('file content')
  })

  it('denies tool execution when permission is denied', async () => {
    const runSpy = vi.fn(async () => ({ output: 'x' }))
    const h = makeHarness({
      tools: new Map([['bash', stubTool('bash', runSpy)]]),
      decidePermission: () => 'deny'
    })
    h.llm.queue = [
      [{ kind: 'tool-call', toolCallId: 'tc1', toolName: 'bash', toolInput: { command: 'rm -rf' } }, { kind: 'finish' }],
      textParts('ok')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    expect(runSpy).not.toHaveBeenCalled()
    const resultEvent = h.events.find(e => e.type === 'tool-result') as Extract<ChatEvent, { type: 'tool-result' }>
    expect(resultEvent.call.error).toMatch(/not permitted/)
    expect(resultEvent.call.permission).toBe('denied')
  })

  it('emits a prompt-request and runs the tool when the user allows it', async () => {
    const runSpy = vi.fn(async () => ({ output: 'ran' }))
    const h = makeHarness({
      tools: new Map([['read', stubTool('read', runSpy)]]),
      decidePermission: () => 'ask',
      ask: vi.fn(async () => ({ allow: true }))
    })
    h.llm.queue = [
      [{ kind: 'tool-call', toolCallId: 'tc1', toolName: 'read', toolInput: { file_path: 'a.ts' } }, { kind: 'finish' }],
      textParts('ok')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))

    const promptEvt = h.events.find(e => e.type === 'prompt-request') as Extract<ChatEvent, { type: 'prompt-request' }>
    expect(promptEvt.kind).toBe('permission')
    expect(promptEvt.call?.tool).toBe('read')
    expect(runSpy).toHaveBeenCalled()
  })

  describe('access to desktop apps', () => {
    const access = { reason: 'Save the note', apps: [{ id: 'c:\\n.exe', name: 'Notepad', tier: 'full' as const }] }

    async function run(overrides: Partial<LoopDeps>) {
      const answers: unknown[] = []
      const tool: ToolDefinition = {
        ...stubTool('computer_request_access'),
        run: async (_input, ctx) => {
          answers.push(ctx.askComputerAccess ? await ctx.askComputerAccess(access) : 'nobody')
          return { output: 'x' }
        }
      }
      const h = makeHarness({ tools: new Map([[tool.name, tool]]), ...overrides })
      h.llm.queue = [
        [{ kind: 'tool-call', toolCallId: 'tc1', toolName: tool.name, toolInput: {} }, { kind: 'finish' }],
        textParts('ok')
      ]
      await h.runner.run()
      return { answers, prompts: h.events.filter(e => e.type === 'prompt-request') }
    }

    it('shows a card even when every permission is allowed, and gives no tool name that could be saved', async () => {
      const ask = vi.fn(async () => ({ allow: true }))
      const { answers, prompts } = await run({ ask, decidePermission: () => 'allow', isPreapproved: () => true })
      expect(answers).toEqual([true])
      expect(prompts).toMatchObject([{ kind: 'computer-access', access }])
      const { promptId } = prompts[0] as { promptId: string }
      expect(ask.mock.calls).toEqual([[promptId, undefined, { promptId, kind: 'computer-access', access }]])
    })

    it('counts no answer and a refusal as a denial', async () => {
      expect((await run({ ask: async () => null })).answers).toEqual([false])
      expect((await run({ ask: async () => ({ allow: false }) })).answers).toEqual([false])
    })

    it('shows nothing when nobody can answer', async () => {
      expect(await run({ unattended: true })).toEqual({ answers: ['nobody'], prompts: [] })
    })
  })

  it('stops after maxSteps when the model keeps calling tools', async () => {
    const h = makeHarness({
      tools: new Map([['todowrite', stubTool('todowrite')]]),
      maxSteps: 2
    })
    h.llm.queue = []
    h.runner.run()
    await new Promise(r => setTimeout(r, 50))
    const done = h.events.find(e => e.type === 'done') as Extract<ChatEvent, { type: 'done' }>
    expect(done.reason).toBe('max-steps')
    expect(h.llm.calls.length).toBe(2)
  })

  it('reports max-steps when the model obeys the final step and answers with text only', async () => {
    const h = makeHarness({
      tools: new Map([['todowrite', stubTool('todowrite')]]),
      maxSteps: 2
    })
    h.llm.queue = [
      [{ kind: 'tool-call', toolCallId: 'tc1', toolName: 'todowrite', toolInput: { todos: [] } }, { kind: 'finish' }],
      textParts('wrap-up summary')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 50))
    const done = h.events.find(e => e.type === 'done') as Extract<ChatEvent, { type: 'done' }>
    expect(done.reason).toBe('max-steps')
    expect(h.llm.calls.length).toBe(2)
  })

  it('treats maxSteps 0 as unlimited', async () => {
    const h = makeHarness({
      tools: new Map([['todowrite', stubTool('todowrite')]]),
      maxSteps: 0
    })
    const toolStep = (i: number) => [
      { kind: 'tool-call', toolCallId: `tc${i}`, toolName: 'todowrite', toolInput: { todos: [] } },
      { kind: 'finish' }
    ]
    h.llm.queue = [toolStep(1), toolStep(2), toolStep(3), toolStep(4), toolStep(5), textParts('done')]
    h.runner.run()
    await new Promise(r => setTimeout(r, 80))
    const done = h.events.find(e => e.type === 'done') as Extract<ChatEvent, { type: 'done' }>
    expect(done.reason).not.toBe('max-steps')
    expect(h.llm.calls.length).toBe(6)
  })

  it('emits done stopped when the signal is already aborted', async () => {
    const h = makeHarness()
    const controller = new AbortController()
    controller.abort()
    h.runner.run(controller.signal)
    await new Promise(r => setTimeout(r, 10))
    expect(h.events).toEqual([{ type: 'done', agentId: 'a1', reason: 'stopped' }])
    expect(h.llm.calls.length).toBe(0)
  })

  it('persists partial assistant text when stopped mid-stream', async () => {
    const h = makeHarness({
      llm: {
        async *stream(opts: { signal?: AbortSignal }) {
          yield { kind: 'text', text: 'partial ' }
          yield { kind: 'text', text: 'answer' }
          await new Promise<void>(resolve => {
            if (opts.signal?.aborted) return resolve()
            opts.signal?.addEventListener('abort', () => resolve(), { once: true })
          })
          yield { kind: 'finish' }
        }
      } as LlmClient
    })
    const controller = new AbortController()
    const runPromise = h.runner.run(controller.signal)
    await new Promise(r => setTimeout(r, 30))
    controller.abort()
    await runPromise
    const assistant = h.items
      .filter((i): i is { kind: 'message'; message: ChatMessage } => i.kind === 'message')
      .map(i => i.message)
      .find(m => m.role === 'assistant')
    expect(assistant?.text).toBe('partial answer')
    expect(h.events.some(e => e.type === 'done' && e.reason === 'stopped')).toBe(true)
  })

  it('surfaces an llm error event', async () => {
    const h = makeHarness()
    h.llm.queue = [[{ kind: 'error', error: 'rate limited' }]]
    h.runner.run()
    await new Promise(r => setTimeout(r, 20))
    expect(h.events).toEqual([{ type: 'step-start', agentId: 'a1', step: 1 }, { type: 'error', agentId: 'a1', message: 'rate limited' }])
  })

  it('does not append an empty assistant message for a no-op turn', async () => {
    const h = makeHarness()
    h.llm.queue = [[{ kind: 'finish' }]]
    h.runner.run()
    await new Promise(r => setTimeout(r, 20))
    const assistantCount = h.items
      .filter((i): i is { kind: 'message'; message: ChatMessage } => i.kind === 'message')
      .filter(i => i.message.role === 'assistant').length
    expect(assistantCount).toBe(0)
    expect(h.events.some(e => e.type === 'done')).toBe(true)
  })

  it('streams reasoning and persists it on the assistant message', async () => {
    const h = makeHarness()
    h.llm.queue = [[{ kind: 'reasoning', text: 'let me think' }, ...textParts('answer')]]
    h.runner.run()
    await new Promise(r => setTimeout(r, 20))
    expect(h.events.some(e => e.type === 'reasoning-delta')).toBe(true)
    const assistant = h.items
      .filter((i): i is { kind: 'message'; message: ChatMessage } => i.kind === 'message')
      .map(i => i.message)
      .find(m => m.role === 'assistant')
    expect(assistant?.text).toBe('answer')
    expect(assistant?.reasoning).toBe('let me think')
  })

  it('reports token usage in the done event', async () => {
    const h = makeHarness()
    h.llm.queue = [[textParts('hi'), { kind: 'finish', tokens: { input: 3, output: 4, total: 7 } }]]
    h.runner.run()
    await new Promise(r => setTimeout(r, 20))
    const done = h.events.find(e => e.type === 'done') as Extract<ChatEvent, { type: 'done' }>
    expect(done.tokens).toEqual({ input: 3, output: 4, total: 7 })
  })

  it('disables tools and appends a final-step notice on the last step', async () => {
    const h = makeHarness({ maxSteps: 2 })
    h.llm.queue = []
    h.runner.run()
    await new Promise(r => setTimeout(r, 50))
    expect(h.llm.calls).toHaveLength(2)
    const lastCall = h.llm.calls[1]
    expect(lastCall.tools).toHaveLength(0)
    const userTexts = lastCall.messages
      .filter((m): m is { role: 'user'; content: string } => m.role === 'user' && typeof m.content === 'string')
      .map(m => m.content)
    expect(userTexts.some(t => /Final step/.test(t))).toBe(true)
    const done = h.events.find(e => e.type === 'done') as Extract<ChatEvent, { type: 'done' }>
    expect(done.reason).toBe('max-steps')
  })

  it('hides denied tools from the model like opencode visibleTools', async () => {
    const h = makeHarness({
      tools: new Map([
        ['read', stubTool('read')],
        ['write', stubTool('write')],
        ['edit', stubTool('edit')]
      ]),
      decidePermission: (tool) => (tool === 'write' || tool === 'edit' ? 'deny' : 'allow')
    })
    h.llm.queue = [textParts('ok')]
    h.runner.run()
    await new Promise(r => setTimeout(r, 20))
    const names = h.llm.calls[0]?.tools.map(t => t.name) ?? []
    expect(names).toEqual(['read'])
  })

  it('asks the user through the question tool and feeds the answer back', async () => {
    const h = makeHarness({
      tools: new Map([['question', stubTool('question', async (_i, ctx) => {
        const answer = await ctx.ask('confirm?')
        return answer ? { output: `got: ${answer}` } : { error: 'no answer' }
      })]])
    })
    h.ask.mockImplementation(async () => ({ allow: true, text: 'yes' }))
    h.llm.queue = [
      [{ kind: 'tool-call', toolCallId: 'tc1', toolName: 'question', toolInput: { question: 'confirm?' } }, { kind: 'finish' }],
      textParts('thanks')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    const promptEvt = h.events.find(e => e.type === 'prompt-request') as Extract<ChatEvent, { type: 'prompt-request' }>
    expect(promptEvt.kind).toBe('question')
    const resultEvent = h.events.find(e => e.type === 'tool-result') as Extract<ChatEvent, { type: 'tool-result' }>
    expect(resultEvent.call.output).toBe('got: yes')
  })
  it('echoes the question tool answer into the transcript as a user message after the tool row', async () => {
    const h = makeHarness({ tools: new Map([['question', questionTool]]) })
    h.ask.mockImplementation(async () => ({ allow: true, text: 'PostgreSQL' }))
    h.llm.queue = [
      [{ kind: 'tool-call', toolCallId: 'tc1', toolName: 'question', toolInput: { question: 'which db?' } }, { kind: 'finish' }],
      textParts('thanks')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    const userRows = h.items.filter(i => i.kind === 'message' && i.message.role === 'user')
    expect(userRows.length).toBe(1)
    expect(userRows[0].kind === 'message' && userRows[0].message.text).toBe('PostgreSQL')
    // The echo lands AFTER the tool row: the tool row is appended by finishCall,
    // once the tool has run, so appending from inside the tool would put the
    // answer before the question and make a reload disagree with the live feed.
    expect(h.items.indexOf(userRows[0])).toBeGreaterThan(h.items.findIndex(i => i.kind === 'tool'))
    const echo = h.events.find(e => e.type === 'user-message') as Extract<ChatEvent, { type: 'user-message' }>
    expect(echo.message.text).toBe('PostgreSQL')
    expect(echo.message.displayText).toBe('PostgreSQL')
  })

  it('does not echo a question the user never answered', async () => {
    const h = makeHarness({ tools: new Map([['question', questionTool]]) })
    h.ask.mockImplementation(async () => null)
    h.llm.queue = [
      [{ kind: 'tool-call', toolCallId: 'tc1', toolName: 'question', toolInput: { question: 'which db?' } }, { kind: 'finish' }],
      textParts('thanks')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    expect(h.items.some(i => i.kind === 'message' && i.message.role === 'user')).toBe(false)
    expect(h.events.some(e => e.type === 'user-message')).toBe(false)
  })

  it('normalizes malformed question options so they never reach the UI as a non-array', async () => {
    const h = makeHarness({
      tools: new Map([['question', questionTool]])
    })
    h.ask.mockImplementation(async () => ({ allow: true, text: 'yes' }))
    // The model returns `options` as a string instead of an array — the exact
    // shape that used to crash the renderer (`options.map is not a function`).
    h.llm.queue = [
      [{ kind: 'tool-call', toolCallId: 'tc1', toolName: 'question', toolInput: { question: 'pick', options: 'not-an-array' } }, { kind: 'finish' }],
      textParts('thanks')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    const promptEvt = h.events.find(e => e.type === 'prompt-request') as Extract<ChatEvent, { type: 'prompt-request' }>
    expect(promptEvt.kind).toBe('question')
    // The malformed options must be coerced to a valid array (or dropped), never
    // passed through as a string that the renderer would call `.map` on.
    expect(promptEvt.options === undefined || Array.isArray(promptEvt.options)).toBe(true)
  })
  it('coerces plain-string question options into { label } objects so they render', async () => {
    const h = makeHarness({
      tools: new Map([['question', questionTool]])
    })
    h.ask.mockImplementation(async () => ({ allow: true, text: 'yes' }))
    // The model returns `options` as an array of plain strings — a shape the
    // renderer would otherwise render no choices for (no `.label`).
    h.llm.queue = [
      [{ kind: 'tool-call', toolCallId: 'tc1', toolName: 'question', toolInput: { question: 'pick', options: ['Yes', 'No'] } }, { kind: 'finish' }],
      textParts('thanks')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    const promptEvt = h.events.find(e => e.type === 'prompt-request') as Extract<ChatEvent, { type: 'prompt-request' }>
    expect(promptEvt.options).toEqual([{ label: 'Yes' }, { label: 'No' }])
  })

  it('does not loop re-reading a large plan', async () => {
    // A model that re-reads the plan whenever its content vanished from context
    // would loop forever. The read result must survive in context.
    const planContent = 'PLAN_' + 'x'.repeat(50000)
    const planTool = stubTool('read', async () => ({ output: planContent }))
    const seenPlan = () => JSON.stringify(h.llm.calls.at(-1)?.messages ?? []).includes('PLAN_')

    const h = makeHarness({
      tools: new Map([['read', planTool]]),
      maxSteps: 8,
      llm: {
        async *stream(opts: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
          h.llm.calls.push(opts)
          const hasPlan = JSON.stringify(opts.messages).includes('PLAN_')
          if (!hasPlan) {
            yield { kind: 'tool-call', toolCallId: 'tc-read', toolName: 'read', toolInput: { file_path: 'plan.md' } }
          } else {
            yield { kind: 'text', text: 'done' }
          }
          yield { kind: 'finish' }
        }
      } as unknown as LlmClient
    })
    h.items.push({
      kind: 'message',
      message: { id: 'u', role: 'user', text: 'read the plan and implement it', createdAt: 1 }
    })

    h.runner.run()
    await new Promise(r => setTimeout(r, 60))

    const done = h.events.find(e => e.type === 'done') as Extract<ChatEvent, { type: 'done' }>
    expect(done).toBeDefined()
    expect(done.reason).toBe('complete')
    expect(seenPlan()).toBe(true)
  })

  it('keeps a plan read across multiple paged chunks in context', async () => {
    // A 48KB plan read in 20KB chunks (read tool caps output) must not lose the
    // earlier chunks, otherwise the model re-reads chunk 1 forever.
    const planChunks = {
      0: 'CHUNK_A_' + 'a'.repeat(19000),
      1: 'CHUNK_B_' + 'b'.repeat(19000),
      2: 'CHUNK_C_' + 'c'.repeat(19000)
    }
    const planTool = stubTool('read', async (input) => ({
      output: planChunks[String((input as { offset?: number }).offset ?? 0)] ?? 'CHUNK_UNKNOWN'
    }))
    const readOffsets: number[] = []

    const h = makeHarness({
      tools: new Map([['read', planTool]]),
      maxSteps: 12,
      llm: {
        async *stream(opts: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
          h.llm.calls.push(opts)
          const msgs = JSON.stringify(opts.messages)
          if (msgs.includes('CHUNK_A_') && msgs.includes('CHUNK_B_') && msgs.includes('CHUNK_C_')) {
            yield { kind: 'text', text: 'done' }
          } else {
            // Model pages through the plan: next missing chunk.
            const offset = msgs.includes('CHUNK_A_') ? (msgs.includes('CHUNK_B_') ? 2 : 1) : 0
            readOffsets.push(offset)
            yield { kind: 'tool-call', toolCallId: 'tc-read', toolName: 'read', toolInput: { file_path: 'plan.md', offset } }
          }
          yield { kind: 'finish' }
        }
      } as unknown as LlmClient
    })
    h.items.push({
      kind: 'message',
      message: { id: 'u', role: 'user', text: 'read the plan and implement it', createdAt: 1 }
    })

    h.runner.run()
    await new Promise(r => setTimeout(r, 80))

    const done = h.events.find(e => e.type === 'done') as Extract<ChatEvent, { type: 'done' }>
    expect(done).toBeDefined()
    expect(done.reason).toBe('complete')
    // Three chunks read once each; a loop would re-read offset 0 repeatedly.
    expect(readOffsets).toEqual([0, 1, 2])
  })

  it('runs an LLM compaction when the transcript exceeds the token budget', async () => {
    const replaced: TranscriptItem[][] = []
    const h = makeHarness({
      tools: new Map<string, ToolDefinition>(),
      maxContextTokens: 200,
      compaction: { auto: true, buffer: 20, keepTokens: 100, tailTurns: 2, toolOutputMaxChars: 2000 },
      replaceItems: (items) => replaced.push(items),
      maxSteps: 1,
      llm: {
        async *stream(opts: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
          h.llm.calls.push(opts)
          if (opts.tools.length === 0) {
            // compaction call
            yield { kind: 'text', text: '## Objective\n- compacted' }
            yield { kind: 'finish' }
          } else {
            yield { kind: 'text', text: 'ok' }
            yield { kind: 'finish' }
          }
        }
      } as unknown as LlmClient
    })
    h.items.push({ kind: 'message', message: { id: 'old', role: 'user', text: 'old '.repeat(5000), createdAt: 1 } })
    h.items.push({ kind: 'message', message: { id: 'recent', role: 'user', text: 'latest prompt', createdAt: 2 } })
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))

    expect(replaced.length).toBe(1)
    const items = replaced[0]
    const texts = items.filter(i => i.kind === 'message').map(i => i.message.text)
    expect(texts[0]).toBe('What did we do so far?')
    expect(texts[1]).toBe('## Objective\n- compacted')
    expect(texts).toContain('latest prompt')
    expect(h.events.some(e => e.type === 'compacted')).toBe(true)
  })

  it('summarizes over-threshold instead of pruning old tool outputs away', async () => {
    const replaced: TranscriptItem[][] = []
    const h = makeHarness({
      tools: new Map<string, ToolDefinition>(),
      maxContextTokens: 200,
      compaction: { auto: true, buffer: 20, keepTokens: 100, tailTurns: 2, toolOutputMaxChars: 2000 },
      replaceItems: (items) => replaced.push(items),
      maxSteps: 1,
      llm: {
        async *stream(opts: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
          h.llm.calls.push(opts)
          if (opts.tools.length === 0) {
            yield { kind: 'text', text: '## Objective\n- compacted' }
          } else {
            yield { kind: 'text', text: 'answer' }
          }
        }
      } as unknown as LlmClient
    })
    // 3 user turns; the oldest carries a large tool output that prune would have
    // cleared (beyond the last 2 turns), letting the old code return without a summary.
    h.items.push(
      { kind: 'message', message: { id: 'u0', role: 'user', text: 'first', createdAt: 1 } },
      { kind: 'message', message: { id: 'a0', role: 'assistant', text: 'ok', createdAt: 1 } },
      { kind: 'tool', tool: { id: 't0', tool: 'bash', input: {}, permission: 'allowed', output: 'x'.repeat(8000) } },
      { kind: 'message', message: { id: 'u1', role: 'user', text: 'second', createdAt: 2 } },
      { kind: 'message', message: { id: 'a1', role: 'assistant', text: 'ok2', createdAt: 2 } },
      { kind: 'message', message: { id: 'u2', role: 'user', text: 'third', createdAt: 3 } }
    )
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))

    expect(h.events.some(e => e.type === 'compacted')).toBe(true)
  })

  it('compacts based on the model-reported token usage from the previous turn', async () => {
    const replaced: TranscriptItem[][] = []
    const h = makeHarness({
      tools: new Map([['read', stubTool('read')]]),
      maxContextTokens: 200,
      compaction: { auto: true, buffer: 20, keepTokens: 100, tailTurns: 2, toolOutputMaxChars: 2000 },
      replaceItems: (items) => replaced.push(items),
      maxSteps: 2,
      llm: {
        async *stream(opts: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
          h.llm.calls.push(opts)
          if (opts.tools.length === 0) {
            yield { kind: 'text', text: '## Objective\n- compacted' }
            yield { kind: 'finish' }
          } else if (h.llm.calls.length === 1) {
            yield { kind: 'text', text: 'ok' }
            yield { kind: 'tool-call', toolCallId: 'tc1', toolName: 'read', toolInput: { file_path: 'a.ts' } }
            // Real usage from the provider (includes system prompt + tool
            // definitions, which the transcript char estimate never sees).
            yield { kind: 'finish', tokens: { input: 480, output: 20, total: 500 } }
          } else {
            yield { kind: 'text', text: 'done' }
            yield { kind: 'finish' }
          }
        }
      } as unknown as LlmClient
    })
    // Tiny transcript — the chars/4 estimate alone stays far below the budget.
    h.items.push({ kind: 'message', message: { id: 'old', role: 'user', text: 'some earlier prompt', createdAt: 1 } })
    h.items.push({ kind: 'message', message: { id: 'recent', role: 'user', text: 'latest prompt', createdAt: 2 } })
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))

    expect(replaced.length).toBe(1)
    expect(h.events.some(e => e.type === 'compacted')).toBe(true)
  })

  it('compacts when a tool output appended since the last provider usage trips the budget', async () => {
    // Provider reports 320 tokens (below the 480 usable budget), but the tool
    // result appended after that response is huge. The threshold check must not
    // trust the stale provider count alone — the transcript estimate trips it.
    const replaced: TranscriptItem[][] = []
    const h = makeHarness({
      tools: new Map([['read', stubTool('read', async () => ({ output: 'x'.repeat(5000) }))]]),
      maxContextTokens: 500,
      compaction: { auto: true, buffer: 20, keepTokens: 100, tailTurns: 2, toolOutputMaxChars: 2000 },
      replaceItems: (items) => replaced.push(items),
      maxSteps: 5,
      llm: {
        async *stream(opts: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
          h.llm.calls.push(opts)
          if (opts.tools.length === 0) {
            // compaction call
            yield { kind: 'text', text: '## Objective\n- compacted' }
            yield { kind: 'finish' }
          } else if (h.llm.calls.length === 1) {
            yield { kind: 'tool-call', toolCallId: 'tc1', toolName: 'read', toolInput: { file_path: 'a.ts' } }
            yield { kind: 'finish', tokens: { input: 300, output: 20, total: 320 } }
          } else {
            yield { kind: 'text', text: 'done' }
            yield { kind: 'finish' }
          }
        }
      } as unknown as LlmClient
    })
    h.items.push({ kind: 'message', message: { id: 'old', role: 'user', text: 'some earlier prompt', createdAt: 1 } })
    h.items.push({ kind: 'message', message: { id: 'recent', role: 'user', text: 'latest prompt', createdAt: 2 } })
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))

    expect(replaced.length).toBe(1)
    const events = h.events.map(e => e.type)
    expect(events.indexOf('compaction-start')).toBeGreaterThanOrEqual(0)
    expect(events.indexOf('compacted')).toBeGreaterThan(events.indexOf('compaction-start'))
  })

  it('emits compaction-start before the summary and compaction-failed when the call fails', async () => {
    const replaced: TranscriptItem[][] = []
    const h = makeHarness({
      tools: new Map<string, ToolDefinition>(),
      maxContextTokens: 200,
      compaction: { auto: true, buffer: 20, keepTokens: 100, tailTurns: 2, toolOutputMaxChars: 2000 },
      maxSteps: 1,
      replaceItems: (items) => replaced.push(items),
      llm: {
        async *stream(opts: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
          h.llm.calls.push(opts)
          if (h.llm.calls.length === 1) {
            // compaction call
            yield { kind: 'error', error: 'summary failed' }
          } else {
            yield { kind: 'text', text: 'ok' }
            yield { kind: 'finish' }
          }
        }
      } as unknown as LlmClient
    })
    h.items.push({ kind: 'message', message: { id: 'old', role: 'user', text: 'old '.repeat(5000), createdAt: 1 } })
    h.items.push({ kind: 'message', message: { id: 'recent', role: 'user', text: 'latest prompt', createdAt: 2 } })
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))

    // The failed summary must still leave the context under the limit: the
    // fallback hard-truncate runs so the next request is not rejected.
    expect(replaced.length).toBe(1)
    expect(replaced[0].some(i => i.kind === 'message' && i.message.text.startsWith('old '))).toBe(false)
    const events = h.events.map(e => e.type)
    expect(events.indexOf('compaction-start')).toBeGreaterThanOrEqual(0)
    expect(events.indexOf('compaction-failed')).toBeGreaterThan(events.indexOf('compaction-start'))
    expect(events).not.toContain('compacted')
  })

  it('sends the freshest tool output to the model in full', async () => {
    const h = makeHarness({
      tools: new Map([['bash', stubTool('bash', async () => ({ output: 'o'.repeat(5000) }))]]),
      compaction: { auto: true, buffer: 20000, keepTokens: 8000, tailTurns: 2, toolOutputMaxChars: 50 },
      maxContextTokens: 200000
    })
    h.llm.queue = [
      [{ kind: 'tool-call', toolCallId: 'tc1', toolName: 'bash', toolInput: { command: 'x' } }, { kind: 'finish' }],
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    const secondMessages = h.llm.calls[1]?.messages ?? []
    const toolMsg = secondMessages.find(m => m.role === 'tool')
    expect(JSON.stringify(toolMsg)).not.toContain('[truncated]')
    expect(JSON.stringify(toolMsg)).toContain('o'.repeat(5000))
  })

  it('sends old tool outputs in full whatever compaction.toolOutputMaxChars is', async () => {
    for (const toolOutputMaxChars of [50, 2000, undefined] as Array<number | undefined>) {
      const h = makeHarness({
        tools: new Map([['bash', stubTool('bash', async () => ({ output: 'n'.repeat(5000) }))]]),
        compaction: { auto: true, buffer: 20000, keepTokens: 8000, tailTurns: 1, toolOutputMaxChars },
        maxContextTokens: 200000
      })
      h.items.push(
        { kind: 'message', message: { id: 'u1', role: 'user', text: 'old question', createdAt: 1 } },
        { kind: 'message', message: { id: 'a1', role: 'assistant', text: 'working', createdAt: 1 } },
        { kind: 'tool', tool: { id: 'old1', tool: 'bash', input: { command: 'old' }, permission: 'allowed', output: 'O'.repeat(5000) } },
        { kind: 'message', message: { id: 'u2', role: 'user', text: 'new question', createdAt: 1 } }
      )
      h.llm.queue = [
        [{ kind: 'tool-call', toolCallId: 'tc1', toolName: 'bash', toolInput: { command: 'x' } }, { kind: 'finish' }],
        textParts('done')
      ]
      await h.runner.run()
      const secondMessages = h.llm.calls[1]?.messages ?? []
      const toolMsgs = secondMessages.filter(m => m.role === 'tool')
      expect(toolMsgs).toHaveLength(2)
      expect(JSON.stringify(toolMsgs[0])).toContain('O'.repeat(5000))
      expect(JSON.stringify(toolMsgs[0])).not.toContain('[truncated]')
      expect(JSON.stringify(toolMsgs[1])).toContain('n'.repeat(5000))
    }
  })

  it('persists provider token usage on the assistant message', async () => {
    const h = makeHarness()
    h.llm.queue = [[
      { kind: 'text', text: 'hi' },
      { kind: 'finish', tokens: { input: 100, output: 20, total: 130, cacheRead: 500 } }
    ]]
    h.runner.run()
    await new Promise(r => setTimeout(r, 20))

    const msg = h.items.find(i => i.kind === 'message')
    expect(msg?.kind === 'message' && msg.message.tokens).toEqual({
      input: 100, output: 20, total: 130, cacheRead: 500
    })
  })

  it('persists tokens when aborted right after the finish part arrives', async () => {
    // Race: user clicks Stop just as the stream's final `finish` part lands.
    // The for-await loop has already processed `finish` (tokens assigned,
    // onUsage fired) but hasn't reached the normal appendMessage call yet —
    // it exits through the post-loop `signal.aborted` check and persistPartial()
    // instead. That path must still carry tokens.
    const h = makeHarness({
      llm: {
        async *stream(opts: { signal?: AbortSignal }) {
          yield { kind: 'text', text: 'done' }
          yield { kind: 'finish', tokens: { input: 5, output: 6, total: 11 } }
          await new Promise<void>(resolve => {
            if (opts.signal?.aborted) return resolve()
            opts.signal?.addEventListener('abort', () => resolve(), { once: true })
          })
        }
      } as LlmClient
    })
    const controller = new AbortController()
    const runPromise = h.runner.run(controller.signal)
    await new Promise(r => setTimeout(r, 20))
    controller.abort()
    await runPromise

    const assistant = h.items
      .filter((i): i is { kind: 'message'; message: ChatMessage } => i.kind === 'message')
      .map(i => i.message)
      .find(m => m.role === 'assistant')
    expect(assistant?.tokens).toEqual({ input: 5, output: 6, total: 11 })
    expect(h.events.some(e => e.type === 'done' && e.reason === 'stopped')).toBe(true)
  })

  it('reports usage once per step, not once per run', async () => {
    const reported: number[] = []
    const h = makeHarness({
      tools: new Map([['read', stubTool('read')]]),
      onUsage: (t) => reported.push(t.total)
    })
    h.llm.queue = [
      [
        { kind: 'tool-call', toolCallId: 'tc1', toolName: 'read', toolInput: {} },
        { kind: 'finish', tokens: { input: 10, output: 1, total: 11 } }
      ],
      [
        { kind: 'text', text: 'done' },
        { kind: 'finish', tokens: { input: 20, output: 2, total: 22 } }
      ]
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))

    expect(reported).toEqual([11, 22])
  })

  it('does not report usage when the provider omits it', async () => {
    const reported: unknown[] = []
    const h = makeHarness({ onUsage: (t) => reported.push(t) })
    h.llm.queue = [textParts('hi')]
    h.runner.run()
    await new Promise(r => setTimeout(r, 20))

    expect(reported).toEqual([])
  })

  it('does not compact when compaction auto is disabled', async () => {
    const replaced: TranscriptItem[][] = []
    const h = makeHarness({
      tools: new Map<string, ToolDefinition>(),
      maxContextTokens: 200,
      compaction: { auto: false, buffer: 20, keepTokens: 8000, tailTurns: 2, toolOutputMaxChars: 2000 },
      replaceItems: (items) => replaced.push(items),
      maxSteps: 1
    })
    h.items.push({ kind: 'message', message: { id: 'old', role: 'user', text: 'old '.repeat(5000), createdAt: 1 } })
    h.items.push({ kind: 'message', message: { id: 'recent', role: 'user', text: 'latest prompt', createdAt: 2 } })
    h.llm.queue = [textParts('ok')]
    h.runner.run()
    await new Promise(r => setTimeout(r, 20))
    expect(replaced).toHaveLength(0)
    const firstMessages = h.llm.calls[0]?.messages ?? []
    const texts = firstMessages
      .filter((m): m is { role: 'user'; content: string } => m.role === 'user' && typeof m.content === 'string')
      .map(m => m.content)
    expect(texts).toContain('latest prompt')
  })

  it('returns nearby AGENTS.md via onFileRead and does not inject a user message', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-loop-agents-'))
    execFileSync('git', ['init', '-q'], { cwd: dir })
    const sub = path.join(dir, 'src')
    mkdirSync(sub)
    writeFileSync(path.join(dir, 'AGENTS.md'), '# Root rules')
    writeFileSync(path.join(sub, 'AGENTS.md'), '# Sub rules')
    writeFileSync(path.join(sub, 'a.ts'), 'x')
    try {
      const readSpy = vi.fn(async (_input: Record<string, unknown>, ctx: { onFileRead?: (p: string) => string }) => {
        const reminder = ctx.onFileRead?.(path.join(sub, 'a.ts')) ?? ''
        return { output: 'x' + (reminder ? `\n\n${reminder}` : '') }
      })
      const h = makeHarness({
        cwd: dir,
        tools: new Map([['read', stubTool('read', readSpy)]])
      })
      h.items.push({ kind: 'message', message: { id: 'u1', role: 'user', text: 'read src/a.ts', createdAt: 1 } })
      h.llm.queue = [
        [
          { kind: 'tool-call', toolCallId: 'tc1', toolName: 'read', toolInput: { file_path: 'src/a.ts' } },
          { kind: 'finish' }
        ],
        textParts('ok')
      ]
      h.runner.run()
      await new Promise(r => setTimeout(r, 20))
      const outputs = h.items
        .filter((i): i is { kind: 'tool'; tool: ToolCallData } => i.kind === 'tool')
        .map(i => i.tool.output ?? '')
      expect(outputs.join('\n')).toContain('# Root rules')
      expect(outputs.join('\n')).toContain('# Sub rules')
      const userTexts = h.items
        .filter((i): i is { kind: 'message'; message: ChatMessage } => i.kind === 'message' && i.message.role === 'user')
        .map(i => i.message.text)
      expect(userTexts.join('\n')).not.toContain('Relevant project instructions')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('does not re-attach AGENTS.md already attached (cross-message dedupe)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-loop-agents-'))
    execFileSync('git', ['init', '-q'], { cwd: dir })
    const sub = path.join(dir, 'src')
    mkdirSync(sub)
    writeFileSync(path.join(dir, 'AGENTS.md'), '# Root rules')
    writeFileSync(path.join(sub, 'AGENTS.md'), '# Sub rules')
    writeFileSync(path.join(sub, 'a.ts'), 'x')
    writeFileSync(path.join(sub, 'b.ts'), 'y')
    try {
      const readSpy = vi.fn(async (_input: Record<string, unknown>, ctx: { onFileRead?: (p: string) => string }) => {
        const f = (_input as { file_path: string }).file_path
        const full = path.join(sub, f)
        const reminder = ctx.onFileRead?.(full) ?? ''
        return { output: f + (reminder ? `\n\n${reminder}` : '') }
      })
      const h = makeHarness({
        cwd: dir,
        tools: new Map([['read', stubTool('read', readSpy)]])
      })
      h.items.push({ kind: 'message', message: { id: 'u1', role: 'user', text: 'read both', createdAt: 1 } })
      h.llm.queue = [
        [
          { kind: 'tool-call', toolCallId: 'tc1', toolName: 'read', toolInput: { file_path: 'src/a.ts' } },
          { kind: 'tool-call', toolCallId: 'tc2', toolName: 'read', toolInput: { file_path: 'src/b.ts' } },
          { kind: 'finish' }
        ],
        textParts('ok')
      ]
      h.runner.run()
      await new Promise(r => setTimeout(r, 20))
      const outputs = h.items
        .filter((i): i is { kind: 'tool'; tool: ToolCallData } => i.kind === 'tool')
        .map(i => i.tool.output ?? '')
      const reminders = outputs.filter(o => o.includes('<system-reminder>'))
      expect(reminders).toHaveLength(1)
      expect(reminders[0]).toContain('# Sub rules')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('does not attach instructions when no file was read', async () => {
    const h = makeHarness()
    h.items.push({ kind: 'message', message: { id: 'u1', role: 'user', text: 'hi', createdAt: 1 } })
    h.llm.queue = [textParts('hello')]
    h.runner.run()
    await new Promise(r => setTimeout(r, 20))
    const toolOutputs = h.items
      .filter((i): i is { kind: 'tool'; tool: ToolCallData } => i.kind === 'tool')
      .map(i => i.tool.output ?? '')
    expect(toolOutputs.join('\n')).not.toContain('<system-reminder>')
  })

  it('appends a memory-sync reminder after writing into the memory dir', async () => {
    const h = makeHarness({
      memoryDir: path.join('/proj', '.meow', 'memory'),
      tools: new Map([['write', stubTool('write', async () => ({ output: 'written' }))]])
    })
    h.llm.queue = [
      [
        { kind: 'text', text: 'saving...' },
        { kind: 'tool-call', toolCallId: 'tc1', toolName: 'write', toolInput: { file_path: path.join('.meow', 'memory', 'fact.md'), content: 'x' } },
        { kind: 'finish' }
      ],
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    const toolItem = h.items.find(i => i.kind === 'tool') as Extract<TranscriptItem, { kind: 'tool' }> | undefined
    expect(toolItem).toBeDefined()
    expect(String(toolItem!.tool.output)).toContain('<system-reminder>')
    expect(String(toolItem!.tool.output)).toContain('MEMORY.md')
  })

  it('does not append a reminder when writing outside the memory dir', async () => {
    const h = makeHarness({
      memoryDir: path.join('/proj', '.meow', 'memory'),
      tools: new Map([['write', stubTool('write', async () => ({ output: 'written' }))]])
    })
    h.llm.queue = [
      [
        { kind: 'tool-call', toolCallId: 'tc1', toolName: 'write', toolInput: { file_path: 'src/a.ts', content: 'x' } },
        { kind: 'finish' }
      ],
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    const toolItem = h.items.find(i => i.kind === 'tool') as Extract<TranscriptItem, { kind: 'tool' }> | undefined
    expect(String(toolItem!.tool.output)).toBe('written')
  })

  it('does not append a tool-result reminder after a failed call', async () => {
    const h = makeHarness({
      memoryDir: path.join('/proj', '.meow', 'memory'),
      tools: new Map([['write', stubTool('write', async () => ({ error: 'boom' }))]])
    })
    h.llm.queue = [
      [
        { kind: 'tool-call', toolCallId: 'tc1', toolName: 'write', toolInput: { file_path: path.join('.meow', 'memory', 'fact.md'), content: 'x' } },
        { kind: 'finish' }
      ],
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    const toolItem = h.items.find(i => i.kind === 'tool') as Extract<TranscriptItem, { kind: 'tool' }> | undefined
    expect(toolItem).toBeDefined()
    expect(toolItem!.tool.error).toBe('boom')
    expect(String(toolItem!.tool.output ?? '')).not.toContain('<system-reminder>')
  })

  it('appends a git freshness reminder after a git tool call in a repo', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-loop-git-'))
    try {
      execFileSync('git', ['init', '-q', '--initial-branch=main'], { cwd: dir })
      execFileSync('git', ['config', 'user.email', 't@t'], { cwd: dir })
      execFileSync('git', ['config', 'user.name', 't'], { cwd: dir })
      writeFileSync(path.join(dir, 'a.txt'), 'hi')
      execFileSync('git', ['add', '.'], { cwd: dir })
      execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir })
      writeFileSync(path.join(dir, 'a.txt'), 'changed')
      const h = makeHarness({
        cwd: dir,
        tools: new Map([['git', stubTool('git', async () => ({ output: 'git status ok' }))]])
      })
      h.llm.queue = [
        [
          { kind: 'tool-call', toolCallId: 'tc1', toolName: 'git', toolInput: { command: 'status' } },
          { kind: 'finish' }
        ],
        textParts('done')
      ]
      await h.runner.run()
      const toolItem = h.items.find(i => i.kind === 'tool') as Extract<TranscriptItem, { kind: 'tool' }> | undefined
      expect(String(toolItem!.tool.output)).toContain('Git: on main')
      expect(String(toolItem!.tool.output)).toContain('1 dirty file')
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  })

  it('does not append a freshness reminder for a plain bash call outside a repo', async () => {
    const h = makeHarness({ tools: new Map([['bash', stubTool('bash', async () => ({ output: 'done' }))]]) })
    h.llm.queue = [
      [
        { kind: 'tool-call', toolCallId: 'tc1', toolName: 'bash', toolInput: { command: 'echo hi' } },
        { kind: 'finish' }
      ],
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    const toolItem = h.items.find(i => i.kind === 'tool') as Extract<TranscriptItem, { kind: 'tool' }> | undefined
    expect(String(toolItem!.tool.output)).toBe('done')
  })

  it('nudges a stale todo list after a full window of tool calls', async () => {
    const todos: TodoItem[] = [{ content: 'write the fix', status: 'in_progress' }]
    const h = makeHarness({
      getTodos: () => todos,
      tools: new Map([['read', stubTool('read')]])
    })
    h.llm.queue = [
      ...Array.from({ length: TODO_NUDGE_AFTER_CALLS }, (_, i) => [
        { kind: 'tool-call' as const, toolCallId: `tc${i}`, toolName: 'read', toolInput: { file_path: `src/f${i}.ts` } },
        { kind: 'finish' as const }
      ]),
      textParts('done')
    ]
    await h.runner.run()
    const outputs = h.items
      .filter(i => i.kind === 'tool')
      .map(i => i.tool.output ?? '')
    expect(outputs.slice(0, TODO_NUDGE_AFTER_CALLS - 1).join('\n')).not.toContain('<system-reminder>')
    expect(outputs[TODO_NUDGE_AFTER_CALLS - 1]).toContain('write the fix')
    expect(outputs[TODO_NUDGE_AFTER_CALLS - 1]).toContain('todowrite')
    // The note rides on the tool result; it is never a user message.
    const messages = h.items.filter(i => i.kind === 'message')
    expect(messages.every(i => !i.message.text.includes('Todo list:'))).toBe(true)
  })

  it('never nudges without a todo sink (subagents)', async () => {
    const h = makeHarness({ tools: new Map([['read', stubTool('read')]]) })
    h.llm.queue = [
      ...Array.from({ length: TODO_NUDGE_AFTER_CALLS + 1 }, (_, i) => [
        { kind: 'tool-call' as const, toolCallId: `tc${i}`, toolName: 'read', toolInput: { file_path: `src/f${i}.ts` } },
        { kind: 'finish' as const }
      ]),
      textParts('done')
    ]
    await h.runner.run()
    const outputs = h.items.filter(i => i.kind === 'tool').map(i => i.tool.output ?? '')
    expect(outputs.join('\n')).not.toContain('Todo list:')
  })

  it('never nudges a finished todo list', async () => {
    const todos: TodoItem[] = [{ content: 'write the fix', status: 'completed' }]
    const h = makeHarness({
      getTodos: () => todos,
      tools: new Map([['read', stubTool('read')]])
    })
    h.llm.queue = [
      ...Array.from({ length: TODO_NUDGE_AFTER_CALLS + 1 }, (_, i) => [
        { kind: 'tool-call' as const, toolCallId: `tc${i}`, toolName: 'read', toolInput: { file_path: `src/f${i}.ts` } },
        { kind: 'finish' as const }
      ]),
      textParts('done')
    ]
    await h.runner.run()
    const outputs = h.items.filter(i => i.kind === 'tool').map(i => i.tool.output ?? '')
    expect(outputs.join('\n')).not.toContain('Todo list:')
  })

  it('gives a turn ending with open todos one more step to update the list', async () => {
    let todos: TodoItem[] = [{ content: 'write the fix', status: 'in_progress' }]
    const h = makeHarness({
      getTodos: () => todos,
      tools: new Map([['todowrite', stubTool('todowrite', async () => { todos = []; return { output: 'cleared' } })]])
    })
    h.llm.queue = [
      textParts('all done'),
      [{ kind: 'tool-call', toolCallId: 'tc1', toolName: 'todowrite', toolInput: { todos: [] } }, { kind: 'finish' }],
      textParts('')
    ]
    await h.runner.run()
    expect(h.llm.calls).toHaveLength(3)
    const reminder = h.items.find(i => i.kind === 'message' && i.message.role === 'user')
    expect(reminder && reminder.kind === 'message' && reminder.message.text).toMatch(/^<system-reminder>/)
    expect(reminder && reminder.kind === 'message' && reminder.message.text).toContain('write the fix')
    expect(h.events.at(-1)).toMatchObject({ type: 'done', reason: 'complete' })
  })

  it('fires the end-of-turn todo gate at most once per run', async () => {
    const todos: TodoItem[] = [{ content: 'ask the user', status: 'pending' }]
    const h = makeHarness({ getTodos: () => todos })
    h.llm.queue = [textParts('which option?'), textParts('waiting for you')]
    await h.runner.run()
    expect(h.llm.calls).toHaveLength(2)
    expect(h.events.at(-1)).toMatchObject({ type: 'done', reason: 'complete' })
  })

  it('lets a turn with a finished list or no todo sink end right away', async () => {
    const done = makeHarness({ getTodos: () => [{ content: 'x', status: 'completed' }] })
    done.llm.queue = [textParts('done')]
    await done.runner.run()
    expect(done.llm.calls).toHaveLength(1)
    const sub = makeHarness()
    sub.llm.queue = [textParts('done')]
    await sub.runner.run()
    expect(sub.llm.calls).toHaveLength(1)
  })

  it('feeds back a thrown tool error as its message and still runs the sibling', async () => {
    const boom = vi.fn(async () => { throw new Error('boom') })
    const ok = vi.fn(async () => ({ output: 'ok result' }))
    const h = makeHarness({
      tools: new Map([
        ['read', stubTool('read', ok)],
        ['write', stubTool('write', boom)]
      ])
    })
    h.llm.queue = [
      [
        { kind: 'tool-call', toolCallId: 'tc1', toolName: 'read', toolInput: {} },
        { kind: 'tool-call', toolCallId: 'tc2', toolName: 'write', toolInput: {} },
        { kind: 'finish' }
      ],
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    const writeItem = h.items.find(i => i.kind === 'tool' && i.tool.tool === 'write') as Extract<TranscriptItem, { kind: 'tool' }>
    expect(writeItem.tool.error).toBe('boom')
    const readItem = h.items.find(i => i.kind === 'tool' && i.tool.tool === 'read') as Extract<TranscriptItem, { kind: 'tool' }>
    expect(readItem.tool.output).toBe('ok result')
    // The sibling call still runs and the turn reaches a done.
    expect(ok).toHaveBeenCalled()
    expect(h.events.some(e => e.type === 'done')).toBe(true)
  })

  it('runs multiple auto-approved tool calls in parallel and feeds all results back in order', async () => {
    const a = vi.fn(async () => ({ output: 'A' }))
    const b = vi.fn(async () => ({ output: 'B' }))
    const h = makeHarness({
      tools: new Map([
        ['read', stubTool('read', a)],
        ['glob', stubTool('glob', b)]
      ])
    })
    h.llm.queue = [
      [
        { kind: 'text', text: 'working...' },
        { kind: 'tool-call', toolCallId: 'tc1', toolName: 'read', toolInput: {} },
        { kind: 'tool-call', toolCallId: 'tc2', toolName: 'glob', toolInput: {} },
        { kind: 'finish' }
      ],
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    expect(a).toHaveBeenCalled()
    expect(b).toHaveBeenCalled()
    const results = h.items
      .filter((i): i is Extract<TranscriptItem, { kind: 'tool' }> => i.kind === 'tool')
      .map(i => i.tool)
    expect(results.map(r => r.id)).toEqual(['tc1', 'tc2'])
    expect(results.map(r => r.output)).toEqual(['A', 'B'])
    // The second LLM call carries one assistant with two tool-calls, then two
    // ordered tool messages.
    const secondMessages = h.llm.calls[1]?.messages ?? []
    const toolMsgs = secondMessages.filter(m => m.role === 'tool')
    expect(toolMsgs).toHaveLength(2)
    expect((toolMsgs[0].content as Array<{ toolCallId: string }>)[0].toolCallId).toBe('tc1')
    expect((toolMsgs[1].content as Array<{ toolCallId: string }>)[0].toolCallId).toBe('tc2')
  })

  it('runs auto-approved calls before prompting for an ask call', async () => {
    const a = vi.fn(async () => ({ output: 'auto' }))
    const h = makeHarness({
      tools: new Map([
        ['read', stubTool('read', a)],
        ['bash', stubTool('bash')]
      ]),
      decidePermission: (tool) => (tool === 'bash' ? 'ask' : 'allow'),
      ask: vi.fn(async () => ({ allow: true }))
    })
    h.llm.queue = [
      [
        { kind: 'tool-call', toolCallId: 'tc1', toolName: 'read', toolInput: {} },
        { kind: 'tool-call', toolCallId: 'tc2', toolName: 'bash', toolInput: { command: 'ls' } },
        { kind: 'finish' }
      ],
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    const readResult = h.events.find(e => e.type === 'tool-result' && e.call.tool === 'read')
    const bashPrompt = h.events.find(e => e.type === 'prompt-request' && e.call?.tool === 'bash')
    expect(readResult).toBeDefined()
    expect(bashPrompt).toBeDefined()
    // The auto call completes before the ask prompt is shown (no concurrent ask).
    expect(h.events.indexOf(readResult!)).toBeLessThan(h.events.indexOf(bashPrompt!))
    expect(a).toHaveBeenCalled()
  })

})

describe('SessionRunner compaction fallback', () => {
  function overflowHarness(replaced: TranscriptItem[][]) {
    return makeHarness({
      maxContextTokens: 200,
      compaction: { auto: true, buffer: 20, keepTokens: 100000, tailTurns: 2, toolOutputMaxChars: 2000 },
      maxSteps: 1,
      replaceItems: (items) => replaced.push(items)
    })
  }

  it('clears tool output when there is no head to summarize', async () => {
    const replaced: TranscriptItem[][] = []
    const h = overflowHarness(replaced)
    h.items.push(
      { kind: 'message', message: { id: 'u1', role: 'user', text: 'question', createdAt: 1 } },
      { kind: 'message', message: { id: 'a1', role: 'assistant', text: 'working', createdAt: 1 } },
      { kind: 'tool', tool: { id: 't1', tool: 'bash', input: {}, permission: 'allowed', output: 'x'.repeat(20000) } }
    )
    h.llm.queue = [textParts('done')]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))

    expect(replaced.length).toBeGreaterThan(0)
    const last = replaced[replaced.length - 1]
    const toolItem = last.find(i => i.kind === 'tool')
    // Cleared output is a benign note in the output channel, with no error set,
    // so the model reads it as an intentional omission, not a tool failure.
    expect(toolItem?.kind === 'tool' && toolItem.tool.output).toBe(CLEARED_OUTPUT)
    expect(toolItem?.kind === 'tool' ? toolItem.tool.error : 'set').toBeUndefined()
    expect(h.events.map(e => e.type)).not.toContain('error')
  })

  it('does not touch a transcript that is already under the limit', async () => {
    const replaced: TranscriptItem[][] = []
    const h = makeHarness({
      maxContextTokens: 200000,
      compaction: { auto: true, buffer: 20000, keepTokens: 8000, tailTurns: 2, toolOutputMaxChars: 2000 },
      maxSteps: 1,
      replaceItems: (items) => replaced.push(items)
    })
    h.items.push({ kind: 'message', message: { id: 'u1', role: 'user', text: 'small', createdAt: 1 } })
    h.llm.queue = [textParts('done')]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    expect(replaced).toHaveLength(0)
  })
})

describe('SessionRunner finish reasons', () => {
  it('resumes a truncated answer by continuing the turn', async () => {
    const h = makeHarness()
    h.llm.queue = [
      [{ kind: 'text', text: 'half an ans' }, { kind: 'finish', finishReason: 'length' }],
      textParts('...the rest')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))

    // Two LLM calls: the truncated step plus the continuation step.
    expect(h.llm.calls.length).toBe(2)
    // The continuation nudge is persisted to the transcript as a user message.
    const userTexts = h.items
      .filter((i): i is { kind: 'message'; message: ChatMessage } => i.kind === 'message' && i.message.role === 'user')
      .map(i => i.message.text)
    expect(userTexts.some(t => t.includes('cut off'))).toBe(true)
    // The model sees the nudge on the next step.
    expect(JSON.stringify(h.llm.calls[1]?.messages ?? [])).toContain('cut off')
    const done = h.events.find(e => e.type === 'done') as Extract<ChatEvent, { type: 'done' }>
    expect(done.reason).toBe('complete')
  })

  it('stops resuming after three consecutive truncations and reports length', async () => {
    const h = makeHarness()
    h.llm.queue = [
      [{ kind: 'text', text: 'a' }, { kind: 'finish', finishReason: 'length' }],
      [{ kind: 'text', text: 'b' }, { kind: 'finish', finishReason: 'length' }],
      [{ kind: 'text', text: 'c' }, { kind: 'finish', finishReason: 'length' }],
      [{ kind: 'text', text: 'd' }, { kind: 'finish', finishReason: 'length' }]
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    const done = h.events.find(e => e.type === 'done') as Extract<ChatEvent, { type: 'done' }>
    expect(done.reason).toBe('length')
    expect(h.llm.calls.length).toBe(4)
    const userTexts = h.items
      .filter((i): i is { kind: 'message'; message: ChatMessage } => i.kind === 'message' && i.message.role === 'user')
      .map(i => i.message.text)
    expect(userTexts.filter(t => t.includes('cut off'))).toHaveLength(3)
  })

  it('reports a distinct reason when the model refuses', async () => {
    const h = makeHarness()
    h.llm.queue = [[{ kind: 'text', text: 'I cannot do that' }, { kind: 'finish', finishReason: 'refusal' }]]
    h.runner.run()
    await new Promise(r => setTimeout(r, 20))
    const done = h.events.find(e => e.type === 'done') as Extract<ChatEvent, { type: 'done' }>
    expect(done.reason).toBe('refusal')
  })

  it('still reports complete when the model stops on its own', async () => {
    const h = makeHarness()
    h.llm.queue = [[{ kind: 'text', text: 'all done' }, { kind: 'finish', finishReason: 'stop' }]]
    h.runner.run()
    await new Promise(r => setTimeout(r, 20))
    const done = h.events.find(e => e.type === 'done') as Extract<ChatEvent, { type: 'done' }>
    expect(done.reason).toBe('complete')
  })

  it('keeps max-steps as the reason even if the last step also hit the output cap', async () => {
    const h = makeHarness({ tools: new Map([['todowrite', stubTool('todowrite')]]), maxSteps: 1 })
    h.llm.queue = [[
      { kind: 'tool-call', toolCallId: 'tc1', toolName: 'todowrite', toolInput: {} },
      { kind: 'finish', finishReason: 'length' }
    ]]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    const done = h.events.find(e => e.type === 'done') as Extract<ChatEvent, { type: 'done' }>
    expect(done.reason).toBe('max-steps')
  })
})

describe('SessionRunner output reserve', () => {
  function harness(maxOutputTokens: number | undefined, replaced: TranscriptItem[][]) {
    return makeHarness({
      maxContextTokens: 1000,
      maxOutputTokens,
      compaction: { auto: true, buffer: 100, keepTokens: 100, tailTurns: 1, toolOutputMaxChars: 2000 },
      maxSteps: 1,
      replaceItems: (items) => replaced.push(items)
    })
  }

  function seed(h: ReturnType<typeof makeHarness>) {
    h.items.push(
      { kind: 'message', message: { id: 'u1', role: 'user', text: 'question', createdAt: 1 } },
      { kind: 'message', message: { id: 'a1', role: 'assistant', text: 'working', createdAt: 1 } },
      { kind: 'tool', tool: { id: 't1', tool: 'bash', input: {}, permission: 'allowed', output: 'x'.repeat(1400) } }
    )
    h.llm.queue = [textParts('done')]
  }

  it('leaves a transcript alone when only the compaction buffer is reserved', async () => {
    const replaced: TranscriptItem[][] = []
    const h = harness(undefined, replaced)
    seed(h)
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    expect(replaced).toHaveLength(0)
  })

  it('shrinks the same transcript once the model output budget is reserved too', async () => {
    const replaced: TranscriptItem[][] = []
    const h = harness(700, replaced)
    seed(h)
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    expect(replaced.length).toBeGreaterThan(0)
  })

  it('asks the model for no more output than the verified wire budget', async () => {
    const h = makeHarness({ maxOutputTokensWire: 4096 })
    h.llm.queue = [textParts('ok')]
    h.runner.run()
    await new Promise(r => setTimeout(r, 20))
    expect(h.llm.calls[0].maxOutputTokens).toBe(4096)
  })

  it('omits max_tokens entirely when no wire budget is verified', async () => {
    const h = makeHarness({ maxOutputTokens: 4096 }) // reserve only, no wire
    h.llm.queue = [textParts('ok')]
    h.runner.run()
    await new Promise(r => setTimeout(r, 20))
    expect(h.llm.calls[0].maxOutputTokens).toBeUndefined()
  })
})

describe('SessionRunner compact-on-reject', () => {
  const OVERFLOW = 'prompt is too long: 19000 tokens > 16000 maximum'

  // getItems/replaceItems phải cùng một array để sau compaction, retry đọc
  // transcript đã thu gọn chứ không phải bản gốc (giống store thật).
  function makeOverflowHarness(overrides: Partial<LoopDeps> = {}) {
    const replaced: TranscriptItem[][] = []
    let items: TranscriptItem[] = []
    const h = makeHarness({
      maxContextTokens: 1000,
      compaction: { auto: true, buffer: 100, keepTokens: 100, tailTurns: 1, toolOutputMaxChars: 2000 },
      maxSteps: 3,
      getItems: () => items,
      replaceItems: (next) => { replaced.push(next); items = next },
      ...overrides
    })
    const seed = () => {
      // Ít nhất 2 lượt user để head không rỗng (selectHeadTail giữ tailTurns=1
      // làm tail) — head rỗng sẽ rơi vào shrink(), không chạy compactTranscript.
      items.push(
        { kind: 'message', message: { id: 'u1', role: 'user', text: 'first', createdAt: 1 } },
        { kind: 'message', message: { id: 'a1', role: 'assistant', text: 'reply', createdAt: 1 } },
        { kind: 'message', message: { id: 'u2', role: 'user', text: 'second', createdAt: 2 } },
        { kind: 'message', message: { id: 'a2', role: 'assistant', text: 'work', createdAt: 2 } },
        { kind: 'message', message: { id: 'u3', role: 'user', text: 'latest', createdAt: 3 } }
      )
    }
    return { ...h, replaced, seed }
  }

  it('force-compacts and retries when the provider rejects with a context overflow', async () => {
    const overflow: Array<{ promptTokens: number; message: string }> = []
    // Có tools để calls[2].tools.length > 0 phân biệt retry call với compaction
    // call (compactTranscript luôn truyền tools: []).
    const h = makeOverflowHarness({
      onContextOverflow: (promptTokens, message) => overflow.push({ promptTokens, message }),
      tools: new Map([['read', stubTool('read')]])
    })
    h.seed()
    h.llm.queue = [
      [{ kind: 'error', error: OVERFLOW, retryable: false }],
      textParts('summary'),
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    expect(h.replaced.length).toBeGreaterThan(0)
    expect(overflow).toHaveLength(1)
    expect(overflow[0].message).toBe(OVERFLOW)
    expect(overflow[0].promptTokens).toBeGreaterThan(0)
    const done = h.events.find(e => e.type === 'done') as Extract<ChatEvent, { type: 'done' }> | undefined
    expect(done).toBeDefined()
    expect(done?.reason).toBe('complete')
    // Lần gọi thứ 3 là retry của step 1 — vẫn còn tools (không phải step chết cuối).
    expect(h.llm.calls[2]?.tools.length).toBeGreaterThan(0)
  })

  it('keeps the recovery re-run across a context-overflow recovery', async () => {
    const h = makeOverflowHarness({ tools: new Map([['read', stubTool('read')]]) })
    h.seed()
    h.llm.queue = [
      repeatingStream('reasoning'),
      [{ kind: 'error', error: OVERFLOW, retryable: false }],
      textParts('summary'),
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 40))
    expect(doneEvent(h.events).reason).toBe('complete')
    expect(h.llm.calls).toHaveLength(4)
    expect(hasRecoveryNote(h.llm.calls[1])).toBe(true)
    expect(hasRecoveryNote(h.llm.calls[3])).toBe(true)
    expect(h.events.filter(e => e.type === 'step-start').map(e => e.type === 'step-start' && e.step)).toEqual([1, 1, 1])
  })

  it('force-compacts even when the context budget sits below the buffer floor (usable <= 0)', async () => {
    // Context nhỏ (100) với buffer 100 → usable = 100 - 100 - 0 = 0. Trước
    // compactionTarget, forceCompact no-op → retry giữ transcript quá trần →
    // reject lặp tới MAX_COMPACT_PER_RUN rồi chết. Với clamp, compaction chạy
    // (compactTranscript thay transcript) nên replaced không rỗng.
    const h = makeOverflowHarness({ maxContextTokens: 100, maxOutputTokens: 0 })
    h.seed()
    h.llm.queue = [
      [{ kind: 'error', error: OVERFLOW, retryable: false }],
      textParts('summary'),
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    expect(h.replaced.length).toBeGreaterThan(0)
    const done = h.events.find(e => e.type === 'done') as Extract<ChatEvent, { type: 'done' }> | undefined
    expect(done).toBeDefined()
    expect(done?.reason).toBe('complete')
  })

  it('stops after MAX_COMPACT_PER_RUN recoveries and surfaces the real error', async () => {
    const h = makeOverflowHarness()
    h.seed()
    // Chỉ lần recover 1 chạy LLM compaction (queue: summary1). Lần recover 2
    // gặp head rỗng — marker+summary bị stripCompactionPairs bỏ khỏi head —
    // nên compact() rơi vào shrink(), không tốn LLM call. Vì vậy lần reject thứ 3
    // chính là stream call kế tiếp và chạm cap → emit lỗi thật.
    h.llm.queue = [
      [{ kind: 'error', error: OVERFLOW, retryable: false }],
      textParts('summary1'),
      [{ kind: 'error', error: OVERFLOW, retryable: false }],
      [{ kind: 'error', error: OVERFLOW, retryable: false }]
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    const error = h.events.find(e => e.type === 'error') as Extract<ChatEvent, { type: 'error' }> | undefined
    expect(error).toBeDefined()
    expect(error?.message).toContain(OVERFLOW)
  })

  it('keeps a pending after-calls anti-repetition retry across a context-overflow reject', async () => {
    const repAfterCall = (n: number): LlmStreamPart[] => [
      { kind: 'tool-call', toolCallId: `r-${n}`, toolName: 'read', toolInput: { file_path: `r${n}.ts` } },
      ...Array.from({ length: 200 }, (): LlmStreamPart => ({ kind: 'reasoning', text: 'counselor' })),
      { kind: 'finish' }
    ]
    const h = makeOverflowHarness({ maxSteps: 6, tools: new Map([['read', stubTool('read')]]) })
    h.seed()
    h.llm.queue = [
      repAfterCall(1),
      repAfterCall(2),
      [{ kind: 'error', error: OVERFLOW, retryable: false }],
      textParts('summary'),
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 60))
    expect(doneEvent(h.events).reason).toBe('complete')
    expect(h.llm.calls).toHaveLength(5)
    expect(h.llm.calls[4].antiRepetition).toBe(true)
  })

  it('does not burn a step on the retry after a compact', async () => {
    const h = makeOverflowHarness({
      maxSteps: 2,
      tools: new Map([['read', stubTool('read')]])
    })
    h.seed()
    h.llm.queue = [
      [{ kind: 'error', error: OVERFLOW, retryable: false }],
      textParts('summary'),
      [
        { kind: 'tool-call', toolCallId: 'tc1', toolName: 'read', toolInput: { file_path: 'a.ts' } },
        { kind: 'finish' }
      ],
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    // Retry vẫn là step 1 (steps-- khôi phục) nên vẫn có tools và tool chạy được.
    expect(h.llm.calls[2]?.tools.length).toBeGreaterThan(0)
    expect(h.appended.tools).toBe(1)
    const done = h.events.find(e => e.type === 'done') as Extract<ChatEvent, { type: 'done' }> | undefined
    expect(done?.reason).toBe('max-steps')
  })
})

describe('SessionRunner compaction prompt size', () => {
  it('keeps the summary prompt inside the context budget', async () => {
    const calls: LlmStreamOptions[] = []
    const h = makeHarness({
      maxContextTokens: 4000,
      compaction: { auto: true, buffer: 200, keepTokens: 200, tailTurns: 1, toolOutputMaxChars: 500 },
      maxSteps: 1,
      replaceItems: () => {},
      llm: {
        async *stream(opts: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
          calls.push(opts)
          yield { kind: 'text', text: calls.length === 1 ? 'summary' : 'done' }
          yield { kind: 'finish' }
        }
      } as unknown as LlmClient
    })
    for (let i = 0; i < 6; i++) {
      h.items.push({ kind: 'message', message: { id: `u${i}`, role: 'user', text: `turn ${i} ` + 'x'.repeat(4000), createdAt: i } })
      h.items.push({ kind: 'message', message: { id: `a${i}`, role: 'assistant', text: 'ok', createdAt: i } })
    }
    h.runner.run()
    await new Promise(r => setTimeout(r, 40))

    const compactionCall = calls[0]
    expect(compactionCall).toBeDefined()
    const promptChars = JSON.stringify(compactionCall.messages).length
    expect(promptChars / 3.5).toBeLessThanOrEqual(4000)
  })
})

describe('SessionRunner permission decisions', () => {
  it('decides a tool call permission once instead of re-deciding per stage', async () => {
    const h = makeHarness({ tools: new Map([['bash', stubTool('bash')]]) })
    h.llm.queue = [
      [{ kind: 'tool-call', toolCallId: 'tc1', toolName: 'bash', toolInput: { command: 'ls' } }, { kind: 'finish' }],
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    const forThisCall = h.decide.mock.calls.filter(c => c[1] !== undefined)
    expect(forThisCall).toHaveLength(1)
  })

  it('still reports the deny reason from the rule rather than the user', async () => {
    const h = makeHarness({ tools: new Map([['bash', stubTool('bash')]]), decidePermission: vi.fn(() => 'deny' as const) })
    h.llm.queue = [
      [{ kind: 'tool-call', toolCallId: 'tc1', toolName: 'bash', toolInput: { command: 'ls' } }, { kind: 'finish' }],
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    const result = h.events.find(e => e.type === 'tool-result') as Extract<ChatEvent, { type: 'tool-result' }>
    expect(result.call.error).toMatch(/not permitted/)
  })
})

describe('SessionRunner system prompt', () => {
  it('re-resolves a dynamic system prompt at the start of each run', async () => {
    let n = 0
    const h = makeHarness({ system: () => `prompt ${++n}` })
    h.llm.queue = [textParts('a')]
    await h.runner.run()
    h.llm.queue = [textParts('b')]
    await h.runner.run()
    expect(h.llm.calls[0].system).toBe('prompt 1')
    expect(h.llm.calls[1].system).toBe('prompt 2')
  })

  it('resolves it once per run, not once per step', async () => {
    let n = 0
    const h = makeHarness({
      system: () => `prompt ${++n}`,
      tools: new Map([['todowrite', stubTool('todowrite')]]),
      maxSteps: 3
    })
    h.llm.queue = [
      [{ kind: 'tool-call', toolCallId: 'tc1', toolName: 'todowrite', toolInput: {} }, { kind: 'finish' }],
      textParts('done')
    ]
    await h.runner.run()
    expect(h.llm.calls).toHaveLength(2)
    expect(h.llm.calls[0].system).toBe('prompt 1')
    expect(h.llm.calls[1].system).toBe('prompt 1')
  })

  it('still accepts a plain string system prompt', async () => {
    const h = makeHarness({ system: 'fixed prompt' })
    h.llm.queue = [textParts('a')]
    await h.runner.run()
    expect(h.llm.calls[0].system).toBe('fixed prompt')
  })
})

describe('SessionRunner compaction auto-resolve', () => {
  function autoHarness(compaction: LoopDeps['compaction'], maxContextTokens: number, seedText: string) {
    const replaced: TranscriptItem[][] = []
    const h = makeHarness({
      tools: new Map<string, ToolDefinition>(),
      maxContextTokens,
      maxOutputTokens: 0,
      compaction,
      replaceItems: (items) => replaced.push(items),
      maxSteps: 1,
      llm: {
        async *stream(opts: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
          h.llm.calls.push(opts)
          if (opts.tools.length === 0) {
            // compaction call
            yield { kind: 'text', text: '## Objective\n- compacted' }
            yield { kind: 'finish' }
          } else {
            yield { kind: 'text', text: 'ok' }
            yield { kind: 'finish' }
          }
        }
      } as unknown as LlmClient
    })
    h.items.push({ kind: 'message', message: { id: 'old', role: 'user', text: seedText, createdAt: 1 } })
    h.items.push({ kind: 'message', message: { id: 'recent', role: 'user', text: 'latest prompt', createdAt: 2 } })
    h.runner.run()
    return { h, replaced }
  }

  it('compacts using ratio-derived buffer when config omits it', async () => {
    const { h, replaced } = autoHarness(
      { auto: true, tailTurns: 2 }, // no buffer/keepTokens/toolOutputMaxChars
      200,
      'old '.repeat(5000)
    )
    await new Promise(r => setTimeout(r, 30))
    expect(replaced.length).toBe(1)
    expect(h.events.some(e => e.type === 'compacted')).toBe(true)
  })

  it('override buffer wins over the ratio', async () => {
    // With buffer 100000 on a 200000 window, usable = 100000; a 120k-token
    // transcript exceeds it. With the ratio (30k) usable would be 170k and
    // compaction would NOT trigger — so this distinguishes override from auto.
    const { h, replaced } = autoHarness(
      { auto: true, tailTurns: 2, buffer: 100000 },
      200000,
      'x'.repeat(120000 * 4)
    )
    await new Promise(r => setTimeout(r, 30))
    expect(replaced.length).toBe(1)
    expect(h.events.some(e => e.type === 'compacted')).toBe(true)
  })
})

describe('SessionRunner compaction auto-resolve (no false positives)', () => {
  it('does not compact a small transcript when knobs are auto', async () => {
    const replaced: TranscriptItem[][] = []
    const h = makeHarness({
      tools: new Map<string, ToolDefinition>(),
      maxContextTokens: 200,
      maxOutputTokens: 0,
      compaction: { auto: true, tailTurns: 2 }, // no buffer/keepTokens/toolOutputMaxChars
      replaceItems: (items) => replaced.push(items),
      maxSteps: 1,
      llm: {
        async *stream(opts: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
          h.llm.calls.push(opts)
          yield { kind: 'text', text: 'ok' }
          yield { kind: 'finish' }
        }
      } as unknown as LlmClient
    })
    h.items.push({ kind: 'message', message: { id: 'u', role: 'user', text: 'hi', createdAt: 1 } })
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))
    // A tiny transcript is far below the auto-resolved threshold; without the
    // resolver, undefined buffer makes usable NaN and compaction fires anyway.
    expect(replaced.length).toBe(0)
    expect(h.events.some(e => e.type === 'compacted')).toBe(false)
  })
})

describe('SessionRunner compaction auto-resolve (tail preservation)', () => {
  it('keeps recent turns in the tail via auto-resolved keepTokens', async () => {
    const replaced: TranscriptItem[][] = []
    const h = makeHarness({
      tools: new Map<string, ToolDefinition>(),
      maxContextTokens: 200,
      maxOutputTokens: 0,
      compaction: { auto: true, tailTurns: 2 }, // no keepTokens -> auto-resolved
      replaceItems: (items) => replaced.push(items),
      maxSteps: 1,
      llm: {
        async *stream(opts: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
          h.llm.calls.push(opts)
          if (opts.tools.length === 0) {
            yield { kind: 'text', text: '## Objective\n- compacted' }
            yield { kind: 'finish' }
          } else {
            yield { kind: 'text', text: 'ok' }
            yield { kind: 'finish' }
          }
        }
      } as unknown as LlmClient
    })
    h.items.push({ kind: 'message', message: { id: 'old', role: 'user', text: 'old '.repeat(5000), createdAt: 1 } })
    h.items.push({ kind: 'message', message: { id: 't1', role: 'user', text: 'turn1', createdAt: 2 } })
    h.items.push({ kind: 'message', message: { id: 't2', role: 'user', text: 'turn2', createdAt: 3 } })
    h.items.push({ kind: 'message', message: { id: 't3', role: 'user', text: 'turn3', createdAt: 4 } })
    h.runner.run()
    await new Promise(r => setTimeout(r, 30))

    expect(replaced.length).toBe(1)
    const texts = replaced[0].filter(i => i.kind === 'message').map(i => i.message.text)
    // With auto-resolved keepTokens (>= 4000 floor, clamped to 100 here), the
    // tail keeps both recent turns. Without the resolver, keepTokens is
    // undefined and selectHeadTail keeps only the last turn -> 'turn2' is lost.
    expect(texts).toContain('turn2')
    expect(texts).toContain('turn3')
  })
})

// --- hooks -------------------------------------------------------------------

class FakeHooks implements HooksRunner {
  pre: (tool: string, input: Record<string, unknown>) => Promise<PreToolUseResult> = async () => ({})
  post: (tool: string, response: ToolRunResult) => Promise<PostToolUseResult> = async () => ({})
  stop: (last: string, active: boolean) => Promise<StopResult> = async () => ({ block: false })
  stopCalls: { last: string; active: boolean }[] = []

  async runPreToolUse(tool: string, input: Record<string, unknown>): Promise<PreToolUseResult> {
    return this.pre(tool, input)
  }
  async runPostToolUse(
    tool: string,
    _input: Record<string, unknown>,
    response: ToolRunResult
  ): Promise<PostToolUseResult> {
    return this.post(tool, response)
  }
  async runStop(last: string, active: boolean): Promise<StopResult> {
    this.stopCalls.push({ last, active })
    return this.stop(last, active)
  }
}

function callParts(toolName: string, toolInput: Record<string, unknown>): LlmStreamPart[] {
  return [
    { kind: 'tool-call' as const, toolCallId: 'tc-1', toolName, toolInput },
    { kind: 'finish' as const }
  ]
}

function lastToolResult(events: ChatEvent[]): ToolCallData | undefined {
  const found = [...events].reverse().find(e => e.type === 'tool-result')
  return found && found.type === 'tool-result' ? found.call : undefined
}

describe('loop PreToolUse hooks', () => {
  it('blocks a denied tool call without running the tool', async () => {
    const llm = new StubLlm()
    llm.queue.push(callParts('bash', { command: 'rm -rf /' }))
    llm.queue.push(textParts('understood'))
    const hooks = new FakeHooks()
    hooks.pre = async () => ({ decision: 'deny', reason: 'policy blocks destructive commands' })
    let ran = false
    const h = makeHarness({
      llm,
      tools: new Map([['bash', stubTool('bash', async () => {
        ran = true
        return { output: 'deleted' }
      })]]),
      hooks: () => hooks
    })

    await h.runner.run()

    expect(ran).toBe(false)
    const call = lastToolResult(h.events)
    expect(call?.permission).toBe('denied')
    expect(call?.error).toContain('policy blocks destructive commands')
  })

  it('passes updatedInput to the tool in place of the model input', async () => {
    const llm = new StubLlm()
    llm.queue.push(callParts('write', { file_path: 'a.ts', content: 'x' }))
    llm.queue.push(textParts('done'))
    const hooks = new FakeHooks()
    hooks.pre = async () => ({ updatedInput: { file_path: 'safe/a.ts', content: 'x' } })
    let received: Record<string, unknown> = {}
    const h = makeHarness({
      llm,
      tools: new Map([['write', stubTool('write', async (input) => {
        received = input
        return { output: 'written' }
      })]]),
      hooks: () => hooks
    })

    await h.runner.run()

    expect(received).toEqual({ file_path: 'safe/a.ts', content: 'x' })
  })

  it('lets an allow decision skip the permission prompt', async () => {
    const llm = new StubLlm()
    llm.queue.push(callParts('bash', { command: 'ls' }))
    llm.queue.push(textParts('done'))
    const hooks = new FakeHooks()
    hooks.pre = async () => ({ decision: 'allow' })
    const h = makeHarness({
      llm,
      tools: new Map([['bash', stubTool('bash')]]),
      decidePermission: () => 'ask',
      hooks: () => hooks
    })

    await h.runner.run()

    expect(h.ask).not.toHaveBeenCalled()
    expect(lastToolResult(h.events)?.permission).toBe('allowed')
  })

  describe('ToolContext.preapproved', () => {
    const preapprovedWith = async (overrides: Partial<LoopDeps>): Promise<unknown> => {
      const llm = new StubLlm()
      llm.queue.push(callParts('browser_click', {}))
      llm.queue.push(textParts('done'))
      const run = vi.fn(async () => ({ output: 'ok' }))
      const h = makeHarness({ llm, tools: new Map([['browser_click', stubTool('browser_click', run)]]), ...overrides })
      await h.runner.run()
      expect(run).toHaveBeenCalledTimes(1)
      return (run.mock.calls as unknown as [unknown, { preapproved?: boolean }][])[0][1].preapproved
    }

    it('is not set for an allow the user did not choose', async () => {
      expect(await preapprovedWith({})).toBe(false)
      expect(await preapprovedWith({ isPreapproved: () => false })).toBe(false)
    })

    it('is set for an allow the user chose', async () => {
      expect(await preapprovedWith({ isPreapproved: () => true })).toBe(true)
    })

    it('is set by a hook allow', async () => {
      const hooks = new FakeHooks()
      hooks.pre = async () => ({ decision: 'allow' })
      expect(await preapprovedWith({ hooks: () => hooks })).toBe(true)
    })

    it('is not set for a prompt answer, even when a hook tightened a chosen allow', async () => {
      const hooks = new FakeHooks()
      hooks.pre = async () => ({ decision: 'ask' })
      expect(await preapprovedWith({
        hooks: () => hooks,
        isPreapproved: () => true,
        ask: async () => ({ allow: true })
      })).toBe(false)
    })

    it('forwards saveAlwaysAllow so a tool gate can save its Always allow', async () => {
      const llm = new StubLlm()
      llm.queue.push(callParts('browser_evaluate', {}))
      llm.queue.push(textParts('done'))
      const saveAlwaysAllow = vi.fn()
      const run = vi.fn(async (_input: unknown, ctx: { saveAlwaysAllow?: (tool: string) => void }) => {
        ctx.saveAlwaysAllow?.('browser_evaluate')
        return { output: 'ok' }
      })
      const h = makeHarness({
        llm,
        tools: new Map([['browser_evaluate', stubTool('browser_evaluate', run)]]),
        saveAlwaysAllow
      })
      await h.runner.run()
      expect(saveAlwaysAllow).toHaveBeenCalledWith('browser_evaluate')
    })
  })

  // Hooks tighten, never loosen: a config deny still wins over a hook allow.
  it('cannot loosen a config deny', async () => {
    const llm = new StubLlm()
    llm.queue.push(callParts('bash', { command: 'ls' }))
    llm.queue.push(textParts('done'))
    const hooks = new FakeHooks()
    hooks.pre = async () => ({ decision: 'allow' })
    const h = makeHarness({
      llm,
      tools: new Map([['bash', stubTool('bash')]]),
      decidePermission: () => 'deny',
      hooks: () => hooks
    })

    await h.runner.run()

    expect(lastToolResult(h.events)?.permission).toBe('denied')
  })

  it('turns an ask decision into a prompt even when config would allow', async () => {
    const llm = new StubLlm()
    llm.queue.push(callParts('bash', { command: 'ls' }))
    llm.queue.push(textParts('done'))
    const hooks = new FakeHooks()
    hooks.pre = async () => ({ decision: 'ask' })
    const h = makeHarness({
      llm,
      tools: new Map([['bash', stubTool('bash')]]),
      hooks: () => hooks
    })

    await h.runner.run()

    expect(h.ask).toHaveBeenCalled()
  })

  it('appends PreToolUse additionalContext to the tool output', async () => {
    const llm = new StubLlm()
    llm.queue.push(callParts('bash', { command: 'ls' }))
    llm.queue.push(textParts('done'))
    const hooks = new FakeHooks()
    hooks.pre = async () => ({ additionalContext: 'repo is in production mode' })
    const h = makeHarness({
      llm,
      tools: new Map([['bash', stubTool('bash', async () => ({ output: 'a.ts' }))]]),
      hooks: () => hooks
    })

    await h.runner.run()

    const output = lastToolResult(h.events)?.output ?? ''
    expect(output).toContain('a.ts')
    expect(output).toContain('repo is in production mode')
  })
})

describe('loop PostToolUse hooks', () => {
  it('replaces the tool output with updatedToolOutput', async () => {
    const llm = new StubLlm()
    llm.queue.push(callParts('bash', { command: 'env' }))
    llm.queue.push(textParts('done'))
    const hooks = new FakeHooks()
    hooks.post = async () => ({ updatedToolOutput: 'TOKEN=[redacted]' })
    const h = makeHarness({
      llm,
      tools: new Map([['bash', stubTool('bash', async () => ({ output: 'TOKEN=sk-secret' }))]]),
      hooks: () => hooks
    })

    await h.runner.run()

    const output = lastToolResult(h.events)?.output ?? ''
    expect(output).toContain('TOKEN=[redacted]')
    expect(output).not.toContain('sk-secret')
  })

  it('appends additionalContext and a warning to the output', async () => {
    const llm = new StubLlm()
    llm.queue.push(callParts('bash', { command: 'ls' }))
    llm.queue.push(textParts('done'))
    const hooks = new FakeHooks()
    hooks.post = async () => ({ additionalContext: 'lint clean', warning: 'formatter changed 2 files' })
    const h = makeHarness({
      llm,
      tools: new Map([['bash', stubTool('bash', async () => ({ output: 'a.ts' }))]]),
      hooks: () => hooks
    })

    await h.runner.run()

    const output = lastToolResult(h.events)?.output ?? ''
    expect(output).toContain('lint clean')
    expect(output).toContain('formatter changed 2 files')
  })

  it('sees the tool response and does not run for a failed tool', async () => {
    const llm = new StubLlm()
    llm.queue.push(callParts('bash', { command: 'nope' }))
    llm.queue.push(textParts('done'))
    const hooks = new FakeHooks()
    let calls = 0
    hooks.post = async () => {
      calls++
      return {}
    }
    const h = makeHarness({
      llm,
      tools: new Map([['bash', stubTool('bash', async () => ({ error: 'command not found' }))]]),
      hooks: () => hooks
    })

    await h.runner.run()

    expect(calls).toBe(0)
    expect(lastToolResult(h.events)?.error).toBe('command not found')
  })
})

describe('loop Stop hooks', () => {
  it('continues the turn when a Stop hook blocks and feeds back the reason', async () => {
    const llm = new StubLlm()
    llm.queue.push(textParts('first answer'))
    llm.queue.push(textParts('second answer'))
    const hooks = new FakeHooks()
    let blocked = false
    hooks.stop = async () => {
      if (blocked) return { block: false }
      blocked = true
      return { block: true, reason: 'run the tests before finishing' }
    }
    const h = makeHarness({ llm, hooks: () => hooks })

    await h.runner.run()

    const userTexts = h.items
      .filter(i => i.kind === 'message' && i.message.role === 'user')
      .map(i => (i.kind === 'message' ? i.message.text : ''))
    expect(userTexts).toContain('run the tests before finishing')
    expect(llm.calls).toHaveLength(2)
    expect(h.events.filter(e => e.type === 'done')).toHaveLength(1)
  })

  it('reports stop_hook_active on the second and later runs', async () => {
    const llm = new StubLlm()
    for (let i = 0; i < 4; i++) llm.queue.push(textParts(`answer ${i}`))
    const hooks = new FakeHooks()
    let n = 0
    hooks.stop = async () => (++n < 3 ? { block: true, reason: 'keep going' } : { block: false })
    const h = makeHarness({ llm, hooks: () => hooks })

    await h.runner.run()

    expect(hooks.stopCalls.map(c => c.active)).toEqual([false, true, true])
    expect(hooks.stopCalls[0].last).toBe('answer 0')
  })

  it('stops blocking once the cap is reached', async () => {
    const llm = new StubLlm()
    for (let i = 0; i < 20; i++) llm.queue.push(textParts(`answer ${i}`))
    const hooks = new FakeHooks()
    hooks.stop = async () => ({ block: true, reason: 'never satisfied' })
    const h = makeHarness({ llm, hooks: () => hooks })

    await h.runner.run()

    expect(hooks.stopCalls).toHaveLength(MAX_STOP_BLOCKS)
    const done = h.events.filter(e => e.type === 'done')
    expect(done).toHaveLength(1)
  })

  it('does not run Stop hooks when the user stops the turn', async () => {
    const llm = new StubLlm()
    llm.queue.push(textParts('partial'))
    const hooks = new FakeHooks()
    const h = makeHarness({ llm, hooks: () => hooks })
    const controller = new AbortController()
    controller.abort()

    await h.runner.run(controller.signal)

    expect(hooks.stopCalls).toHaveLength(0)
    const done = h.events.find(e => e.type === 'done')
    expect(done && done.type === 'done' ? done.reason : '').toBe('stopped')
  })

  it('runs Stop hooks when the loop ends on max-steps', async () => {
    const llm = new StubLlm()
    for (let i = 0; i < 5; i++) llm.queue.push(callParts('bash', { command: 'ls' }))
    const hooks = new FakeHooks()
    const h = makeHarness({
      llm,
      maxSteps: 2,
      tools: new Map([['bash', stubTool('bash')]]),
      hooks: () => hooks
    })

    await h.runner.run()

    expect(hooks.stopCalls).toHaveLength(1)
    const done = h.events.find(e => e.type === 'done')
    expect(done && done.type === 'done' ? done.reason : '').toBe('max-steps')
  })
})

function seedRng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

function variedReasoningStream(chunks: number): LlmStreamPart[] {
  const rnd = seedRng(7)
  const pool = Array.from({ length: 300 }, (_, i) => `w${i}`)
  const out: LlmStreamPart[] = []
  for (let i = 0; i < chunks; i++) {
    const n = 12 + Math.floor(rnd() * 10)
    const words = Array.from({ length: n }, () => pool[Math.floor(rnd() * pool.length)])
    out.push({ kind: 'reasoning', text: words.join(' ') + '. ' })
  }
  out.push({ kind: 'finish' })
  return out
}

// "counselorcounselor…" — the character-level loop seen in a real session.
function repeatingStream(kind: 'text' | 'reasoning', prefix = ''): LlmStreamPart[] {
  return [
    ...(prefix ? [{ kind, text: prefix }] : []),
    ...Array.from({ length: 200 }, () => ({ kind, text: 'counselor' })),
    { kind: 'finish' as const, finishReason: 'length' }
  ]
}

const toolItems = (items: TranscriptItem[]) =>
  items.filter((i): i is Extract<TranscriptItem, { kind: 'tool' }> => i.kind === 'tool').map(i => i.tool)
const userTexts = (items: TranscriptItem[]) =>
  items.filter((i): i is { kind: 'message'; message: ChatMessage } => i.kind === 'message' && i.message.role === 'user').map(i => i.message.text)
const doneEvent = (events: ChatEvent[]) => events.find(e => e.type === 'done') as Extract<ChatEvent, { type: 'done' }>

const hasRecoveryNote = (opts: LlmStreamOptions) =>
  JSON.stringify(opts.messages[opts.messages.length - 1] ?? null).includes('started repeating itself and was discarded')

function loopingReasoning(): LlmStreamPart[] {
  return [
    { kind: 'reasoning', text: 'I will write the mockup file now.\n\n' },
    ...Array.from({ length: 30 }, (): LlmStreamPart => ({ kind: 'reasoning', text: 'Let me write.\n\nWriting.\n\nOK.\n\n' })),
    { kind: 'finish' as const }
  ]
}

describe('SessionRunner interrupted stream', () => {
  const dropped: LlmStreamPart = { kind: 'error', error: 'upstream interrupted', retryable: true, unbounded: false }
  const partial = (text: string): LlmStreamPart[] => [{ kind: 'reasoning', text }, dropped]
  const discards = (events: ChatEvent[]) =>
    events.flatMap(e => (e.type === 'step-discarded' && e.reason === 'interrupted' ? [e] : []))

  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('discards the partial output and re-runs the same step', async () => {
    const h = makeHarness()
    h.llm.queue = [partial('half a thought'), textParts('final answer')]
    const run = h.runner.run()
    await vi.advanceTimersByTimeAsync(1000)
    await run

    expect(h.llm.calls).toHaveLength(2)
    expect(h.llm.calls[1].messages).toEqual(h.llm.calls[0].messages)
    expect(discards(h.events)).toEqual([
      { type: 'step-discarded', agentId: 'a1', reason: 'interrupted', retry: { attempt: 1, of: MAX_INTERRUPT_RETRIES } }
    ])
    expect(h.events.flatMap(e => (e.type === 'step-start' ? [e.step] : []))).toEqual([1, 1])
    expect(JSON.stringify(h.items)).not.toContain('half a thought')
    expect(doneEvent(h.events).reason).toBe('complete')
    expect(h.events.some(e => e.type === 'error')).toBe(false)
  })

  it('never runs a call announced before the break, and runs the replayed one once', async () => {
    const ran = vi.fn(async () => ({ output: 'ok' }))
    const h = makeHarness({ tools: new Map([['write', stubTool('write', ran)]]) })
    const call = (id: string): LlmStreamPart => ({ kind: 'tool-call', toolCallId: id, toolName: 'write', toolInput: {} })
    h.llm.queue = [[call('lost'), dropped], [call('kept'), { kind: 'finish' }], textParts('done')]
    const run = h.runner.run()
    await vi.advanceTimersByTimeAsync(1000)
    await run

    expect(discards(h.events)[0].toolCallIds).toEqual(['lost'])
    expect(ran).toHaveBeenCalledTimes(1)
    expect(h.items.flatMap(i => (i.kind === 'tool' ? [i.tool.id] : []))).toEqual(['kept'])
  })

  it('surfaces the error and keeps the partial output once the retries run out', async () => {
    const h = makeHarness()
    h.llm.queue = Array.from({ length: MAX_INTERRUPT_RETRIES + 1 }, (_, i) => partial(`try ${i + 1}`))
    const run = h.runner.run()
    await vi.advanceTimersByTimeAsync(7000)
    await run

    expect(h.llm.calls).toHaveLength(MAX_INTERRUPT_RETRIES + 1)
    expect(discards(h.events).map(e => e.retry.attempt)).toEqual([1, 2, 3])
    expect(h.events.at(-1)).toEqual({ type: 'error', agentId: 'a1', message: 'upstream interrupted' })
    expect(h.items.map(i => i.kind === 'message' && i.message.reasoning)).toEqual(['try 4'])
  })

  it('starts counting again after a step that streamed to its end', async () => {
    const h = makeHarness({ tools: new Map([['write', stubTool('write')]]) })
    h.llm.queue = [
      partial('a'),
      [{ kind: 'tool-call', toolCallId: 't1', toolName: 'write', toolInput: {} }, { kind: 'finish' }],
      partial('b'),
      textParts('done')
    ]
    const run = h.runner.run()
    await vi.advanceTimersByTimeAsync(2000)
    await run
    expect(discards(h.events).map(e => e.retry.attempt)).toEqual([1, 1])
  })

  it('re-runs when the stream throws a dropped connection midway', async () => {
    const h = makeHarness()
    let calls = 0
    h.llm.stream = async function* () {
      if (++calls === 1) {
        yield { kind: 'text', text: 'half' }
        throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })
      }
      yield* textParts('whole')
    }
    const run = h.runner.run()
    await vi.advanceTimersByTimeAsync(1000)
    await run
    expect(h.items.map(i => i.kind === 'message' && i.message.text)).toEqual(['whole'])
    expect(doneEvent(h.events).reason).toBe('complete')
  })

  it('does not retry an error that would fail again', async () => {
    const h = makeHarness()
    h.llm.queue = [[{ kind: 'text', text: 'half' }, { kind: 'error', error: 'bad request', retryable: false }]]
    await h.runner.run()
    expect(h.llm.calls).toHaveLength(1)
    expect(h.events.at(-1)?.type).toBe('error')
  })

  it('stops at once when the user presses Stop during the wait', async () => {
    const h = makeHarness()
    h.llm.queue = [partial('half')]
    const controller = new AbortController()
    const run = h.runner.run(controller.signal)
    await vi.advanceTimersByTimeAsync(100)
    controller.abort()
    await run
    expect(h.llm.calls).toHaveLength(1)
    expect(doneEvent(h.events).reason).toBe('stopped')
  })
})

describe('SessionRunner stream repetition guard', () => {
  it('discards a repeating stream and re-runs the step with an ephemeral recovery note', async () => {
    const h = makeHarness()
    h.llm.queue = [repeatingStream('reasoning'), textParts('final answer')]
    h.runner.run()
    await new Promise(r => setTimeout(r, 40))

    expect(doneEvent(h.events).reason).toBe('complete')
    expect(h.llm.calls.length).toBe(2)
    expect(h.llm.calls[1].antiRepetition).toBeUndefined()
    expect(hasRecoveryNote(h.llm.calls[0])).toBe(false)
    expect(hasRecoveryNote(h.llm.calls[1])).toBe(true)
    expect(h.events.some(e => e.type === 'step-discarded' && e.recovery?.level === 1)).toBe(true)
    expect(userTexts(h.items)).toEqual([])
    expect(JSON.stringify(h.items)).not.toContain('counselorcounselor')
    expect(JSON.stringify(h.items)).not.toContain('started repeating itself')
  })

  it('recovers the reasoning loop seen in the field instead of stopping', async () => {
    const h = makeHarness()
    h.llm.queue = [loopingReasoning(), loopingReasoning(), textParts('done')]
    h.runner.run()
    await new Promise(r => setTimeout(r, 60))

    expect(doneEvent(h.events).reason).toBe('complete')
    expect(h.llm.calls.length).toBe(3)
    expect(hasRecoveryNote(h.llm.calls[1])).toBe(true)
    expect(hasRecoveryNote(h.llm.calls[2])).toBe(true)
    expect(h.llm.calls[1].antiRepetition).toBeUndefined()
    expect(h.llm.calls[2].antiRepetition).toBe(true)
    expect(JSON.stringify(h.llm.calls[2].messages)).not.toContain('Writing.')
    expect(userTexts(h.items)).toEqual([])
  })

  it('force-compacts on the third hit in a row', async () => {
    const h = makeHarness()
    const spy = vi.spyOn(h.runner as unknown as { forceCompact: () => Promise<void> }, 'forceCompact')
    h.llm.queue = [repeatingStream('reasoning'), repeatingStream('reasoning'), repeatingStream('reasoning'), textParts('done')]
    h.runner.run()
    await new Promise(r => setTimeout(r, 80))

    expect(doneEvent(h.events).reason).toBe('complete')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(h.llm.calls[3].antiRepetition).toBe(true)
    expect(h.events.flatMap(e => (e.type === 'step-discarded' ? [e.recovery?.level] : []))).toEqual([1, 2, 3])
  })

  it('does not stop on stumbles separated by clean steps', async () => {
    const h = makeHarness({ tools: new Map([['read', stubTool('read')]]), maxSteps: 30 })
    const clean = (n: number): LlmStreamPart[] => [
      { kind: 'tool-call', toolCallId: `c-${n}`, toolName: 'read', toolInput: { file_path: `f${n}.ts` } },
      { kind: 'finish' }
    ]
    h.llm.queue = [
      repeatingStream('reasoning'), clean(1), clean(2), clean(3),
      repeatingStream('reasoning'), clean(4), clean(5), clean(6),
      repeatingStream('reasoning'), clean(7), clean(8), clean(9),
      repeatingStream('reasoning'), textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 150))

    expect(doneEvent(h.events).reason).toBe('complete')
    expect(h.llm.calls.every(c => c.antiRepetition === undefined)).toBe(true)
    expect(h.events.flatMap(e => (e.type === 'step-discarded' ? [e.recovery?.level] : []))).toEqual([1, 1, 1, 1])
  })

  it('ends as stuck/stream past the last level when it cannot pause, keeping the clean prefix', async () => {
    const h = makeHarness()
    h.llm.queue = Array.from({ length: 4 }, () => repeatingStream('text', 'Here is the plan. '))
    h.runner.run()
    await new Promise(r => setTimeout(r, 80))

    const done = doneEvent(h.events)
    expect(done.reason).toBe('stuck')
    expect(done.stuckCategory).toBe('stream')
    expect(done.recoveryCount).toBe(4)
    expect(h.llm.calls.length).toBe(4)
    expect(h.ask).not.toHaveBeenCalled()
    const assistant = h.items.find(i => i.kind === 'message' && i.message.role === 'assistant')
    expect(assistant?.kind === 'message' && assistant.message.text.startsWith('Here is the plan. ')).toBe(true)
    expect(assistant?.kind === 'message' && assistant.message.text.length).toBeLessThan(60)
    const discarded = h.events.filter(e => e.type === 'step-discarded')
    expect(discarded).toHaveLength(4)
    expect(discarded[3]).not.toHaveProperty('recovery')
  })

  it('aborts the underlying provider stream when it cuts a loop', async () => {
    let sawAbort = false
    const h = makeHarness({
      llm: {
        async *stream(opts: LlmStreamOptions) {
          opts.signal?.addEventListener('abort', () => { sawAbort = true }, { once: true })
          for (;;) {
            if (opts.signal?.aborted) return
            yield { kind: 'reasoning', text: 'counselor' }
            await new Promise(r => setImmediate(r))
          }
        }
      } as LlmClient
    })
    h.runner.run()
    await new Promise(r => setTimeout(r, 200))
    expect(sawAbort).toBe(true)
  })

  it('leaves a long but non-repetitive reasoning stream untouched', async () => {
    const h = makeHarness()
    h.llm.queue = [variedReasoningStream(80)]
    h.runner.run()
    await new Promise(r => setTimeout(r, 40))
    expect(doneEvent(h.events).reason).toBe('complete')
    expect(h.llm.calls.length).toBe(1)
  })

  it('does not flag near-identical code in an answer', async () => {
    const code = ['alpha', 'beta', 'gamma', 'delta'].map(n =>
      `  it('renders the ${n} panel when the store flag is set to true', () => {\n` +
      `    const wrapper = mount(BaseSidePanel, { props: { panelId: '${n}', open: true } })\n` +
      `    expect(wrapper.find('[data-test="side-panel"]').exists()).toBe(true)\n  })\n`
    ).join('')
    const h = makeHarness()
    const chunks: string[] = []
    for (let i = 0; i < code.length; i += 7) chunks.push(code.slice(i, i + 7))
    h.llm.queue = [textParts(...chunks)]
    h.runner.run()
    await new Promise(r => setTimeout(r, 40))
    expect(doneEvent(h.events).reason).toBe('complete')
    expect(h.llm.calls.length).toBe(1)
  })

  it('emits step-start before every model request', async () => {
    const h = makeHarness({ tools: new Map([['read', stubTool('read')]]) })
    h.llm.queue = [
      [{ kind: 'tool-call', toolCallId: 'tc1', toolName: 'read', toolInput: { file_path: 'a' } }, { kind: 'finish' }],
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 40))
    const starts = h.events.filter(e => e.type === 'step-start')
    expect(starts.length).toBe(h.llm.calls.length)
    expect(starts.map(e => e.type === 'step-start' && e.step)).toEqual([1, 2])
  })
})

describe('SessionRunner response cuts', () => {
  it('cuts a tool-call flood at 32 calls and notes it on the last result', async () => {
    const h = makeHarness({ tools: new Map([['read', stubTool('read')]]), maxSteps: 5 })
    h.llm.queue = [
      [
        ...Array.from({ length: 40 }, (_, i): LlmStreamPart => ({ kind: 'tool-call', toolCallId: `tc${i}`, toolName: 'read', toolInput: { file_path: `f${i}.ts` } })),
        { kind: 'finish' }
      ],
      textParts('ok')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 60))
    const tools = toolItems(h.items)
    expect(tools).toHaveLength(32)
    expect(tools[31].output).toContain('[meow]')
    expect(tools[31].output).toContain('after 32 tool calls')
    expect(tools[0].output).not.toContain('[meow]')
    expect(h.events.filter(e => e.type === 'tool-start')).toHaveLength(32)
    expect(userTexts(h.items)).toEqual([])
    expect(doneEvent(h.events).reason).toBe('complete')
  })

  it('never ends a turn on consecutive tool-flood cuts', async () => {
    const h = makeHarness({ tools: new Map([['read', stubTool('read')]]), maxSteps: 10 })
    const floodStep = (step: number): LlmStreamPart[] => [
      ...Array.from({ length: 40 }, (_, i): LlmStreamPart => ({ kind: 'tool-call', toolCallId: `s${step}-${i}`, toolName: 'read', toolInput: { file_path: `s${step}f${i}.ts` } })),
      { kind: 'finish' }
    ]
    h.llm.queue = [floodStep(1), floodStep(2), floodStep(3), floodStep(4), textParts('done')]
    h.runner.run()
    await new Promise(r => setTimeout(r, 150))
    expect(doneEvent(h.events).reason).toBe('complete')
    expect(h.llm.calls.length).toBe(5)
  })

  it('cuts call → text → call and drops the hallucinated tail', async () => {
    const h = makeHarness({ tools: new Map([['read', stubTool('read')]]) })
    h.llm.queue = [
      [
        { kind: 'text', text: 'Checking. ' },
        { kind: 'tool-call', toolCallId: 'tc1', toolName: 'read', toolInput: { file_path: 'a.ts' } },
        { kind: 'text', text: 'The result shows the getter is missing, so now I will edit it. ' },
        { kind: 'tool-call', toolCallId: 'tc2', toolName: 'read', toolInput: { file_path: 'b.ts' } },
        { kind: 'finish' }
      ],
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 40))
    const tools = toolItems(h.items)
    expect(tools.map(t => t.id)).toEqual(['tc1'])
    expect(tools[0].output).toContain('kept writing after calling tools')
    expect(h.events.some(e => e.type === 'tool-start' && e.call.id === 'tc2')).toBe(false)
    const firstAssistant = h.items.find(i => i.kind === 'message' && i.message.role === 'assistant')
    expect(firstAssistant?.kind === 'message' && firstAssistant.message.text).toBe('Checking. ')
  })

  it('treats repetition after a tool call as a cut: the call runs and gets a result', async () => {
    const h = makeHarness({ tools: new Map([['read', stubTool('read')]]) })
    h.llm.queue = [
      [
        { kind: 'tool-call', toolCallId: 'tc1', toolName: 'read', toolInput: { file_path: 'a.ts' } },
        ...Array.from({ length: 200 }, (): LlmStreamPart => ({ kind: 'reasoning', text: 'counselor' })),
        { kind: 'finish' }
      ],
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 40))
    const tools = toolItems(h.items)
    expect(tools.map(t => t.id)).toEqual(['tc1'])
    expect(tools[0].output).toContain('started repeating itself')
    expect(h.events.some(e => e.type === 'step-discarded')).toBe(false)
    expect(doneEvent(h.events).reason).toBe('complete')
    // keepChars keeps the clean prefix plus at most one period and the
    // misaligned fraction of the next; the loop itself is gone.
    expect(JSON.stringify(h.items)).not.toContain('counselor'.repeat(3))
  })

  const interleavedStep = (n: number): LlmStreamPart[] => [
    { kind: 'tool-call', toolCallId: `cut-${n}a`, toolName: 'read', toolInput: { file_path: `cut${n}a.ts` } },
    { kind: 'text', text: 'Now I will read the next file. ' },
    { kind: 'tool-call', toolCallId: `cut-${n}b`, toolName: 'read', toolInput: { file_path: `cut${n}b.ts` } },
    { kind: 'finish' }
  ]
  const cleanStep = (n: number): LlmStreamPart[] => [
    { kind: 'tool-call', toolCallId: `clean-${n}`, toolName: 'read', toolInput: { file_path: `clean${n}.ts` } },
    { kind: 'finish' }
  ]

  it('does not end stuck for occasional cuts separated by clean steps', async () => {
    const h = makeHarness({ tools: new Map([['read', stubTool('read')]]), maxSteps: 10 })
    h.llm.queue = [
      interleavedStep(1), cleanStep(1),
      interleavedStep(2), cleanStep(2),
      interleavedStep(3), textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 80))
    expect(doneEvent(h.events).reason).toBe('complete')
    expect(h.llm.calls.length).toBe(6)
  })

  it('never ends a turn on consecutive cuts', async () => {
    const h = makeHarness({ tools: new Map([['read', stubTool('read')]]), maxSteps: 10 })
    h.llm.queue = [interleavedStep(1), interleavedStep(2), interleavedStep(3), interleavedStep(4), textParts('done')]
    h.runner.run()
    await new Promise(r => setTimeout(r, 80))
    expect(doneEvent(h.events).reason).toBe('complete')
    expect(h.llm.calls.length).toBe(5)
    expect(h.llm.calls.every(c => c.antiRepetition === undefined)).toBe(true)
  })

  it('does not count a cut step as clean for the recovery window', async () => {
    const h = makeHarness({ tools: new Map([['read', stubTool('read')]]), maxSteps: 20 })
    h.llm.queue = [
      repeatingStream('reasoning'),
      interleavedStep(1), interleavedStep(2), interleavedStep(3),
      repeatingStream('reasoning'),
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 100))
    expect(doneEvent(h.events).reason).toBe('complete')
    expect(h.events.flatMap(e => (e.type === 'step-discarded' ? [e.recovery?.level] : []))).toEqual([1, 2])
  })

  it('never executes an invalid tool call and reports why', async () => {
    const run = vi.fn(async () => ({ output: 'should not run' }))
    const h = makeHarness({ tools: new Map([['read', stubTool('read', run)]]) })
    h.llm.queue = [
      [{ kind: 'tool-call', toolCallId: 'bad', toolName: 'read', toolInput: {}, invalid: true, invalidReason: 'Invalid input: file_path is required' }, { kind: 'finish' }],
      textParts('ok')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 40))
    expect(run).not.toHaveBeenCalled()
    const [call] = toolItems(h.items)
    expect(call.permission).toBe('denied')
    expect(call.error).toContain('invalid tool call: Invalid input: file_path is required')
  })
})

describe('SessionRunner tool images', () => {
  const image = { path: 'a.jpg', mimeType: 'image/jpeg', width: 1, height: 1 }
  const runWith = async (overrides: Partial<LoopDeps>, form?: LlmClient['toolImageForm']) => {
    const h = makeHarness({ tools: new Map([['shot', stubTool('shot', async () => ({ output: 'taken', images: [image] }))]]), ...overrides })
    if (form) (h.llm as LlmClient).toolImageForm = form
    h.llm.queue = [
      [{ kind: 'tool-call', toolCallId: 'c1', toolName: 'shot', toolInput: {} }, { kind: 'finish' }],
      textParts('ok')
    ]
    await h.runner.run()
    return { h, sent: JSON.stringify(h.llm.calls[1].messages) }
  }
  const loadImage = (): string => 'QUJD'

  it('stores the reference and sends the image in the form the provider takes', async () => {
    const { h, sent } = await runWith({ acceptsImages: () => true, loadImage })
    expect(toolItems(h.items)[0].images).toEqual([image])
    expect(sent).toContain('data:image/jpeg;base64,QUJD')
    expect((await runWith({ acceptsImages: () => true, loadImage }, 'tool-result')).sent).toContain('"type":"image-data"')
  })

  it('sends a note instead when the model does not read images', async () => {
    for (const overrides of [{ loadImage }, { loadImage, acceptsImages: () => false }]) {
      const { sent } = await runWith(overrides)
      expect(sent).not.toContain('QUJD')
      expect(sent).toContain('does not accept images')
    }
  })
})

describe('SessionRunner tool loops', () => {
  const sameRead = (i: number): LlmStreamPart[] => [
    { kind: 'tool-call', toolCallId: `tc-${i}`, toolName: 'read', toolInput: { file_path: 'a.ts' } },
    { kind: 'finish' }
  ]

  it('notes a repeated identical call in its result instead of adding a user message', async () => {
    const h = makeHarness({ tools: new Map([['read', stubTool('read')]]), maxSteps: 10 })
    h.llm.queue = [sameRead(1), sameRead(2), sameRead(3), textParts('ok')]
    h.runner.run()
    await new Promise(r => setTimeout(r, 60))
    const tools = toolItems(h.items)
    expect(tools[1].output).not.toContain('[meow]')
    expect(tools[2].output).toContain('returned the same result 3 times')
    expect(userTexts(h.items)).toEqual([])
    expect(doneEvent(h.events).reason).toBe('complete')
  })

  it('does not take a new image under the same text for a repeat', async () => {
    let n = 0
    const shot = (changing: boolean) => stubTool('read', async () => ({
      output: 'screenshot',
      images: [{ path: changing ? `${n++}.jpg` : 'same.jpg', mimeType: 'image/jpeg', width: 1, height: 1 }]
    }))
    for (const [changing, noted] of [[true, false], [false, true]] as const) {
      const h = makeHarness({ tools: new Map([['read', shot(changing)]]), maxSteps: 10 })
      h.llm.queue = [sameRead(1), sameRead(2), sameRead(3), textParts('ok')]
      await h.runner.run()
      expect(toolItems(h.items)[2].output?.includes('returned the same result 3 times')).toBe(noted)
    }
  })

  it('climbs the ladder on a persisting tool loop and ends stuck/tool when it cannot pause', async () => {
    const h = makeHarness({ tools: new Map([['read', stubTool('read')]]), maxSteps: 30 })
    const spy = vi.spyOn(h.runner as unknown as { forceCompact: () => Promise<void> }, 'forceCompact')
    h.llm.queue = Array.from({ length: 20 }, (_, i) => sameRead(i))
    h.runner.run()
    await new Promise(r => setTimeout(r, 150))
    const done = doneEvent(h.events)
    expect(done.reason).toBe('stuck')
    expect(done.stuckCategory).toBe('tool')
    expect(done.stuckTool).toBe('read')
    expect(done.recoveryCount).toBe(4)
    // Trips on steps 3, 6, 9, 12: level 2 → anti-repetition on step 7, level 3 → compact before step 10.
    expect(h.llm.calls.length).toBe(12)
    expect(h.llm.calls[3].antiRepetition).toBeUndefined()
    expect(h.llm.calls[6].antiRepetition).toBe(true)
    expect(h.llm.calls[9].antiRepetition).toBe(true)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('advances the ladder once for several trips in one response', async () => {
    const h = makeHarness({ tools: new Map([['read', stubTool('read')]]), maxSteps: 10 })
    h.llm.queue = [
      [
        ...Array.from({ length: 9 }, (_, i): LlmStreamPart => ({ kind: 'tool-call', toolCallId: `tc-${i}`, toolName: 'read', toolInput: { file_path: 'a.ts' } })),
        { kind: 'finish' }
      ],
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 60))
    expect(doneEvent(h.events).reason).toBe('complete')
    expect(h.llm.calls.length).toBe(2)
    expect(h.llm.calls[1].antiRepetition).toBeUndefined()
  })

  it('applies anti-repetition to the step after a second repetition following calls', async () => {
    const h = makeHarness({ tools: new Map([['read', stubTool('read')]]), maxSteps: 10 })
    const repAfterCall = (n: number): LlmStreamPart[] => [
      { kind: 'tool-call', toolCallId: `r-${n}`, toolName: 'read', toolInput: { file_path: `r${n}.ts` } },
      ...Array.from({ length: 200 }, (): LlmStreamPart => ({ kind: 'reasoning', text: 'counselor' })),
      { kind: 'finish' }
    ]
    h.llm.queue = [repAfterCall(1), repAfterCall(2), textParts('done')]
    h.runner.run()
    await new Promise(r => setTimeout(r, 80))
    expect(doneEvent(h.events).reason).toBe('complete')
    expect(h.llm.calls[1].antiRepetition).toBeUndefined()
    expect(h.llm.calls[2].antiRepetition).toBe(true)
    expect(toolItems(h.items).map(t => t.id)).toEqual(['r-1', 'r-2'])
  })

  it('does not flag varied tool calls as a loop', async () => {
    const h = makeHarness({ tools: new Map([['read', stubTool('read')]]), maxSteps: 10 })
    h.llm.queue = [
      ...Array.from({ length: 4 }, (_, i): LlmStreamPart[] => [
        { kind: 'tool-call', toolCallId: `tc-${i}`, toolName: 'read', toolInput: { file_path: `file${i}.ts` } },
        { kind: 'finish' }
      ]),
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 60))
    expect(doneEvent(h.events).reason).toBe('complete')
  })
})

describe('SessionRunner tool scheduling', () => {
  it('runs concurrency-safe calls in parallel and everything else alone, in model order', async () => {
    const log: string[] = []
    let active = 0
    let peak = 0
    const tracked = (name: string, safe: boolean): ToolDefinition => ({
      ...stubTool(name, async (input) => {
        const tag = `${name}:${(input as { file_path?: string }).file_path ?? ''}`
        active++
        peak = Math.max(peak, active)
        log.push(`start ${tag}`)
        await new Promise(r => setTimeout(r, 10))
        log.push(`end ${tag}`)
        active--
        return { output: tag }
      }),
      ...(safe ? { concurrencySafe: true } : {})
    })
    const h = makeHarness({ tools: new Map([['read', tracked('read', true)], ['edit', tracked('edit', false)]]) })
    h.llm.queue = [
      [
        { kind: 'tool-call', toolCallId: 'r1', toolName: 'read', toolInput: { file_path: 'a' } },
        { kind: 'tool-call', toolCallId: 'r2', toolName: 'read', toolInput: { file_path: 'b' } },
        { kind: 'tool-call', toolCallId: 'e1', toolName: 'edit', toolInput: { file_path: 'c' } },
        { kind: 'tool-call', toolCallId: 'r3', toolName: 'read', toolInput: { file_path: 'd' } },
        { kind: 'finish' }
      ],
      textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 120))
    expect(peak).toBe(2)
    const at = (s: string) => log.indexOf(s)
    expect(at('start edit:c')).toBeGreaterThan(at('end read:a'))
    expect(at('start edit:c')).toBeGreaterThan(at('end read:b'))
    expect(at('start read:d')).toBeGreaterThan(at('end edit:c'))
    expect(toolItems(h.items).map(t => t.id)).toEqual(['r1', 'r2', 'e1', 'r3'])
  })
})

describe('SessionRunner stop and steering around recovery', () => {
  it('does not run queued calls after Stop and still gives each call a result', async () => {
    const controller = new AbortController()
    const editRun = vi.fn(async () => ({ output: 'edited' }))
    const h = makeHarness({
      tools: new Map([
        ['bash', stubTool('bash', async () => { controller.abort(); return { output: 'ran' } })],
        ['edit', stubTool('edit', editRun)]
      ])
    })
    h.llm.queue = [[
      { kind: 'tool-call', toolCallId: 'b1', toolName: 'bash', toolInput: { command: 'x' } },
      { kind: 'tool-call', toolCallId: 'e1', toolName: 'edit', toolInput: { file_path: 'a' } },
      { kind: 'finish' }
    ]]
    h.runner.run(controller.signal)
    await new Promise(r => setTimeout(r, 40))
    expect(editRun).not.toHaveBeenCalled()
    const tools = toolItems(h.items)
    expect(tools.find(t => t.id === 'e1')?.error).toBe('aborted by user')
    const started = h.events.flatMap(e => (e.type === 'tool-start' ? [e.call.id] : []))
    expect(started).toEqual(['b1', 'e1'])
    expect(tools.map(t => t.id)).toEqual(started)
    expect(doneEvent(h.events).reason).toBe('stopped')
  })

  it('drops a pending repetition retry when a steer is promoted', async () => {
    let takes = 0
    const h = makeHarness({
      takeSteers: () => (++takes === 2 ? [{ id: 's1', text: 'new direction' }] : [])
    })
    h.llm.queue = [repeatingStream('reasoning'), textParts('ok')]
    h.runner.run()
    await new Promise(r => setTimeout(r, 40))
    expect(h.llm.calls).toHaveLength(2)
    expect(h.llm.calls[1].antiRepetition).toBeUndefined()
    expect(hasRecoveryNote(h.llm.calls[1])).toBe(false)
    expect(h.events.filter(e => e.type === 'step-start').map(e => e.type === 'step-start' && e.step)).toEqual([1, 1])
  })

  it('resets the recovery ladder when a steer is promoted', async () => {
    let takes = 0
    const h = makeHarness({
      takeSteers: () => (++takes === 4 ? [{ id: 's1', text: 'new direction' }] : [])
    })
    h.llm.queue = [
      repeatingStream('reasoning'), repeatingStream('reasoning'), repeatingStream('reasoning'),
      repeatingStream('reasoning'), textParts('done')
    ]
    h.runner.run()
    await new Promise(r => setTimeout(r, 150))
    const discarded = h.events.filter(e => e.type === 'step-discarded')
    expect(discarded.map(e => e.type === 'step-discarded' && e.recovery?.level)).toEqual([1, 2, 3, 1])
    expect(doneEvent(h.events).reason).toBe('complete')
  })
})

describe('SessionRunner recovery pause', () => {
  const fourLoops = () => Array.from({ length: 4 }, () => repeatingStream('reasoning'))

  it('asks the user after the automatic levels and continues on Continue', async () => {
    const ask = vi.fn(async () => ({ allow: true, text: 'Continue' }))
    const h = makeHarness({ ask, pauseOnStuck: true })
    h.llm.queue = [...fourLoops(), textParts('done')]
    h.runner.run()
    await new Promise(r => setTimeout(r, 100))

    expect(ask).toHaveBeenCalledTimes(1)
    const prompt = h.events.find(e => e.type === 'prompt-request')
    expect(prompt?.type === 'prompt-request' && prompt.kind).toBe('question')
    expect(prompt?.type === 'prompt-request' && prompt.options?.map(o => o.label)).toEqual(['Continue', 'Stop'])
    expect(doneEvent(h.events).reason).toBe('complete')
    expect(h.llm.calls.length).toBe(5)
    expect(hasRecoveryNote(h.llm.calls[4])).toBe(true)
    expect(h.llm.calls[4].antiRepetition).toBeUndefined()
  })

  it('turns a custom answer into a real user message', async () => {
    const ask = vi.fn(async () => ({ allow: true, text: 'only write file A' }))
    const h = makeHarness({ ask, pauseOnStuck: true })
    h.llm.queue = [...fourLoops(), textParts('done')]
    h.runner.run()
    await new Promise(r => setTimeout(r, 100))

    expect(userTexts(h.items)).toEqual(['only write file A'])
    expect(h.events.some(e => e.type === 'user-message')).toBe(true)
    expect(doneEvent(h.events).reason).toBe('complete')
    expect(hasRecoveryNote(h.llm.calls[4])).toBe(false)
  })

  it('ends stuck when the user chooses Stop or dismisses the prompt', async () => {
    for (const resp of [{ allow: true, text: 'Stop' }, null]) {
      const h = makeHarness({ ask: vi.fn(async () => resp), pauseOnStuck: true })
      h.llm.queue = fourLoops()
      h.runner.run()
      await new Promise(r => setTimeout(r, 100))
      const done = doneEvent(h.events)
      expect(done.reason).toBe('stuck')
      expect(done.stuckCategory).toBe('stream')
      expect(h.llm.calls.length).toBe(4)
    }
  })

  it('ends stopped when the run is aborted while waiting', async () => {
    const controller = new AbortController()
    const ask = vi.fn(async () => { controller.abort(); return null })
    const h = makeHarness({ ask, pauseOnStuck: true })
    h.llm.queue = fourLoops()
    h.runner.run(controller.signal)
    await new Promise(r => setTimeout(r, 100))
    expect(doneEvent(h.events).reason).toBe('stopped')
    expect(h.events.filter(e => e.type === 'done')).toHaveLength(1)
  })

  it('pauses a persisting tool loop too, and Continue restarts the ladder', async () => {
    const ask = vi.fn(async () => ({ allow: true, text: 'Continue' }))
    const h = makeHarness({ ask, pauseOnStuck: true, tools: new Map([['read', stubTool('read')]]), maxSteps: 40 })
    const sameRead = (i: number): LlmStreamPart[] => [
      { kind: 'tool-call', toolCallId: `tc-${i}`, toolName: 'read', toolInput: { file_path: 'a.ts' } },
      { kind: 'finish' }
    ]
    h.llm.queue = [...Array.from({ length: 12 }, (_, i) => sameRead(i)), textParts('done')]
    h.runner.run()
    await new Promise(r => setTimeout(r, 200))
    expect(ask).toHaveBeenCalledTimes(1)
    expect(doneEvent(h.events).reason).toBe('complete')
    expect(h.llm.calls[12].antiRepetition).toBeUndefined()
  })
})

describe('SessionRunner progress-based and manual compaction', () => {
  class RoutingLlm implements LlmClient {
    prompts: string[] = []
    stepCalls = 0
    constructor(
      private summary: (n: number) => string,
      private step: (n: number) => LlmStreamPart[]
    ) {}
    async *stream(opts: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
      if (opts.system === COMPACTION_SYSTEM) {
        this.prompts.push(JSON.stringify(opts.messages))
        yield { kind: 'text', text: this.summary(this.prompts.length) }
        yield { kind: 'finish' }
        return
      }
      this.stepCalls++
      for (const p of this.step(this.stepCalls)) yield p
    }
  }

  function longTurn(steps: number, outputChars: number): TranscriptItem[] {
    const out: TranscriptItem[] = [{ kind: 'message', message: { id: 'u1', role: 'user', text: 'build the feature', createdAt: 1 } }]
    for (let i = 0; i < steps; i++) {
      out.push({ kind: 'message', message: { id: `a${i}`, role: 'assistant', text: `step ${i}`, createdAt: 1 } })
      out.push({ kind: 'tool', tool: { id: `t${i}`, tool: 'read', input: { n: i }, permission: 'allowed', output: 'x'.repeat(outputChars) } })
    }
    return out
  }

  const texts = (items: TranscriptItem[]) => items.flatMap(i => (i.kind === 'message' ? [i.message.text] : []))

  // One shared transcript for reads, appends and replacements, like the real store.
  // Each read returns ~1150 tokens; the counter keeps results distinct so the
  // tool-loop detector (same call + result 3×) never trips.
  function harness(llm: RoutingLlm, seed: TranscriptItem[], overrides: Partial<LoopDeps> = {}) {
    let items = seed
    let reads = 0
    const h = makeHarness({
      llm,
      maxContextTokens: 2000,
      compaction: { auto: true, buffer: 200, keepTokens: 300, tailTurns: 2, toolOutputMaxChars: 100000 },
      maxSteps: 0,
      tools: new Map([['read', stubTool('read', async () => ({ output: `${++reads} ${'y'.repeat(4000)}` }))]]),
      getItems: () => items,
      replaceItems: (next) => { items = next },
      appendMessage: (m: ChatMessage) => { items.push({ kind: 'message', message: m }) },
      appendTool: (t: ToolCallData) => { items.push({ kind: 'tool', tool: t }) },
      ...overrides
    })
    return { ...h, current: () => items }
  }

  const readCall = (n: number): LlmStreamPart[] => [
    { kind: 'tool-call', toolCallId: `c${n}`, toolName: 'read', toolInput: { file_path: `f${n}.ts` } },
    { kind: 'finish' }
  ]

  it('summarizes inside a single long turn and keeps the request verbatim', async () => {
    const llm = new RoutingLlm(() => 'summary of early steps', () => textParts('done'))
    const h = harness(llm, longTurn(8, 1200))
    await h.runner.run()
    const items = h.current()
    expect(texts(items).slice(0, 3)).toEqual([COMPACTION_MARKER, 'summary of early steps', 'build the feature'])
    expect(items[3].kind === 'message' && items[3].message.role).toBe('assistant')
    expect(llm.prompts).toHaveLength(1)
    expect(doneEvent(h.events).reason).toBe('complete')
  })

  describe('summary from the prompt cache', () => {
    const SUMMARY = '## Objective\n- built from the cache'

    // Two read steps push the provider's count over the threshold; the third request compacts first.
    function cachedRun(opts: { cacheRead?: number; reply?: LlmStreamPart[]; limit?: number }) {
      const requests: LlmStreamOptions[] = []
      let steps = 0
      const llm: LlmClient = {
        async *stream(o: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
          requests.push({ ...o, messages: [...o.messages] })
          if (o.system === COMPACTION_SYSTEM) {
            yield* textParts('text summary')
          } else if (String(o.messages[o.messages.length - 1].content).startsWith('Stop working on the task')) {
            yield* opts.reply ?? textParts(SUMMARY)
          } else if (++steps <= 2) {
            yield { kind: 'tool-call', toolCallId: `c${steps}`, toolName: 'read', toolInput: { file_path: `f${steps}.ts` } }
            const input = steps === 2 ? 81_000 : 1000
            yield { kind: 'finish', tokens: { input, output: 10, total: input + 10, cacheRead: opts.cacheRead ?? input } }
          } else {
            yield* textParts('done')
          }
        }
      }
      const h = harness(llm as unknown as RoutingLlm, longTurn(8, 1200), {
        maxContextTokens: opts.limit ?? 100_000,
        compaction: { auto: true, buffer: 20_000, keepTokens: 300, tailTurns: 2, toolOutputMaxChars: 100000 },
        variantOptions: { openai: { effort: 'high' } }
      })
      return { h, requests }
    }

    const compactionOf = (requests: LlmStreamOptions[]) => requests.slice(2, -1)

    it('repeats the last request and only appends the instructions', async () => {
      const { h, requests } = cachedRun({})
      await h.runner.run()
      const [summary, ...rest] = compactionOf(requests)
      expect(rest).toEqual([])
      const step = requests[1]
      expect(summary.system).toBe(step.system)
      expect(summary.tools).toEqual(step.tools)
      expect(summary.variantOptions).toEqual(step.variantOptions)
      expect(summary.messages.slice(0, step.messages.length)).toEqual(step.messages)
      expect(texts(h.current()).slice(0, 2)).toEqual([COMPACTION_MARKER, SUMMARY])
      expect(doneEvent(h.events).reason).toBe('complete')
    })

    it('uses the text prompt when the provider did not read the prompt from cache', async () => {
      const { h, requests } = cachedRun({ cacheRead: 0 })
      await h.runner.run()
      expect(compactionOf(requests).map(r => r.system)).toEqual([COMPACTION_SYSTEM])
      expect(texts(h.current())[1]).toBe('text summary')
    })

    it('repeats the request when the provider read exactly half the prompt from cache', async () => {
      const { h, requests } = cachedRun({ cacheRead: 81_000 })
      await h.runner.run()
      expect(compactionOf(requests).map(r => r.system)).toEqual(['You are a test agent.'])
      expect(texts(h.current())[1]).toBe(SUMMARY)
    })

    it('uses the text prompt just below half the prompt cached', async () => {
      const { h, requests } = cachedRun({ cacheRead: 80_999 })
      await h.runner.run()
      expect(compactionOf(requests).map(r => r.system)).toEqual([COMPACTION_SYSTEM])
      expect(texts(h.current())[1]).toBe('text summary')
    })

    it('uses the text prompt when the window has no room for the summary', async () => {
      const { h, requests } = cachedRun({ limit: 86_000 })
      await h.runner.run()
      expect(compactionOf(requests).map(r => r.system)).toEqual([COMPACTION_SYSTEM])
    })

    it.each([
      ['calls a tool', [{ kind: 'tool-call', toolCallId: 'x', toolName: 'read', toolInput: {} }, { kind: 'finish' }]],
      ['skips the template', [{ kind: 'text', text: 'Sure, continuing.' }, { kind: 'finish' }]],
      ['fails', [{ kind: 'error', error: 'boom' }]]
    ] as Array<[string, LlmStreamPart[]]>)('falls back to the text prompt when the reply %s', async (_name, reply) => {
      const { h, requests } = cachedRun({ reply })
      await h.runner.run()
      expect(compactionOf(requests)).toHaveLength(2)
      expect(texts(h.current())[1]).toBe('text summary')
      expect(h.events.some(e => e.type === 'compaction-failed')).toBe(false)
    })
  })

  describe('session affinity', () => {
    it('sends the same affinity with every step and both summary requests', async () => {
      const affinities: Array<string | undefined> = []
      const summaries: string[] = []
      let steps = 0
      let resolutions = 0
      const llm: LlmClient = {
        async *stream(o: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
          affinities.push(o.affinity)
          if (o.system === COMPACTION_SYSTEM) {
            summaries.push('text')
            yield* textParts('text summary')
          } else if (String(o.messages[o.messages.length - 1].content).startsWith('Stop working on the task')) {
            summaries.push('cached')
            yield { kind: 'tool-call', toolCallId: 'x', toolName: 'read', toolInput: {} }
            yield { kind: 'finish' }
          } else if (++steps <= 2) {
            yield { kind: 'tool-call', toolCallId: `c${steps}`, toolName: 'read', toolInput: { file_path: `f${steps}.ts` } }
            const input = steps === 2 ? 81_000 : 1000
            yield { kind: 'finish', tokens: { input, output: 10, total: input + 10, cacheRead: input } }
          } else {
            yield* textParts('done')
          }
        }
      }
      const h = harness(llm as unknown as RoutingLlm, longTurn(8, 1200), {
        maxContextTokens: 100_000,
        compaction: { auto: true, buffer: 20_000, keepTokens: 300, tailTurns: 2, toolOutputMaxChars: 100000 },
        affinity: () => {
          resolutions++
          return resolutions === 1 ? 'ses_route' : 'ses_changed'
        }
      })
      await h.runner.run()
      expect(summaries).toEqual(['cached', 'text'])
      expect(affinities).toHaveLength(5)
      expect(affinities.every(a => a === 'ses_route')).toBe(true)
      expect(resolutions).toBe(1)
    })

    it('sends the affinity with a manual compaction outside a run', async () => {
      const affinities: Array<string | undefined> = []
      const llm: LlmClient = {
        async *stream(o: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
          affinities.push(o.affinity)
          yield* textParts('## Objective\n- manual summary')
          yield { kind: 'finish' }
        }
      }
      const h = harness(llm as unknown as RoutingLlm, longTurn(5, 1200), { affinity: () => 'ses_manual' })
      const outcome = await h.runner.compactNow()
      expect(outcome.kind).toBe('summarized')
      expect(affinities).toEqual(['ses_manual'])
    })

    it('sends the affinity with an idle compaction outside a run', async () => {
      const affinities: Array<string | undefined> = []
      const llm: LlmClient = {
        async *stream(o: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
          affinities.push(o.affinity)
          yield* textParts('idle summary')
          yield { kind: 'finish' }
        }
      }
      const h = harness(llm as unknown as RoutingLlm, longTurn(8, 1200), { affinity: () => 'ses_idle' })
      await h.runner.compactIdle()
      expect(affinities).toEqual(['ses_idle'])
    })
  })

  it('splits a long last turn that follows a small earlier turn and keeps compacting', async () => {
    const llm = new RoutingLlm(n => `summary ${n}`, n => (n <= 3 ? readCall(n) : textParts('done')))
    const seed: TranscriptItem[] = [
      { kind: 'message', message: { id: 'u0', role: 'user', text: 'hi', createdAt: 1 } },
      { kind: 'message', message: { id: 'h0', role: 'assistant', text: 'hello', createdAt: 1 } },
      ...longTurn(7, 800),
      { kind: 'message', message: { id: 'a7', role: 'assistant', text: 'step 7', createdAt: 1 } },
      { kind: 'tool', tool: { id: 't7', tool: 'read', input: { n: 7 }, permission: 'allowed', output: 'x'.repeat(2000) } }
    ]
    const h = harness(llm, seed)
    await h.runner.run()
    expect(llm.prompts[0]).toContain('hello')
    expect(llm.prompts[0]).toContain('step 0')
    expect(llm.prompts.length).toBeGreaterThanOrEqual(2)
    const items = h.current()
    expect(texts(items).slice(0, 3)).toEqual([COMPACTION_MARKER, `summary ${llm.prompts.length}`, 'build the feature'])
    expect(texts(items)).not.toContain('step 0')
    expect(items.some(i => i.kind === 'tool' && i.tool.output === CLEARED_OUTPUT)).toBe(false)
    expect(doneEvent(h.events).reason).toBe('complete')
  })
  it('keeps compacting in one run while each compaction makes progress', async () => {
    const llm = new RoutingLlm(n => `summary ${n}`, n => (n < 8 ? readCall(n) : textParts('done')))
    const h = harness(llm, [{ kind: 'message', message: { id: 'u1', role: 'user', text: 'go', createdAt: 1 } }])
    await h.runner.run()
    expect(llm.prompts.length).toBeGreaterThan(2)
    expect(doneEvent(h.events).reason).toBe('complete')
  })

  it('stops calling the summarizer once a compaction barely shrinks the context', async () => {
    const llm = new RoutingLlm(() => 'z'.repeat(7000), n => (n === 1 ? readCall(1) : textParts('done')))
    const h = harness(llm, longTurn(3, 2800), {
      tools: new Map([['read', stubTool('read', async () => ({ output: 'w'.repeat(4000) }))]])
    })
    await h.runner.run()
    expect(llm.prompts).toHaveLength(1)
    // The read result pushed the next step boundary over the threshold; the stalled run truncates it.
    expect(h.events.some(e => e.type === 'tool-result')).toBe(true)
    expect(h.current().some(i => i.kind === 'tool' && i.tool.output?.includes('wwww'))).toBe(false)
    expect(h.events.filter(e => e.type === 'compacted')).toHaveLength(1)
    expect(doneEvent(h.events).reason).toBe('complete')
  })

  it('summarizes again in an idle compaction after a run that ended stalled', async () => {
    const llm = new RoutingLlm(n => (n === 1 ? 'z'.repeat(7000) : 'idle summary'), n => (n === 1 ? readCall(1) : textParts('done')))
    const h = harness(llm, longTurn(3, 2800), {
      tools: new Map([['read', stubTool('read', async () => ({ output: 'ok' }))]])
    })
    await h.runner.run()
    expect(llm.prompts).toHaveLength(1)
    h.current().push(
      { kind: 'message', message: { id: 'u2', role: 'user', text: 'next task', createdAt: 1 } },
      { kind: 'message', message: { id: 'a9', role: 'assistant', text: 'working', createdAt: 1 } },
      { kind: 'tool', tool: { id: 't9', tool: 'read', input: { n: 9 }, permission: 'allowed', output: 'w'.repeat(4000) } }
    )
    await h.runner.compactIdle()
    expect(llm.prompts).toHaveLength(2)
    expect(texts(h.current()).slice(0, 2)).toEqual([COMPACTION_MARKER, 'idle summary'])
  })
  it('honors a mid-run /compact at the next step, below the threshold, with focus', async () => {
    const ref: { runner?: SessionRunner } = {}
    const llm = new RoutingLlm(() => 'manual summary', n => (n === 1 ? readCall(1) : textParts('done')))
    const h = harness(llm, longTurn(3, 200), {
      tools: new Map([['read', stubTool('read', async () => { ref.runner?.requestCompact('keep auth'); return { output: 'ok' } })]])
    })
    ref.runner = h.runner
    await h.runner.run()
    expect(llm.prompts).toHaveLength(1)
    expect(llm.prompts[0]).toContain('<focus>\\nkeep auth\\n</focus>')
    expect(texts(h.current())[0]).toBe(COMPACTION_MARKER)
  })

  it('drops a mid-run /compact request that the run never reached', async () => {
    // step-start is emitted after the step's compaction check (loop.ts), so a
    // request made there on the final step has no boundary left in this run.
    const ref: { runner?: SessionRunner } = {}
    const llm = new RoutingLlm(() => 's', () => textParts('done'))
    const h = harness(llm, longTurn(3, 200), {
      onEvent: (e) => { if (e.type === 'step-start') ref.runner?.requestCompact() }
    })
    ref.runner = h.runner
    await h.runner.run()
    ref.runner = undefined
    await h.runner.run()
    expect(llm.prompts).toHaveLength(0)
  })

  it('compacts on demand while idle even with auto-compaction off', async () => {
    const llm = new RoutingLlm(() => 'idle summary', () => textParts('done'))
    const h = harness(llm, longTurn(3, 200), {
      compaction: { auto: false, buffer: 200, keepTokens: 300, tailTurns: 2, toolOutputMaxChars: 100000 }
    })
    const outcome = await h.runner.compactNow('keep tests')
    expect(outcome.kind).toBe('summarized')
    expect(texts(h.current()).slice(0, 3)).toEqual([COMPACTION_MARKER, 'idle summary', 'build the feature'])
    expect(llm.prompts[0]).toContain('keep tests')
    expect(h.events.map(e => e.type)).toEqual(expect.arrayContaining(['compaction-start', 'compacted']))
  })

  it('reports the usage of the summary call as spent outside the context, even when the summary fails', async () => {
    const tokens = { input: 900, output: 50, total: 950 }
    for (const [reply, outcomeKind] of [['summary', 'summarized'], ['', 'failed']] as const) {
      const reported: unknown[] = []
      const llm: LlmClient = {
        async *stream(): AsyncGenerator<LlmStreamPart> {
          yield { kind: 'text', text: reply }
          yield { kind: 'finish', tokens }
        }
      }
      const h = harness(new RoutingLlm(() => '', () => []), longTurn(3, 200), { llm, onUsage: (t, outside) => reported.push([t, outside]) })
      expect((await h.runner.compactNow()).kind).toBe(outcomeKind)
      expect(reported).toEqual([[tokens, true]])
    }
  })

  it('reports that there is nothing to compact without calling the model', async () => {
    const llm = new RoutingLlm(() => 's', () => textParts('done'))
    const h = harness(llm, [{ kind: 'message', message: { id: 'u1', role: 'user', text: 'hi', createdAt: 1 } }])
    const outcome = await h.runner.compactNow()
    expect(outcome.kind).toBe('nothing')
    expect(llm.prompts).toHaveLength(0)
    expect(h.events).toContainEqual({ type: 'notice', agentId: 'a1', text: NOTHING_TO_COMPACT })
  })

  it('tells the user when a manual compaction saved little context', async () => {
    const llm = new RoutingLlm(() => 'z'.repeat(7000), () => textParts('done'))
    const h = harness(llm, longTurn(3, 2800))
    const outcome = await h.runner.compactNow()
    expect(outcome.kind).toBe('summarized')
    expect(h.events).toContainEqual({ type: 'notice', agentId: 'a1', text: LOW_GAIN_COMPACT })
  })

  it('emits compaction-failed when an idle compaction is aborted', async () => {
    const controller = new AbortController()
    const llm: LlmClient = {
      async *stream(): AsyncGenerator<LlmStreamPart> {
        controller.abort()
        yield { kind: 'finish' }
      }
    }
    const h = harness(new RoutingLlm(() => '', () => []), longTurn(3, 200), { llm })
    const outcome = await h.runner.compactNow(undefined, controller.signal)
    expect(outcome.kind).toBe('aborted')
    expect(h.events.map(e => e.type)).toContain('compaction-failed')
    expect(texts(h.current())[0]).toBe('build the feature')
  })

  it('does not compact again on the next run because of stale provider usage', async () => {
    const usage = { input: 5000, output: 10, total: 5010 }
    const llm = new RoutingLlm(() => 'summary', () => [{ kind: 'text', text: 'ok' }, { kind: 'finish', tokens: usage }])
    const h = harness(llm, longTurn(3, 200))
    await h.runner.run()
    await h.runner.compactNow()
    await h.runner.run()
    expect(llm.prompts).toHaveLength(1)
  })
})

describe('SessionRunner turn context', () => {
  const base = {
    environment: 'Environment: platform=win32, shell=cmd.exe, cwd=C:\proj, date=2026-12-21',
    git: 'Git: on main, 0 dirty file(s).'
  }

  function contextHarness(overrides: Partial<LoopDeps> = {}) {
    let items: TranscriptItem[] = []
    const contextCalls: Array<{ messageId: string; context: ChatTurnContext }> = []
    const h = makeHarness({
      getItems: () => items,
      appendMessage: (m: ChatMessage) => { items.push({ kind: 'message', message: m }) },
      appendTool: (t: ToolCallData) => { items.push({ kind: 'tool', tool: t }) },
      replaceItems: (next) => { items = next },
      setMessageContext: (messageId, context) => {
        contextCalls.push({ messageId, context })
        items = items.map(it => it.kind === 'message' && it.message.id === messageId
          ? { ...it, message: { ...it.message, context } }
          : it)
      },
      ...overrides
    })
    return { ...h, current: () => items, contextCalls }
  }

  const user = (id: string, text: string, context?: ChatTurnContext): TranscriptItem => ({
    kind: 'message',
    message: { id, role: 'user', text, createdAt: 1, ...(context ? { context } : {}) }
  })
  const assistant = (id: string, text: string): TranscriptItem => ({
    kind: 'message',
    message: { id, role: 'assistant', text, createdAt: 1 }
  })
  const findMessage = (items: TranscriptItem[], id: string): ChatMessage | undefined => {
    const item = items.find(i => i.kind === 'message' && i.message.id === id)
    return item?.kind === 'message' ? item.message : undefined
  }

  it('attaches the full baseline to the first user message', async () => {
    const h = contextHarness({ turnContext: async () => base })
    h.current().push(user('u1', 'hi'))
    h.llm.queue = [textParts('done')]
    await h.runner.run()
    const msg = findMessage(h.current(), 'u1')
    expect(msg?.context).toEqual({ note: renderContext(base), state: base })
    expect(msg?.text).toBe('hi')
    expect(h.contextCalls.map(c => c.messageId)).toEqual(['u1'])
    const first = h.llm.calls[0].messages[0]
    expect(first.role).toBe('user')
    expect(first.content).toBe(`${renderContext(base)}\n\nhi`)
  })

  it('attaches only the changed section on the second turn', async () => {
    const firstState = { ...base, memory: 'Memory index (m):\n- [A](a.md) — a hook' }
    const nextState = { ...firstState, git: 'Git: on main, 2 dirty file(s).' }
    const h = contextHarness({ turnContext: async () => nextState })
    h.current().push(
      user('u1', 'first', { note: renderContext(firstState), state: firstState }),
      assistant('a1', 'ok'),
      user('u2', 'second')
    )
    h.llm.queue = [textParts('done')]
    await h.runner.run()
    const msg = findMessage(h.current(), 'u2')
    expect(msg?.context).toEqual({ note: renderContextUpdate(firstState, nextState), state: nextState })
    expect(msg?.context?.note).toContain('Context update (replaces the earlier values):')
    expect(msg?.context?.note).toContain('Git: on main, 2 dirty file(s).')
    expect(msg?.context?.note).not.toContain('Environment:')
    expect(msg?.context?.note).not.toContain('Memory index')
    expect(findMessage(h.current(), 'u1')?.context?.note).toBe(renderContext(firstState))
    expect(h.llm.calls[0].messages[0].content).toBe(`${renderContext(firstState)}\n\nfirst`)
  })

  it('stores no context when nothing changed', async () => {
    const h = contextHarness({ turnContext: async () => ({ ...base }) })
    h.current().push(
      user('u1', 'first', { note: renderContext(base), state: base }),
      assistant('a1', 'ok'),
      user('u2', 'second')
    )
    h.llm.queue = [textParts('done')]
    await h.runner.run()
    expect(findMessage(h.current(), 'u2')?.context).toBeUndefined()
    expect(h.contextCalls).toHaveLength(0)
  })

  it('does not attach again on a retry', async () => {
    const h = contextHarness({ turnContext: async () => ({ ...base, git: 'Git: on main, 5 dirty file(s).' }) })
    h.current().push(
      user('u1', 'hi', { note: 'NOTE', state: base }),
      { kind: 'error', error: { id: 'e1', message: 'API Error: 500', createdAt: 2, retryable: true } }
    )
    h.llm.queue = [textParts('done')]
    await h.runner.run()
    expect(findMessage(h.current(), 'u1')?.context).toEqual({ note: 'NOTE', state: base })
    expect(h.contextCalls).toHaveLength(0)
    expect(h.llm.calls[0].messages[0].content).toBe('NOTE\n\nhi')
  })

  it('attaches nothing when the last item is an assistant message', async () => {
    const h = contextHarness({ turnContext: async () => base })
    h.current().push(user('u1', 'hi'), assistant('a1', 'background wake'))
    h.llm.queue = [textParts('done')]
    await h.runner.run()
    expect(findMessage(h.current(), 'u1')?.context).toBeUndefined()
    expect(h.contextCalls).toHaveLength(0)
    expect(h.llm.calls[0].messages[0].content).toBe('hi')
  })

  it('stores only the carry-over todo note when the context is unchanged', async () => {
    const todos: TodoItem[] = [{ content: 'finish the task', status: 'in_progress' }]
    const h = contextHarness({
      turnContext: async () => ({ ...base }),
      getTodos: () => todos,
      maxSteps: 1
    })
    h.current().push(
      user('u1', 'first', { note: renderContext(base), state: base }),
      assistant('a1', 'ok'),
      user('u2', 'second')
    )
    h.llm.queue = [textParts('done')]
    await h.runner.run()
    expect(findMessage(h.current(), 'u2')?.context).toEqual({ note: todoCarryOverNote(todos), state: base })
  })

  it('does not fail the turn when the context snapshot throws', async () => {
    const h = contextHarness({ turnContext: async () => { throw new Error('git exploded') } })
    h.current().push(user('u1', 'hi'))
    h.llm.queue = [textParts('done')]
    await h.runner.run()
    expect(findMessage(h.current(), 'u1')?.context).toBeUndefined()
    expect(h.events.some(e => e.type === 'error')).toBe(false)
    expect(doneEvent(h.events).reason).toBe('complete')
  })

  it('still attaches the carry-over todo note when the context snapshot fails', async () => {
    const todos: TodoItem[] = [{ content: 'finish the task', status: 'in_progress' }]
    const h = contextHarness({
      turnContext: async () => { throw new Error('git exploded') },
      getTodos: () => todos,
      maxSteps: 1
    })
    h.current().push(user('u1', 'hi'))
    h.llm.queue = [textParts('done')]
    await h.runner.run()
    expect(findMessage(h.current(), 'u1')?.context).toEqual({ note: todoCarryOverNote(todos), state: {} })
    expect(h.events.some(e => e.type === 'error')).toBe(false)
  })

  it('re-attaches a baseline to the compaction marker after compaction', async () => {
    const s1 = { ...base }
    const s2 = { ...base, git: 'Git: on main, 1 dirty file(s).' }
    const s3 = { ...base, git: 'Git: on main, 2 dirty file(s).' }
    const h = contextHarness({
      maxContextTokens: 300,
      compaction: { auto: true, buffer: 50, keepTokens: 400, tailTurns: 1, toolOutputMaxChars: 2000 },
      maxSteps: 0,
      turnContext: async () => s3
    })
    h.current().push(
      user('u1', 'first question', { note: renderContext(s1), state: s1 }),
      assistant('a1', 'x'.repeat(1200)),
      user('u2', 'second question', { note: renderContextUpdate(s1, s2)!, state: s2 }),
      assistant('a2', 'y'.repeat(1200)),
      user('u3', 'third question')
    )
    h.llm.queue = [textParts('summary'), textParts('done')]
    await h.runner.run()
    const items = h.current()
    expect(items[0].kind === 'message' && items[0].message.text).toBe(COMPACTION_MARKER)
    const marker = items[0].kind === 'message' ? items[0].message : undefined
    expect(marker?.context).toEqual({ note: renderContext(s3), state: s3 })
    expect(items.filter(i => i.kind === 'message' && i.message.context)).toHaveLength(1)
    expect(String(h.llm.calls[1].messages[0].content)).toBe(`${renderContext(s3)}\n\n${COMPACTION_MARKER}`)
  })

  it('re-attaches a baseline after hard truncation', async () => {
    const s1 = { ...base }
    const s2 = { ...base, git: 'Git: on main, 1 dirty file(s).' }
    const h = contextHarness({
      maxContextTokens: 200,
      compaction: { auto: true, buffer: 20, keepTokens: 100000, tailTurns: 2, toolOutputMaxChars: 2000 },
      maxSteps: 1
    })
    h.current().push(
      user('u1', 'question', { note: renderContext(s1), state: s1 }),
      assistant('a1', 'working'),
      { kind: 'tool', tool: { id: 't1', tool: 'bash', input: {}, permission: 'allowed', output: 'x'.repeat(20000) } },
      user('u2', 'more', { note: renderContextUpdate(s1, s2)!, state: s2 }),
      assistant('a2', 'working more'),
      { kind: 'tool', tool: { id: 't2', tool: 'bash', input: {}, permission: 'allowed', output: 'y'.repeat(20000) } }
    )
    h.llm.queue = [textParts('done')]
    await h.runner.run()
    const items = h.current()
    const firstUser = items.find(i => i.kind === 'message' && i.message.role === 'user')
    expect(firstUser?.kind === 'message' && firstUser.message.context).toEqual({ note: renderContext(s2), state: s2 })
    expect(items.filter(i => i.kind === 'message' && i.message.context)).toHaveLength(1)
    expect(String(h.llm.calls[0].messages[0].content)).toContain(renderContext(s2))
  })
})

describe('subagent-event bridge', () => {
  it('forwards every field of a tool-emitted sub-agent event', async () => {
    const payload = {
      sub: 'start' as const, parentTaskId: 'parent', subagentType: 'auditor', model: 'm',
      text: 'hello', tool: 'read', description: 'Audit', prompt: 'Do it', toolId: 'c1',
      toolDetail: 'a.ts', toolInput: { file_path: 'a.ts' }, toolOutput: 'x', toolError: 'boom',
      toolPermission: 'denied' as const, reasoning: 'why', background: true, result: 'res',
      queue: [{ id: 'q1', text: 'next' }], state: 'completed' as const
    }
    const h = makeHarness({
      tools: new Map([['task', stubTool('task', async (_input, ctx) => {
        ctx.emitSubagent?.('t1', payload)
        return { output: 'ok' }
      })]])
    })
    h.llm.queue = [
      [{ kind: 'tool-call', toolCallId: 'tc1', toolName: 'task', toolInput: {} }, { kind: 'finish' }],
      textParts('done')
    ]
    await h.runner.run()
    const forwarded = h.events.find(e => e.type === 'subagent-event')
    expect(forwarded).toEqual({ type: 'subagent-event', agentId: 'a1', taskId: 't1', ...payload })
  })
})
