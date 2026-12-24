import { describe, expect, it } from 'vitest'
import { SessionRunner } from '../../src/main/agent/loop'
import type { LlmClient, LlmStreamOptions, LlmStreamPart } from '../../src/main/agent/llm'
import type { TranscriptItem } from '../../src/main/agent/message'
import { withImagesDropped } from '../../src/main/agent/image-pruning'
import type { ToolDefinition } from '../../src/main/agent/tools/types'
import type { ChatMessage, ChatTurnContext, ToolCallData } from '../../src/shared/types'

// Records a deep copy of every request so a later transcript change cannot
// rewrite what an earlier request looked like.
class RecordingLlm implements LlmClient {
  calls: Array<{ system: string; messages: LlmStreamOptions['messages'] }> = []
  private queue: LlmStreamPart[][] = []

  echoAllReasoning(): boolean { return true }

  enqueue(...responses: LlmStreamPart[][]): void { this.queue.push(...responses) }

  async *stream(opts: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
    this.calls.push({
      system: opts.system,
      messages: JSON.parse(JSON.stringify(opts.messages)) as LlmStreamOptions['messages']
    })
    const parts = this.queue.shift() ?? [{ kind: 'text', text: 'ok' }, { kind: 'finish' }]
    for (const p of parts) yield p
  }
}

function stubTool(name: string): ToolDefinition {
  return {
    name,
    description: name,
    schema: { parse: () => ({}) } as never,
    run: async (input) => ({ output: `${String(input.file_path ?? name)} ${'r'.repeat(5000)}` })
  }
}

describe('prompt cache prefix with tool images', () => {
  it('breaks only when old images are pruned, at most once per 15 steps', async () => {
    const llm = new RecordingLlm()
    const items: TranscriptItem[] = [
      { kind: 'message', message: { id: 'u1', role: 'user', text: 'go', createdAt: 1 } }
    ]
    const steps = 40
    let shots = 0
    const shot: ToolDefinition = {
      ...stubTool('shot'),
      run: async () => ({ output: 'taken', images: [{ path: `${shots++}.jpg`, mimeType: 'image/jpeg', width: 1, height: 1 }] })
    }
    for (let n = 0; n < steps; n++) {
      llm.enqueue([{ kind: 'tool-call', toolCallId: `c${n}`, toolName: 'shot', toolInput: { n } }, { kind: 'finish' }])
    }
    await new SessionRunner({
      agentId: 'a1',
      model: 'test-model',
      system: 'You are a test agent.',
      cwd: '/proj',
      llm,
      tools: new Map([['shot', shot]]),
      decidePermission: () => 'allow',
      ask: async () => null,
      maxSteps: 0,
      onEvent: () => {},
      getItems: () => items,
      appendMessage: (m: ChatMessage) => { items.push({ kind: 'message', message: m }) },
      appendTool: (t: ToolCallData) => { items.push({ kind: 'tool', tool: t }) },
      acceptsImages: () => true,
      loadImage: (file) => `b64-${file}`,
      dropImages: (ids) => items.forEach((item, i) => {
        if (item.kind === 'tool' && ids.includes(item.tool.id)) items[i] = { ...item, tool: withImagesDropped(item.tool) }
      })
    }).run()

    expect(llm.calls).toHaveLength(steps + 1)
    const breaks = llm.calls.flatMap((cur, i) => {
      const prev = llm.calls[i - 1]
      return prev && JSON.stringify(cur.messages.slice(0, prev.messages.length)) !== JSON.stringify(prev.messages) ? [i] : []
    })
    expect(breaks).toEqual([20, 35])
    const live = llm.calls.map(c => JSON.stringify(c.messages).split('b64-').length - 1)
    expect(Math.max(...live)).toBe(19)
    expect(live[20]).toBe(5)
  })
})

describe('prompt cache prefix across turns', () => {
  it('sends every request as an extension of the previous one', async () => {
    const llm = new RecordingLlm()
    let items: TranscriptItem[] = []
    let turn = 0
    const stateFor = (n: number): Record<string, string> => ({
      environment: 'Environment: platform=win32, shell=cmd.exe, cwd=C:\\proj, date=2026-12-21',
      git: `Git: on main, ${n} dirty file(s).`
    })
    const runner = new SessionRunner({
      agentId: 'a1',
      model: 'test-model',
      system: 'You are a test agent.',
      cwd: '/proj',
      llm,
      tools: new Map([['read', stubTool('read')]]),
      decidePermission: () => 'allow',
      ask: async () => null,
      maxSteps: 0,
      maxContextTokens: 200000,
      compaction: { auto: true, buffer: 20000, keepTokens: 8000, tailTurns: 1, toolOutputMaxChars: 50 },
      onEvent: () => {},
      getItems: () => items,
      appendMessage: (m: ChatMessage) => { items.push({ kind: 'message', message: m }) },
      appendTool: (t: ToolCallData) => { items.push({ kind: 'tool', tool: t }) },
      replaceItems: (next) => { items = next },
      setMessageContext: (messageId, context: ChatTurnContext) => {
        items = items.map(it => it.kind === 'message' && it.message.id === messageId
          ? { ...it, message: { ...it.message, context } }
          : it)
      },
      turnContext: async () => {
        turn++
        return stateFor(turn)
      }
    })

    for (let n = 1; n <= 4; n++) {
      items.push({ kind: 'message', message: { id: `u${n}`, role: 'user', text: `turn ${n}`, createdAt: n } })
      llm.enqueue(
        [
          { kind: 'reasoning', text: `thinking about turn ${n}` },
          { kind: 'tool-call', toolCallId: `c${n}`, toolName: 'read', toolInput: { file_path: `f${n}.ts` } },
          { kind: 'finish' }
        ],
        [
          { kind: 'reasoning', text: `after reading ${n}` },
          { kind: 'text', text: `answer ${n}` },
          { kind: 'finish' }
        ]
      )
      await runner.run()
    }

    // Two requests per turn: the tool call and the answer after its result.
    expect(llm.calls).toHaveLength(8)
    for (let i = 1; i < llm.calls.length; i++) {
      const prev = llm.calls[i - 1]
      const cur = llm.calls[i]
      expect(cur.system).toBe(llm.calls[0].system)
      expect(cur.messages.length).toBeGreaterThanOrEqual(prev.messages.length)
      expect(cur.messages.slice(0, prev.messages.length)).toEqual(prev.messages)
    }

    // Turn 1 carries the full baseline; turn 2 carries only the changed section.
    const firstContent = String(llm.calls[0].messages[0].content)
    expect(firstContent).toContain('<system-reminder>')
    expect(firstContent).toContain('Git: on main, 1 dirty file(s).')
    const turn2User = llm.calls[2].messages[4]
    expect(turn2User.role).toBe('user')
    expect(String(turn2User.content)).toContain('Context update (replaces the earlier values):')
    expect(String(turn2User.content)).toContain('Git: on main, 2 dirty file(s).')

    // Old tool outputs stay as first sent, even far outside tailTurns with a
    // small toolOutputMaxChars: the oldest one is still 5,000 characters.
    const last = llm.calls[llm.calls.length - 1]
    const oldestTool = last.messages.find(m => m.role === 'tool')
    expect(JSON.stringify(oldestTool)).toContain('r'.repeat(5000))
    expect(JSON.stringify(oldestTool)).not.toContain('[truncated]')
  })
})
