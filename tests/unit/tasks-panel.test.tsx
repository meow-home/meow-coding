// @vitest-environment jsdom
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import TasksPanel, { type TasksPanelSession } from '../../src/renderer/src/components/processes/TasksPanel'
import { resetSubagents, upsertSubagent } from '../../src/renderer/src/components/chat/subagentStore'
import type { MonitorInfo } from '@shared/types'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  resetSubagents()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
})

const sessions: TasksPanelSession[] = [
  {
    id: 'sess-active', name: 'Fix delegation wake', cwd: 'E:\\repo', mode: 'build', model: 'sonnet',
    status: 'running', alert: 'normal', exitCode: null, lastOutputAt: Date.now(), background: false
  },
  {
    id: 'sess-bg', name: 'Browser bridge docs', cwd: 'E:\\repo', mode: 'build', model: 'sonnet',
    status: 'running', alert: 'normal', exitCode: null, lastOutputAt: Date.now(), background: true
  },
  {
    id: 'sess-done', name: 'MCP config draft', cwd: 'E:\\repo', mode: 'plan',
    status: 'stopped', alert: 'normal', exitCode: 0, lastOutputAt: Date.now(), background: true
  }
]

const shells = [
  { id: 'proc-1', command: 'npm test', cwd: 'E:\\repo', startedAt: Date.now() - 134_000, status: 'running' as const, exitCode: null }
]

const monitors: MonitorInfo[] = [
  {
    id: 'mon-1', kind: 'delegation', label: 'wake test 3', targetId: 'sess-bg', until: 'sub-session reports back',
    status: 'watching', startedAt: Date.now() - 42_000, sessionId: 'sess-active'
  }
]

const api = {
  backgroundProcsList: vi.fn(async () => shells),
  monitorsList: vi.fn(async () => monitors),
  tasksHistory: vi.fn(async () => []),
  backgroundProcSubscribe: vi.fn(async () => ({ backlog: 'output of shell', status: 'running', exitCode: null })),
  backgroundProcUnsubscribe: vi.fn(async () => {}),
  backgroundProcKill: vi.fn(async () => {}),
  monitorsCancel: vi.fn(async () => {}),
  subagentCancel: vi.fn(async () => true),
  listChatMessages: vi.fn(async () => []),
  onBackgroundProcData: vi.fn(() => () => {})
}

async function render(overrides: Partial<Parameters<typeof TasksPanel>[0]> = {}) {
  ;(window as unknown as { api: unknown }).api = api
  const props = {
    agentId: 'sess-active',
    sessions,
    onOpenSession: vi.fn(),
    onStopSession: vi.fn(),
    onRemoveSession: vi.fn(),
    onOpenSubagent: vi.fn(),
    ...overrides
  }
  await act(async () => { root.render(createElement(TasksPanel, props)) })
  return props
}

const rowEls = (): HTMLElement[] => [...container.querySelectorAll<HTMLElement>('.tcard-row')]
const rowTexts = (): string[] => rowEls().map(row => row.textContent ?? '')
const byText = (text: string): HTMLElement =>
  [...container.querySelectorAll<HTMLElement>('.tasks-act, .tcard-link')].find(b => b.textContent?.includes(text))!

