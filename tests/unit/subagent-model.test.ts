import { describe, expect, it } from 'vitest'
import {
  describeRunningSubagentStep, foldSubagentEvent, subagentParts, summarizeSubagentTools,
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
    expect(item.parts?.[2]).toMatchObject({ kind: 'tool', id: 'c1', name: 'read', detail: 'a.ts', startedAt: 13, endedAt: 14 })
    expect(item.parts?.[3]).toMatchObject({ kind: 'text', text: 'Prose continues.' })
    expect(item.parts?.[4]).toMatchObject({ kind: 'tool', id: 'c2', name: 'bash' })
    expect((item.parts?.[4] as { endedAt?: number }).endedAt).toBeUndefined()
    // The legacy fields the tasks list reads stay in step.
    expect(item.text).toBe('Prose continues.After the call.')
    expect(item.reasoning).toBe('first thought')
    expect(item.steps?.map(s => s.id)).toEqual(['c1', 'c2'])
    expect(item.tools).toEqual(['read', 'bash'])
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

describe('sub-agent tool summaries', () => {
  it('summarizes a finished run by tool kind, in first-seen order', () => {
    expect(summarizeSubagentTools([{ name: 'read' }, { name: 'grep' }, { name: 'read' }, { name: 'read' }]))
      .toBe('Read 3 files, searched the code')
    expect(summarizeSubagentTools([{ name: 'read' }])).toBe('Read 1 file')
    expect(summarizeSubagentTools([{ name: 'bash' }, { name: 'bash' }])).toBe('Ran 2 commands')
    expect(summarizeSubagentTools([{ name: 'bash' }])).toBe('Ran a command')
    expect(summarizeSubagentTools([{ name: 'edit' }, { name: 'write' }])).toBe('Edited 2 files')
    expect(summarizeSubagentTools([{ name: 'mystery' }])).toBe('Used mystery')
    expect(summarizeSubagentTools([{ name: 'mystery' }, { name: 'other' }])).toBe('Used 2 other tools')
  })

  it('names the step in flight from its tool and detail', () => {
    expect(describeRunningSubagentStep({ name: 'bash', detail: 'npm test -- --run' })).toBe('Running npm test -- --run')
    expect(describeRunningSubagentStep({ name: 'bash' })).toBe('Running a command')
    expect(describeRunningSubagentStep({ name: 'read', detail: 'src/a/SubagentOverlay.tsx' })).toBe('Reading SubagentOverlay.tsx')
    expect(describeRunningSubagentStep({ name: 'grep', detail: 'emitSubagent' })).toBe('Searching for emitSubagent')
    expect(describeRunningSubagentStep({ name: 'mystery' })).toBe('Running mystery')
  })
})
