import { describe, expect, it } from 'vitest'
import { createTaskTool, type TaskTool } from '../../src/main/agent/tools/task'
import type { ToolPermissionContext } from '../../src/main/agent/permission'
import type { LlmClient, LlmStreamOptions, LlmStreamPart } from '../../src/main/agent/llm'
import type { SubagentToolEvent, ToolContext, ToolDefinition } from '../../src/main/agent/tools/types'
import type { QueuedMessage } from '../../src/shared/types'

class ScriptedLlm implements LlmClient {
  calls: LlmStreamOptions[] = []
  private index = 0

  constructor(private script: Array<() => LlmStreamPart[]>) {}

  async *stream(opts: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
    const step = this.script[this.index++]
    this.calls.push(opts)
    const parts: LlmStreamPart[] = step
      ? step()
      : [{ kind: 'text', text: 'sub final' }, { kind: 'finish' }]
    for (const part of parts) yield part
  }
}

function allowAll(): () => ToolPermissionContext {
  return () => ({ mode: 'build', rules: { '*': 'allow' }, isSavedAllow: () => false, canPrompt: true })
}

function stubTool(name: string, run?: ToolDefinition['run']): ToolDefinition {
  return {
    name,
    description: name,
    schema: { parse: () => ({}) } as never,
    run: run ?? (async () => ({ output: `${name} ran` }))
  }
}

