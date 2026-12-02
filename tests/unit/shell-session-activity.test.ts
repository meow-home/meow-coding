import { describe, expect, it } from 'vitest'
import type { AgentState, WorkspaceRuntime, WorkspaceSummary } from '../../src/shared/types'
import { DRAFT_SESSION_ID } from '../../src/shared/types'
import { projectColor } from '../../src/renderer/src/shell/project-color'
import {
  SHELF_AVATAR_CAP,
  sessionActivity,
  sessionCode,
  shortenTarget,
  toolLabel,
  usageSummary,
  type SessionActivityInput
} from '../../src/renderer/src/shell/session-activity'

function workspace(path: string, name: string, sessions: { id: string; name: string }[]): WorkspaceSummary {
  return { projectPath: path, name, sessions: sessions.map(session => ({ ...session })) }
}

function runtime(path: string, agents: { id: string; status: AgentState['status'] }[]): WorkspaceRuntime {
  return {
    workspace: { projectPath: path, name: path, agents: [] },
    agents: agents.map(agent => ({
      agentId: agent.id,
      status: agent.status,
      exitCode: null,
      lastOutputAt: null,
      alert: 'normal'
    })),
    git: null
  }
}

const A = 'E:/work/alpha'
const B = 'E:/work/beta'

function input(overrides: Partial<SessionActivityInput> = {}): SessionActivityInput {
  return {
    workspaces: [],
    runtimes: {},
    needsInput: {},
    activity: {},
    unread: new Set(),
    ...overrides
  }
}

describe('sessionCode', () => {
  it('uses the initials of the first two words', () => {
    expect(sessionCode('fix-auth-redirect')).toBe('FA')
    expect(sessionCode('migrate orm')).toBe('MO')
    expect(sessionCode('Session 1')).toBe('S1')
  })

  it('falls back to the first two characters of a single word', () => {
    expect(sessionCode('debugging')).toBe('DE')
    expect(sessionCode('修复登录')).toBe('修复')
  })

  it('falls back to the raw title when there are no letters or numbers', () => {
    expect(sessionCode('!!!')).toBe('!!')
    expect(sessionCode('')).toBe('??')
  })
})

describe('toolLabel / shortenTarget', () => {
  it('capitalizes the tool name and spells underscores', () => {
    expect(toolLabel('bash')).toBe('Bash')
    expect(toolLabel('browser_navigate')).toBe('Browser navigate')
    expect(toolLabel(undefined)).toBe('')
  })

  it('collapses whitespace and truncates long targets', () => {
    expect(shortenTarget('  npm   test  ')).toBe('npm test')
    const long = 'x'.repeat(60)
    expect(shortenTarget(long)).toHaveLength(36)
    expect(shortenTarget(long).endsWith('…')).toBe(true)
  })
})

describe('usageSummary', () => {
  it('sums the cost and tokens the sessions reported', () => {
    const result = usageSummary(
      [workspace(A, 'alpha', [{ id: 'a1', name: 'one' }, { id: 'a2', name: 'two' }, { id: 'a3', name: 'three' }])],
      { a1: { cost: 1.5, tokens: 1000 }, a2: { cost: 0.25, tokens: 400 } }
    )
    expect(result.cost).toBeCloseTo(1.75)
    expect(result.tokens).toBe(1400)
    // Newest first in the store, displayed oldest → newest; a3 has no data.
    expect(result.bars).toEqual([0.25, 1.5])
  })

  it('uses tokens when the session has no cost yet', () => {
    const result = usageSummary(
      [workspace(A, 'alpha', [{ id: 'a1', name: 'one' }])],
      { a1: { cost: 0, tokens: 900 } }
    )
    expect(result.bars).toEqual([900])
  })

  it('keeps only the seven most recent sessions in the sparkline', () => {
    const sessions = Array.from({ length: 9 }, (_, i) => ({ id: `s${i}`, name: `s${i}` }))
    const activity = Object.fromEntries(sessions.map((session, i) => [session.id, { tokens: i + 1 }]))
    const result = usageSummary([workspace(A, 'alpha', sessions)], activity)
    expect(result.bars).toEqual([7, 6, 5, 4, 3, 2, 1])
  })

  it('is all zeros when nothing reported usage', () => {
    expect(usageSummary([workspace(A, 'alpha', [{ id: 'a1', name: 'one' }])], {})).toEqual({ cost: 0, tokens: 0, bars: [] })
  })
})

