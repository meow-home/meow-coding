import { describe, expect, it } from 'vitest'
import type { AgentState, WorkspaceRuntime, WorkspaceSummary } from '../../src/shared/types'
import { DRAFT_SESSION_ID } from '../../src/shared/types'
import { projectColor } from '../../src/renderer/src/shell/project-color'
import { paletteItems, type PaletteInput } from '../../src/renderer/src/shell/palette-items'

const A = 'E:/work/alpha'
const B = 'E:/work/beta'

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

function input(overrides: Partial<PaletteInput> = {}): PaletteInput {
  return {
    workspaces: [],
    runtimes: {},
    needsInput: {},
    unread: new Set(),
    activePath: null,
    sessionReady: false,
    layout: 'classic',
    mod: 'Ctrl',
    ...overrides
  }
}

describe('sessions section', () => {
  it('lists every non-draft session with its project, status and color', () => {
    const sections = paletteItems(input({
      workspaces: [
        workspace(A, 'alpha', [{ id: 'a1', name: 'fix-auth' }, { id: DRAFT_SESSION_ID, name: 'New session' }]),
        workspace(B, 'beta', [{ id: 'b1', name: 'docs-pass' }])
      ],
      runtimes: { [A]: runtime(A, [{ id: 'a1', status: 'running' }]), [B]: runtime(B, [{ id: 'b1', status: 'idle' }]) }
    }), '')
    const sessions = sections.find(section => section.id === 'sessions')!
    expect(sessions.label).toBe('Sessions')
    expect(sessions.items.map(item => item.agentId)).toEqual(['a1', 'b1'])
    expect(sessions.items[0]).toMatchObject({
      title: 'fix-auth',
      detail: 'alpha · running',
      status: 'running',
      color: projectColor(A)
    })
    expect(sessions.items[1]).toMatchObject({ status: 'idle', detail: 'beta · idle' })
  })

  it('orders live sessions first (waiting, then running), then finished, then idle', () => {
    const sections = paletteItems(input({
      workspaces: [
        workspace(A, 'alpha', [{ id: 'a-idle', name: 'one' }, { id: 'a-run', name: 'two' }]),
        workspace(B, 'beta', [{ id: 'b-wait', name: 'three' }, { id: 'b-done', name: 'four' }])
      ],
      runtimes: {
        [A]: runtime(A, [{ id: 'a-idle', status: 'idle' }, { id: 'a-run', status: 'running' }]),
        [B]: runtime(B, [{ id: 'b-wait', status: 'running' }, { id: 'b-done', status: 'idle' }])
      },
      needsInput: { [B]: ['b-wait'] },
      unread: new Set(['b-done'])
    }), '')
    const sessions = sections.find(section => section.id === 'sessions')!
    expect(sessions.items.map(item => item.agentId)).toEqual(['b-wait', 'a-run', 'b-done', 'a-idle'])
  })

  it('matches the title or the project name, case-insensitively', () => {
    const base = input({
      workspaces: [
        workspace(A, 'Alpha', [{ id: 'a1', name: 'fix-auth' }]),
        workspace(B, 'beta', [{ id: 'b1', name: 'docs-pass' }])
      ],
      runtimes: {}
    })
    const byTitle = paletteItems(base, 'AUTH').find(section => section.id === 'sessions')!
    expect(byTitle.items.map(item => item.agentId)).toEqual(['a1'])
    const byProject = paletteItems(base, 'bet').find(section => section.id === 'sessions')!
    expect(byProject.items.map(item => item.agentId)).toEqual(['b1'])
    expect(paletteItems(base, 'zzz')).toEqual([])
  })

  it('drops a section with no match but keeps the others', () => {
    const sections = paletteItems(input({
      workspaces: [workspace(A, 'alpha', [{ id: 'a1', name: 'fix-auth' }])],
      activePath: A,
      sessionReady: true
    }), 'settings')
    expect(sections.map(section => section.id)).toEqual(['actions'])
    expect(sections[0].items.map(item => item.action)).toEqual(['settings'])
  })
})

describe('actions section', () => {
  it('omits project/session actions when there is no active project or session', () => {
    const actions = paletteItems(input(), '').find(section => section.id === 'actions')!
    expect(actions.items.map(item => item.action)).toEqual(['settings', 'toggle-theme', 'switch-layout'])
  })

  it('lists the room and session actions in order with their shortcuts', () => {
    const actions = paletteItems(input({ activePath: A, sessionReady: true, mod: 'Ctrl' }), '')
      .find(section => section.id === 'actions')!
    expect(actions.items.map(item => item.action)).toEqual([
      'new-session', 'open-terminal', 'open-browser', 'review-changes', 'open-files',
      'settings', 'toggle-theme', 'switch-layout'
    ])
    expect(actions.items.find(item => item.action === 'open-terminal')?.shortcut).toBe('Ctrl+`')
    expect(actions.items.find(item => item.action === 'open-browser')?.shortcut).toBe('Ctrl+Shift+B')
  })

  it('labels the layout switch with the target layout', () => {
    const classic = paletteItems(input({ layout: 'classic' }), '').find(section => section.id === 'actions')!
    expect(classic.items.find(item => item.action === 'switch-layout')?.title).toBe('Switch to Shell layout')
    const shell = paletteItems(input({ layout: 'shell' }), '').find(section => section.id === 'actions')!
    expect(shell.items.find(item => item.action === 'switch-layout')?.title).toBe('Switch to Classic layout')
  })

  it('keeps the session actions out while the room shows a draft', () => {
    const actions = paletteItems(input({ activePath: A, sessionReady: false }), '')
      .find(section => section.id === 'actions')!
    expect(actions.items.map(item => item.action)).not.toContain('open-terminal')
    expect(actions.items.map(item => item.action)).toContain('new-session')
  })
})

describe('rooms section', () => {
  it('lists every workspace and marks the current one', () => {
    const rooms = paletteItems(input({
      workspaces: [workspace(A, 'alpha', []), workspace(B, 'beta', [])],
      activePath: B
    }), '').find(section => section.id === 'rooms')!
    expect(rooms.items.map(item => item.projectPath)).toEqual([A, B])
    expect(rooms.items.map(item => item.current)).toEqual([false, true])
    expect(rooms.items[1]).toMatchObject({ title: 'beta', color: projectColor(B) })
  })
})

describe('section filter', () => {
  it('builds only the requested section (the shelf overflow opens Sessions)', () => {
    const sections = paletteItems(input({
      workspaces: [workspace(A, 'alpha', [{ id: 'a1', name: 'fix-auth' }])],
      activePath: A,
      sessionReady: true,
      section: 'sessions'
    }), '')
    expect(sections.map(section => section.id)).toEqual(['sessions'])
    expect(sections[0].items[0].agentId).toBe('a1')
  })

  it('returns no sections when the filtered section has no match', () => {
    expect(paletteItems(input({
      workspaces: [workspace(A, 'alpha', [{ id: 'a1', name: 'fix-auth' }])],
      section: 'sessions'
    }), 'zzz')).toEqual([])
  })
})