describe('sub-agent messaging (task tool handle)', () => {
  it('queues a steer into a running sub-agent and injects it at the next step boundary', async () => {
    const events: SubagentToolEvent[] = []
    let taskId = ''
    let runningInTool = false
    let queued: QueuedMessage[] = []
    let task: TaskTool
    const tools = new Map<string, ToolDefinition>([
      ['read', stubTool('read')],
      ['steer_tool', stubTool('steer_tool', async () => {
        runningInTool = task.isRunning(taskId)
        queued = task.enqueueSteer(taskId, 'Change course')
        return { output: 'tool done' }
      })]
    ])
    const llm = new ScriptedLlm([
      () => [{ kind: 'tool-call', toolCallId: 'tc1', toolName: 'steer_tool', toolInput: {} }, { kind: 'finish' }],
      () => [{ kind: 'text', text: 'sub final' }, { kind: 'finish' }]
    ])
    task = createTaskTool({ llm, model: 'm', tools, permission: allowAll() })
    const ctx: ToolContext = {
      cwd: '/proj',
      ask: async () => null,
      emitSubagent: (id, e) => {
        if (e.sub === 'start') taskId = id
        events.push(e)
      }
    }

    const result = await task.run({ prompt: 'start work', description: 'Work' }, ctx)

    expect(result.output).toContain('sub final')
    expect(taskId).not.toBe('')
    expect(runningInTool).toBe(true)
    expect(queued).toEqual([expect.objectContaining({ text: 'Change course' })])
    expect(task.isRunning(taskId)).toBe(false)

    // The queue clears first, then the runner injects the message as a user
    // turn that the chat pane renders as a bubble, and the model sees it.
    const queueAt = events.findIndex(e => e.sub === 'queue')
    const userAt = events.findIndex(e => e.sub === 'user')
    expect(queueAt).toBeGreaterThan(-1)
    expect(events[queueAt].queue).toEqual([])
    expect(userAt).toBeGreaterThan(queueAt)
    expect(events[userAt].text).toBe('Change course')
    expect(JSON.stringify(llm.calls[1].messages)).toContain('Change course')
  })

  it('a steer queued while the final answer streams continues the same run', async () => {
    const events: SubagentToolEvent[] = []
    let taskId = ''
    let task: TaskTool
    let firstStep = true
    const llm = new ScriptedLlm([
      () => {
        // Queue the steer after the loop's first step poll, i.e. while the
        // final answer is streaming.
        if (firstStep) task.enqueueSteer(taskId, 'one more thing')
        firstStep = false
        return [{ kind: 'text', text: 'first answer' }, { kind: 'finish' }]
      },
      () => [{ kind: 'text', text: 'continued answer' }, { kind: 'finish' }]
    ])
    task = createTaskTool({ llm, model: 'm', tools: new Map([['read', stubTool('read')]]), permission: allowAll() })
    const ctx: ToolContext = {
      cwd: '/proj',
      ask: async () => null,
      emitSubagent: (id, e) => {
        if (e.sub === 'start') taskId = id
        events.push(e)
      }
    }

    const result = await task.run({ prompt: 'start work', description: 'Work' }, ctx)

    // The run never settled in between: one `done`, after the injected message.
    expect(result.output).toContain('continued answer')
    expect(llm.calls).toHaveLength(2)
    expect(JSON.stringify(llm.calls[1].messages)).toContain('one more thing')
    expect(events.filter(e => e.sub === 'done')).toHaveLength(1)
    const userAt = events.findIndex(e => e.sub === 'user')
    const doneAt = events.findIndex(e => e.sub === 'done')
    expect(userAt).toBeGreaterThan(-1)
    expect(userAt).toBeLessThan(doneAt)
    expect(events.slice(0, userAt).some(e => e.sub === 'done')).toBe(false)
    expect(events[userAt].text).toBe('one more thing')
  })

  it('drops a steer that arrived as the run errored instead of replaying it on resume', async () => {
    const events: SubagentToolEvent[] = []
    let taskId = ''
    let task: TaskTool
    let firstStep = true
    const llm = new ScriptedLlm([
      () => {
        if (firstStep) task.enqueueSteer(taskId, 'too late')
        firstStep = false
        return [{ kind: 'error', error: 'provider failed' }]
      },
      () => [{ kind: 'text', text: 'fresh answer' }, { kind: 'finish' }]
    ])
    task = createTaskTool({ llm, model: 'm', tools: new Map([['read', stubTool('read')]]), permission: allowAll() })
    const ctx: ToolContext = {
      cwd: '/proj',
      ask: async () => null,
      emitSubagent: (id, e) => {
        if (e.sub === 'start') taskId = id
        events.push(e)
      }
    }

    const failed = await task.run({ prompt: 'start work', description: 'Work' }, ctx)
    expect(failed.error).toContain('provider failed')
    const last = events[events.length - 1]
    expect(last).toMatchObject({ sub: 'queue', queue: [] })

    const resumed = await task.resume(taskId, 'try again', ctx)
    expect(resumed.output).toContain('fresh answer')
    const resumedMessages = JSON.stringify(llm.calls[1].messages)
    expect(resumedMessages).toContain('try again')
    expect(resumedMessages).not.toContain('too late')
  })

  it('resumes a finished session with a follow-up through task_id', async () => {
    const events: SubagentToolEvent[] = []
    let taskId = ''
    let runningDuringResume: boolean | undefined
    let task: TaskTool
    const llm = new ScriptedLlm([
      () => [{ kind: 'text', text: 'first answer' }, { kind: 'finish' }],
      () => {
        runningDuringResume = task.isRunning(taskId)
        return [{ kind: 'text', text: 'follow-up answer' }, { kind: 'finish' }]
      }
    ])
    task = createTaskTool({ llm, model: 'm', tools: new Map([['read', stubTool('read')]]), permission: allowAll() })
    const ctx: ToolContext = {
      cwd: '/proj',
      ask: async () => null,
      emitSubagent: (id, e) => {
        if (e.sub === 'start') taskId = id
        events.push(e)
      }
    }

    const first = await task.run({ prompt: 'first task', description: 'Work' }, ctx)
    expect(first.output).toContain('first answer')
    expect(task.taskMeta(taskId)).toEqual({ description: 'Work', subagentType: 'subagent' })

    const followUp = await task.resume(taskId, 'follow-up', ctx)
    expect(followUp.output).toContain('follow-up answer')
    expect(runningDuringResume).toBe(true)
    expect(task.isRunning(taskId)).toBe(false)
    // The resumed run keeps the session: the model sees the first task and the follow-up.
    const resumedMessages = JSON.stringify(llm.calls[1].messages)
    expect(resumedMessages).toContain('first task')
    expect(resumedMessages).toContain('follow-up')
    const starts = events.filter(e => e.sub === 'start')
    expect(starts).toHaveLength(2)
    expect(starts[1]).toMatchObject({ prompt: 'follow-up', description: 'Work', subagentType: 'subagent' })
  })

  it('queues and drops steered messages that have not been taken yet', () => {
    const task = createTaskTool({ llm: new ScriptedLlm([]), model: 'm', tools: new Map() })
    const first = task.enqueueSteer('t1', 'one')
    expect(first).toHaveLength(1)
    const both = task.enqueueSteer('t1', 'two')
    expect(both.map(m => m.text)).toEqual(['one', 'two'])
    expect(task.removeSteer('t1', first[0].id).map(m => m.text)).toEqual(['two'])
    expect(task.removeSteer('t1', both[1].id)).toEqual([])
    expect(task.isRunning('t1')).toBe(false)
    expect(task.taskMeta('missing')).toBeUndefined()
  })
})
