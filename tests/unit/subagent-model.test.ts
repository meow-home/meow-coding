import { describe, expect, it } from 'vitest'
import {
  foldSubagentEvent, inputFromDetail, subagentParts, subagentRows,
  type SubagentEvent, type SubagentOverlayItem
} from '../../src/renderer/src/components/chat/subagent-model'

const base = (taskId = 't1'): SubagentOverlayItem => ({
  taskId, state: 'running', tools: [], startedAt: 1_000
})

function apply(item: SubagentOverlayItem, patch: Omit<SubagentEvent, 'type' | 'agentId' | 'taskId'>, at: number): SubagentOverlayItem {
  return foldSubagentEvent(item, { type: 'subagent-event', agentId: 'a1', taskId: item.taskId, ...patch } as SubagentEvent, at)
}

describe('foldSubagentEvent', () => {
  it('builds ordered parts from the event stream', () => {
    let item = base()
    item = apply(item, { sub: 'start', prompt: 'Do the audit', description: 'Audit', model: 'm' }, 10)
    expect(item.parts).toEqual([{ kind: 'user', id: 'user:0', text: 'Do the audit' }])

    item = apply(item, { sub: 'delta', reasoning: 'first ' }, 11)
    item = apply(item, { sub: 'delta', reasoning: 'thought' }, 12)
    item = apply(item, { sub: 'tool', tool: 'read', toolId: 'c1', toolDetail: 'a.ts' }, 13)
    item = apply(item, { sub: 'tool-end', toolId: 'c1' }, 14)
    item = apply(item, { sub: 'delta', text: 'Prose ' }, 15)
    item = apply(item, { sub: 'delta', text: 'continues.' }, 16)
    item = apply(item, { sub: 'tool', tool: 'bash', toolId: 'c2', toolDetail: 'npm test' }, 17)
    item = apply(item, { sub: 'delta', text: 'After the call.' }, 18)

    expect(item.parts?.map(p => p.kind)).toEqual(['user', 'reasoning', 'tool', 'text', 'tool', 'text'])
    expect(item.parts?.[1]).toMatchObject({ kind: 'reasoning', text: 'first thought' })
    expect(item.parts?.[2]).toMatchObject({
      kind: 'tool', id: 'c1', startedAt: 13, endedAt: 14,
      call: { id: 'c1', tool: 'read', input: { file_path: 'a.ts' }, permission: 'allowed' }
    })
    expect(item.parts?.[3]).toMatchObject({ kind: 'text', text: 'Prose continues.' })
    expect(item.parts?.[4]).toMatchObject({
      kind: 'tool', id: 'c2',
      call: { id: 'c2', tool: 'bash', input: { command: 'npm test' }, permission: 'pending' }
    })
    expect((item.parts?.[4] as { endedAt?: number }).endedAt).toBeUndefined()
    // The legacy fields the tasks list reads stay in step.
    expect(item.text).toBe('Prose continues.After the call.')
    expect(item.reasoning).toBe('first thought')
    expect(item.steps?.map(s => s.id)).toEqual(['c1', 'c2'])
    expect(item.tools).toEqual(['read', 'bash'])
  })

  it('keeps the real call input, output, error and permission from the events', () => {
    let item = base()
    item = apply(item, {
      sub: 'tool', tool: 'edit', toolId: 'c1',
      toolInput: { file_path: 'src/a.ts', old_string: 'a', new_string: 'b' }
    }, 10)
    item = apply(item, {
      sub: 'tool-end', toolId: 'c1', toolPermission: 'allowed', toolOutput: 'edited'
    }, 11)
    expect(item.parts?.[0]).toMatchObject({
      kind: 'tool',
      call: {
        id: 'c1', tool: 'edit',
        input: { file_path: 'src/a.ts', old_string: 'a', new_string: 'b' },
        output: 'edited', permission: 'allowed'
      }
    })
    item = apply(item, {
      sub: 'tool', tool: 'bash', toolId: 'c2', toolInput: { command: 'false' }, toolPermission: 'pending'
    }, 12)
    item = apply(item, {
      sub: 'tool-end', toolId: 'c2', toolPermission: 'denied', toolError: 'permission denied by user'
    }, 13)
    expect(item.parts?.[1]).toMatchObject({
      kind: 'tool',
      call: { tool: 'bash', permission: 'denied', error: 'permission denied by user' }
    })
  })

  it('upserts a tool step once even when its start event repeats', () => {
    let item = base()
    item = apply(item, { sub: 'tool', tool: 'grep', toolId: 'c1', toolDetail: 'foo' }, 10)
    item = apply(item, { sub: 'tool', tool: 'grep', toolId: 'c1', toolDetail: 'foo' }, 11)
    expect(item.parts).toHaveLength(1)
    expect(item.steps).toHaveLength(1)
  })

  it('opens a new user part when a start resumes a finished session', () => {
    let item = base()
    item = apply(item, { sub: 'start', prompt: 'First' }, 10)
    item = apply(item, { sub: 'delta', text: 'Answer' }, 11)
    item = apply(item, { sub: 'done', state: 'completed', result: 'Answer' }, 12)
    expect(item.state).toBe('completed')

    item = apply(item, { sub: 'start', prompt: 'Follow-up' }, 20)
    expect(item.state).toBe('running')
    expect(item.endedAt).toBeUndefined()
    // The item's first prompt stays its identity; the follow-up is a part.
    expect(item.prompt).toBe('First')
    expect(item.parts?.map(p => p.kind)).toEqual(['user', 'text', 'user'])
    expect(item.parts?.[2]).toMatchObject({ kind: 'user', text: 'Follow-up' })
  })

  it('appends a steered user part in order and tracks the pending queue', () => {
    let item = base()
    item = apply(item, { sub: 'start', prompt: 'Go' }, 10)
    item = apply(item, { sub: 'delta', text: 'Step one.' }, 11)
    item = apply(item, { sub: 'queue', queue: [{ id: 'q1', text: 'Change course' }] }, 12)
    expect(item.queue).toEqual([{ id: 'q1', text: 'Change course' }])
    item = apply(item, { sub: 'queue', queue: [] }, 13)
    item = apply(item, { sub: 'user', text: 'Change course' }, 14)
    expect(item.queue).toEqual([])
    expect(item.parts?.map(p => p.kind)).toEqual(['user', 'text', 'user'])
    item = apply(item, { sub: 'done', state: 'completed' }, 15)
    expect(item.queue).toEqual([])
    expect(item.endedAt).toBe(15)
  })

  it('surfaces a failed run message as the last text part', () => {
    let item = base()
    item = apply(item, { sub: 'start', prompt: 'Go' }, 10)
    item = apply(item, { sub: 'done', state: 'error', text: 'provider rejected the request' }, 20)
    expect(item.state).toBe('error')
    expect(item.text).toBe('provider rejected the request')
    expect(item.parts?.[item.parts.length - 1]).toMatchObject({ kind: 'text', text: 'provider rejected the request' })
  })
})