describe('sessionActivity', () => {
  it('orders by project order then session order', () => {
    const result = sessionActivity(input({
      workspaces: [
        workspace(A, 'alpha', [{ id: 'a1', name: 'one' }, { id: 'a2', name: 'two' }]),
        workspace(B, 'beta', [{ id: 'b1', name: 'three' }])
      ],
      runtimes: { [A]: runtime(A, [{ id: 'a1', status: 'running' }, { id: 'a2', status: 'idle' }]), [B]: runtime(B, [{ id: 'b1', status: 'running' }]) },
      unread: new Set(['a2'])
    }))
    expect(result.ticker.map(item => item.agentId)).toEqual(['a1', 'a2', 'b1'])
    expect(result.ticker.map(item => item.title)).toEqual(['one', 'two', 'three'])
    expect(result.avatars.map(avatar => avatar.agentId)).toEqual(['a1', 'a2', 'b1'])
  })

  it('builds the step from the reported tool and target', () => {
    const result = sessionActivity(input({
      workspaces: [workspace(A, 'alpha', [{ id: 'a1', name: 'fix-auth' }])],
      runtimes: { [A]: runtime(A, [{ id: 'a1', status: 'running' }]) },
      activity: { a1: { tool: 'bash', target: 'npm test -- auth' } }
    }))
    expect(result.ticker[0]).toMatchObject({ step: 'Bash npm test -- auth', status: 'running' })
    expect(result.avatars[0]).toMatchObject({ code: 'FA', color: projectColor(A), status: 'running' })
  })

  it('shows "working" before the first tool call', () => {
    const result = sessionActivity(input({
      workspaces: [workspace(A, 'alpha', [{ id: 'a1', name: 'one' }])],
      runtimes: { [A]: runtime(A, [{ id: 'a1', status: 'spawning' }]) }
    }))
    expect(result.ticker[0].step).toBe('working')
  })

  it('lets waiting beat running and labels the prompt kind', () => {
    const result = sessionActivity(input({
      workspaces: [workspace(A, 'alpha', [{ id: 'a1', name: 'one' }, { id: 'a2', name: 'two' }])],
      runtimes: { [A]: runtime(A, [{ id: 'a1', status: 'running' }, { id: 'a2', status: 'running' }]) },
      needsInput: { [A]: ['a1', 'a2'] },
      activity: { a1: { waiting: 'approval' }, a2: { waiting: 'input' } }
    }))
    expect(result.ticker[0]).toMatchObject({ status: 'waiting', step: 'waiting for approval' })
    expect(result.ticker[1]).toMatchObject({ status: 'waiting', step: 'waiting for input' })
  })

  it('includes an idle session only while it is unread-finished', () => {
    const base = input({
      workspaces: [workspace(A, 'alpha', [{ id: 'a1', name: 'one' }])],
      runtimes: { [A]: runtime(A, [{ id: 'a1', status: 'idle' }]) }
    })
    expect(sessionActivity(base).ticker).toEqual([])
    const unread = sessionActivity({ ...base, unread: new Set(['a1']) })
    expect(unread.ticker[0]).toMatchObject({ status: 'done', step: 'finished' })
    expect(unread.avatars[0].status).toBe('done')
  })

  it('includes sessions of a project that is not the current room', () => {
    const result = sessionActivity(input({
      workspaces: [workspace(A, 'alpha', [{ id: 'a1', name: 'one' }]), workspace(B, 'beta', [{ id: 'b1', name: 'two' }])],
      runtimes: { [A]: runtime(A, [{ id: 'a1', status: 'idle' }]), [B]: runtime(B, [{ id: 'b1', status: 'running' }]) }
    }))
    expect(result.ticker.map(item => item.projectPath)).toEqual([B])
  })

  it('excludes idle sessions of a project that is not mounted, and draft sessions', () => {
    const result = sessionActivity(input({
      workspaces: [
        workspace(A, 'alpha', [{ id: 'a1', name: 'one' }, { id: DRAFT_SESSION_ID, name: 'New session' }]),
        workspace(B, 'beta', [{ id: 'b1', name: 'two' }])
      ],
      runtimes: { [A]: runtime(A, [{ id: 'a1', status: 'running' }, { id: DRAFT_SESSION_ID, status: 'running' }]) }
    }))
    expect(result.ticker.map(item => item.agentId)).toEqual(['a1'])
  })

  it('keeps the unread avatar of a project that was unmounted after finishing', () => {
    const result = sessionActivity(input({
      workspaces: [workspace(B, 'beta', [{ id: 'b1', name: 'two' }])],
      runtimes: {},
      unread: new Set(['b1'])
    }))
    expect(result.ticker[0]).toMatchObject({ agentId: 'b1', status: 'done', step: 'finished' })
    expect(result.avatars[0]).toMatchObject({ agentId: 'b1', status: 'done', projectName: 'beta' })
  })

  it('caps the avatars at 8 and reports the overflow', () => {
    const sessions = Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, name: `session-${i}` }))
    const result = sessionActivity(input({
      workspaces: [workspace(A, 'alpha', sessions)],
      runtimes: { [A]: runtime(A, sessions.map((s, i) => ({ id: s.id, status: i === 0 ? 'idle' as const : 'running' as const }))) },
      unread: new Set(['s0'])
    }))
    expect(result.avatars).toHaveLength(SHELF_AVATAR_CAP)
    expect(result.overflow).toBe(2)
    expect(result.ticker).toHaveLength(10)
  })

  it('passes the reported context progress to the avatar ring', () => {
    const result = sessionActivity(input({
      workspaces: [workspace(A, 'alpha', [{ id: 'a1', name: 'one' }])],
      runtimes: { [A]: runtime(A, [{ id: 'a1', status: 'running' }]) },
      activity: { a1: { progress: 62 } }
    }))
    expect(result.avatars[0].progress).toBe(62)
  })
})
