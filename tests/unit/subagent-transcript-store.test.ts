import { describe, expect, it } from 'vitest'
import { AppDatabase } from '../../src/main/db/app-database'
import { SubagentTranscriptStore } from '../../src/main/agent/subagent-transcript-store'
import { TaskHistoryStore } from '../../src/main/agent/task-history-store'
import { foldSubagentEvent, type SubagentEvent, type SubagentOverlayItem } from '../../src/shared/subagent'

function record(overrides: Partial<SubagentOverlayItem> = {}): SubagentOverlayItem {
  return {
    taskId: 'task-1',
    agentId: 'a1',
    projectPath: '/proj',
    subagentType: 'subagent',
    description: 'Check the build',
    prompt: 'run the build',
    state: 'completed',
    startedAt: 100,
    endedAt: 200,
    tools: ['bash'],
    parts: [
      { kind: 'user', id: 'user:0', text: 'run the build' },
      {
        kind: 'tool',
        id: 't1',
        startedAt: 120,
        endedAt: 150,
        call: { id: 't1', tool: 'bash', input: { command: 'npm run build' }, permission: 'allowed', output: 'ok' }
      },
      { kind: 'text', id: 'text:2', text: 'build is green' }
    ],
    ...overrides
  }
}

describe('SubagentTranscriptStore', () => {
  it('keeps the whole feed and lists a row without the transcript', () => {
    const db = AppDatabase.memory()
    const store = new SubagentTranscriptStore(db)
    store.save('a1', record())

    const full = store.get('a1', 'task-1')
    expect(full?.description).toBe('Check the build')
    expect(full?.parts).toHaveLength(3)

    const [row] = store.list('a1')
    expect(row.taskId).toBe('task-1')
    expect(row.description).toBe('Check the build')
    expect(row.state).toBe('completed')
    // The list row carries no transcript: the Tasks list stays cheap.
    expect('parts' in row).toBe(false)
  })

  it('updates one task in place and scopes rows per session', () => {
    const db = AppDatabase.memory()
    const store = new SubagentTranscriptStore(db)
    store.save('a1', record())
    store.save('a1', record({ state: 'running', parts: [{ kind: 'text', id: 'text:0', text: 'working' }] }))
    store.save('a2', record({ taskId: 'task-2' }))

    expect(store.list('a1')).toHaveLength(1)
    expect(store.get('a1', 'task-1')?.parts).toHaveLength(1)
    expect(store.list('a2').map(row => row.taskId)).toEqual(['task-2'])

    store.deleteForAgent('a1')
    expect(store.list('a1')).toEqual([])
    expect(store.list('a2')).toHaveLength(1)
  })

  it('purges history past the retention window', () => {
    const db = AppDatabase.memory()
    let now = 1_000
    const store = new SubagentTranscriptStore(db, () => now)
    store.save('a1', record())
    now = 1_000 + 40 * 86_400_000
    expect(store.purgeOlderThan(now - 30 * 86_400_000)).toBe(1)
    expect(store.list('a1')).toEqual([])
  })
})

describe('folding a stored record', () => {
  it('extends the stored feed instead of replacing it with the newest event', () => {
    const stored = record({ state: 'completed' })
    const next: SubagentEvent = {
      type: 'subagent-event',
      agentId: 'a1',
      taskId: 'task-1',
      sub: 'start',
      description: 'Check the build',
      prompt: 'and run the tests'
    }
    const folded = foldSubagentEvent(stored, next, 300)
    expect(folded.parts?.map(part => part.kind)).toEqual(['user', 'tool', 'text', 'user'])
    expect(folded.state).toBe('running')
  })
})

describe('TaskHistoryStore', () => {
  it('stores a running shell, settles it, and keeps the first end time', () => {
    const db = AppDatabase.memory()
    const store = new TaskHistoryStore(db)
    store.upsert({
      agentId: 'a1', id: 'sh1', kind: 'shell', projectPath: '/proj', label: 'bash · npm test',
      status: 'running', startedAt: 10, detail: { command: 'npm test', cwd: '/proj', exitCode: null }
    })
    store.upsert({
      agentId: 'a1', id: 'sh1', kind: 'shell', projectPath: '/proj', label: 'bash · npm test',
      status: 'exited', startedAt: 10, endedAt: 90, detail: { command: 'npm test', cwd: '/proj', exitCode: 0 }
    })
    // A later poll reports the same settled shell without an end time.
    store.upsert({
      agentId: 'a1', id: 'sh1', kind: 'shell', projectPath: '/proj', label: 'bash · npm test',
      status: 'exited', startedAt: 10, detail: { command: 'npm test', cwd: '/proj', exitCode: 0 }
    })

    store.upsert({
      agentId: 'a1', id: 'sh1', kind: 'shell', projectPath: '/proj', label: 'bash · npm test',
      status: 'exited', startedAt: 10, endedAt: 500, detail: { command: 'npm test', cwd: '/proj', exitCode: 0 }
    })

    const [row] = store.list('a1')
    expect(row.status).toBe('exited')
    expect(row.endedAt).toBe(90)
    expect(row.detail?.exitCode).toBe(0)
  })

  it('keeps watches of one session apart and purges by age', () => {
    const db = AppDatabase.memory()
    let now = 5_000
    const store = new TaskHistoryStore(db, () => now)
    store.upsert({
      agentId: 'a1', id: 'm1', kind: 'monitor', projectPath: '/proj', label: 'Wake on tests',
      status: 'resolved', startedAt: 10, endedAt: 20, detail: { monitorKind: 'shell', result: 'passed' }
    })
    store.upsert({
      agentId: 'a2', id: 'm2', kind: 'monitor', projectPath: '/proj', label: 'Other',
      status: 'watching', startedAt: 10
    })
    expect(store.list('a1')).toHaveLength(1)
    expect(store.list('a2')).toHaveLength(1)
    now = 5_000 + 40 * 86_400_000
    expect(store.purgeOlderThan(now - 30 * 86_400_000)).toBe(2)
  })
})