describe('subagentParts', () => {
  it('falls back to prompt, reasoning, steps and the final text for legacy items', () => {
    const parts = subagentParts({
      taskId: 't', state: 'completed', tools: ['read'],
      prompt: 'Check it', reasoning: 'why', text: 'answer', result: 'ignored',
      steps: [{ id: 's1', name: 'read', detail: 'a.ts', startedAt: 1, endedAt: 2 }]
    })
    expect(parts.map(p => p.kind)).toEqual(['user', 'reasoning', 'tool', 'text'])
    expect(parts[3]).toMatchObject({ kind: 'text', text: 'answer' })
  })

  it('uses only the result when nothing streamed', () => {
    const parts = subagentParts({ taskId: 't', state: 'completed', tools: [], text: '', result: 'final' })
    expect(parts).toEqual([{ kind: 'text', id: 'text:last', text: 'final' }])
  })
})

describe('inputFromDetail', () => {
  it('maps a one-line detail to the key the tool reads', () => {
    expect(inputFromDetail('read', 'src/a.ts')).toEqual({ file_path: 'src/a.ts' })
    expect(inputFromDetail('bash', 'npm test')).toEqual({ command: 'npm test' })
    expect(inputFromDetail('grep', 'emitSubagent')).toEqual({ pattern: 'emitSubagent' })
    expect(inputFromDetail('webfetch', 'https://example.com')).toEqual({ url: 'https://example.com' })
    expect(inputFromDetail('read', undefined)).toEqual({})
  })
})

describe('subagentRows', () => {
  const part = {
    user: (id: string, text: string) => ({ kind: 'user' as const, id, text }),
    reasoning: (id: string, text: string) => ({ kind: 'reasoning' as const, id, text }),
    text: (id: string, text: string) => ({ kind: 'text' as const, id, text }),
    tool: (id: string, tool: string, input: Record<string, unknown> = {}) => ({
      kind: 'tool' as const, id, startedAt: 1,
      call: { id, tool, input, permission: 'allowed' as const }
    })
  }

  it('folds consecutive tools and the reasoning between them into one cluster with thought steps', () => {
    const rows = subagentRows([
      part.user('u1', 'Do it'),
      part.reasoning('r1', 'first thought'),
      part.tool('c1', 'read', { file_path: 'a.ts' }),
      part.reasoning('r2', 'second thought'),
      part.tool('c2', 'bash', { command: 'npm test' })
    ])
    expect(rows.map(r => r.kind)).toEqual(['message', 'cluster'])
    const cluster = rows[1]
    if (cluster.kind !== 'cluster') throw new Error('expected a cluster')
    expect(cluster.steps.map(s => s.kind === 'thought' ? `thought:${s.text}` : `tool:${s.call.tool}`))
      .toEqual(['thought:first thought', 'tool:read', 'thought:second thought', 'tool:bash'])
  })

  it('joins reasoning directly before prose into the assistant message', () => {
    const rows = subagentRows([
      part.user('u1', 'Do it'),
      part.reasoning('r1', 'why'),
      part.text('t1', 'Answer')
    ])
    expect(rows).toEqual([
      { kind: 'message', id: 'u1', role: 'user', text: 'Do it' },
      { kind: 'message', id: 't1', role: 'assistant', text: 'Answer', reasoning: 'why' }
    ])
  })

  it('keeps reasoning that never meets a tool or prose as a reasoning-only message', () => {
    const rows = subagentRows([
      part.user('u1', 'Do it'),
      part.reasoning('r1', 'stopped here'),
      part.user('u2', 'Next')
    ])
    expect(rows).toEqual([
      { kind: 'message', id: 'u1', role: 'user', text: 'Do it' },
      { kind: 'message', id: 'r1', role: 'assistant', text: '', reasoning: 'stopped here' },
      { kind: 'message', id: 'u2', role: 'user', text: 'Next' }
    ])
  })

  it('breaks the cluster on a user message and starts a new one after prose', () => {
    const rows = subagentRows([
      part.tool('c1', 'read', { file_path: 'a.ts' }),
      part.user('u1', 'Change course'),
      part.text('t1', 'Done'),
      part.tool('c2', 'bash', { command: 'ls' })
    ])
    expect(rows.map(r => r.kind)).toEqual(['cluster', 'message', 'message', 'cluster'])
  })
})