describe('TasksPanel', () => {
  it('lists the running tasks flat and folds finished ones into a Done group', async () => {
    await render()
    expect(container.querySelector('.tasks-group-label')?.textContent).toBe('Running')
    expect(container.querySelector('.tasks-group-count')?.textContent).toBe('3')
    // Background session, shell, watch — the session the pane belongs to is not a row.
    expect(rowTexts()).toHaveLength(3)
    expect(rowTexts()[0]).toContain('Browser bridge docs')
    expect(rowTexts()[1]).toContain('npm test')
    expect(rowTexts()[2]).toContain('wake test 3')
    expect(rowTexts().some(t => t.includes('Fix delegation wake'))).toBe(false)
    expect(rowEls().every(row => row.getAttribute('aria-expanded') === 'false')).toBe(true)

    const done = container.querySelector<HTMLElement>('.tasks-done-toggle')!
    expect(done.textContent).toContain('Done')
    expect(done.textContent).toContain('1')
    await act(async () => done.click())
    expect(rowTexts()).toHaveLength(4)
    expect(rowTexts()[3]).toContain('MCP config draft')
  })

  it('expands a shell row in place and streams its output', async () => {
    await render()
    const shellRow = rowEls()[1]
    await act(async () => shellRow.click())
    expect(shellRow.getAttribute('aria-expanded')).toBe('true')
    expect(api.backgroundProcSubscribe).toHaveBeenCalledWith('proc-1')
    expect(container.querySelector('.tasks-output')?.textContent).toBe('output of shell')

    await act(async () => byText('Kill process').click())
    expect(api.backgroundProcKill).toHaveBeenCalledWith('proc-1')
  })

  it('opens a background session, stops it, and confirms a delete', async () => {
    const props = await render()
    await act(async () => rowEls()[0].click())

    await act(async () => byText('Open session').click())
    expect(props.onOpenSession).toHaveBeenCalledWith('sess-bg')
    await act(async () => byText('Stop').click())
    expect(props.onStopSession).toHaveBeenCalledWith('sess-bg')

    await act(async () => byText('Delete').click())
    expect(document.body.textContent).toContain('Delete session "Browser bridge docs"')
    const confirm = [...document.querySelectorAll<HTMLElement>('.dialog-footer .btn')].find(b => b.textContent === 'Delete')
    await act(async () => confirm!.click())
    expect(props.onRemoveSession).toHaveBeenCalledWith('sess-bg')
  })

  it('stops a watching monitor and opens its delegation session', async () => {
    const props = await render()
    await act(async () => rowEls()[2].click())
    const stopWatching = byText('Stop watching')
    expect(stopWatching.classList.contains('stop')).toBe(true)
    await act(async () => stopWatching.click())
    expect(api.monitorsCancel).toHaveBeenCalledWith('mon-1')
    await act(async () => byText('Open session').click())
    expect(props.onOpenSession).toHaveBeenCalledWith('sess-bg')
  })

  it('stops a live task from its collapsed card', async () => {
    const props = await render()
    const stops = [...container.querySelectorAll<HTMLElement>('.tcard-stop')]
    // The stopped session is in the folded Done group and has no stop icon.
    expect(stops).toHaveLength(3)
    await act(async () => stops[0].click())
    expect(props.onStopSession).toHaveBeenCalledWith('sess-bg')
    expect(rowEls()[0].getAttribute('aria-expanded')).toBe('false')
    await act(async () => stops[1].click())
    expect(api.backgroundProcKill).toHaveBeenCalledWith('proc-1')
    await act(async () => stops[2].click())
    expect(api.monitorsCancel).toHaveBeenCalledWith('mon-1')
  })

  it('lists a sub-agent as a task with its facts and a transcript link', async () => {
    const item = {
      taskId: 'task-1', agentId: 'sess-active', description: 'Backend API', model: 'sonnet',
      background: true, state: 'running' as const, tools: ['bash'], startedAt: Date.now() - 60_000,
      steps: [{ id: 'call-1', name: 'bash', detail: 'npm test', startedAt: Date.now() - 20_000 }]
    }
    upsertSubagent(item)
    const props = await render()

    expect(rowTexts()[0]).toContain('Backend API')
    await act(async () => rowEls()[0].click())
    const body = container.querySelector('.tcard-body')!
    expect(body.querySelector('.tasks-meta-line')?.textContent).toContain('sonnet')
    // The newest steps preview the run; the full transcript lives in the pane.
    expect(body.querySelectorAll('.tasks-step')).toHaveLength(1)
    expect(body.querySelector('.tasks-step.live')?.textContent).toContain('npm test')

    await act(async () => byText('View transcript').click())
    expect(props.onOpenSubagent).toHaveBeenCalledWith(expect.objectContaining({ taskId: 'task-1' }))

    await act(async () => container.querySelector<HTMLElement>('.tcard-stop')!.click())
    expect(api.subagentCancel).toHaveBeenCalledWith('sess-active', 'task-1')
  })

  it('does not offer a stop for a foreground sub-agent', async () => {
    upsertSubagent({
      taskId: 'task-2', agentId: 'sess-active', description: 'Audit', state: 'running',
      tools: [], startedAt: Date.now()
    })
    await render()
    const card = rowEls()[0].closest('.tcard')!
    expect(card.querySelector('.tcard-stop')).toBeNull()
  })

  it('expands the row a focus request points at', async () => {
    await render({ focus: { monitorId: 'mon-1', seq: 1 } })
    expect(rowEls()[2].getAttribute('aria-expanded')).toBe('true')
  })

  it('expands the sub-agent a focus request points at', async () => {
    upsertSubagent({
      taskId: 'task-1', agentId: 'sess-active', description: 'Backend API', state: 'running',
      tools: [], startedAt: Date.now()
    })
    await render({ focus: { subagentId: 'task-1', seq: 1 } })
    expect(rowEls()[0].getAttribute('aria-expanded')).toBe('true')
  })

  it('lists a stored shell after the app forgot the process', async () => {
    api.backgroundProcsList.mockResolvedValue([])
    api.monitorsList.mockResolvedValue([])
    api.tasksHistory.mockResolvedValue([
      {
        id: 'old-shell', kind: 'shell', label: 'bash · node render.mjs', status: 'exited',
        startedAt: Date.now() - 600_000, endedAt: Date.now() - 540_000,
        detail: { command: 'node render.mjs', cwd: '/repo', exitCode: 0 }
      }
    ])
    await render({ sessions: [] })

    const done = container.querySelector<HTMLElement>('.tasks-done-toggle')!
    expect(done.textContent).toContain('1')
    act(() => done.click())
    expect(rowTexts().some(t => t.includes('node render.mjs'))).toBe(true)
    act(() => rowEls()[0].click())
    expect(container.textContent).toContain('Commandnode render.mjs')
    expect(container.textContent).toContain('Exit0')
  })

  it('stops the clock of a finished task', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    try {
      const at = Date.now()
      api.backgroundProcsList.mockResolvedValue([
        { id: 'done-1', command: 'cd "E:/repo" && npm test', cwd: 'E:/repo', startedAt: at - 90_000, endedAt: at - 30_000, status: 'exited', exitCode: 0 }
      ] as never)
      api.monitorsList.mockResolvedValue([])
      api.tasksHistory.mockResolvedValue([
        { id: 'lost', kind: 'shell', label: 'bash · npm run dev', status: 'running', startedAt: at - 600_000, detail: { command: 'npm run dev' } }
      ] as never)
      await render({ sessions: [] })
      act(() => container.querySelector<HTMLElement>('.tasks-done-toggle')!.click())
      const times = (): string[] => [...container.querySelectorAll('.tcard-time')].map(el => el.textContent ?? '')
      const before = times()
      expect(before[0]).toContain('1')
      expect(before[1]).toBe('—')
      expect(rowTexts()[0]).toContain('bash · npm test')
      await act(async () => { await vi.advanceTimersByTimeAsync(125_000) })
      expect(times()).toEqual(before)
      act(() => rowEls()[0].click())
      expect(container.querySelector('.tasks-live')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('has no toolbar or header of its own', async () => {
    await render()
    expect(container.querySelector('.tasks-count')).toBeNull()
    expect(container.querySelector('.panel-head')).toBeNull()
    expect(container.querySelector('[aria-label="Maximize"]')).toBeNull()
  })

  it('shows an empty state when there is nothing to list', async () => {
    api.backgroundProcsList.mockResolvedValue([])
    api.monitorsList.mockResolvedValue([])
    api.tasksHistory.mockResolvedValue([])
    await render({ sessions: [] })
    expect(container.textContent).toContain('Nothing runs in the background')
  })
})
