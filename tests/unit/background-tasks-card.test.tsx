// @vitest-environment jsdom
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MonitorInfo } from '@shared/types'
import BackgroundTasksCard from '../../src/renderer/src/components/chat/BackgroundTasksCard'
import { resetSubagents, upsertSubagent } from '../../src/renderer/src/components/chat/subagentStore'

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
})

const started = Date.now() - 42_000

const MONITORS: MonitorInfo[] = [
  {
    id: 'm1', kind: 'shell', label: 'npm run dev', targetId: 'bg1', until: '/READY/',
    status: 'watching', startedAt: started, sessionId: 'sess-1234'
  },
  {
    id: 'del-1', kind: 'delegation', label: 'review the diff', targetId: 'del-1', until: 'delegation finishes',
    status: 'resolved', reason: 'succeeded', detail: 'completed', startedAt: started, resolvedAt: started + 1000,
    sessionId: 'sess-1234'
  }
]

async function render(monitors: MonitorInfo[]) {
  const cancel = vi.fn(async () => {})
  const subagentCancel = vi.fn(async () => true)
  const onOpenPane = vi.fn()
  ;(window as unknown as { api: unknown }).api = {
    monitorsList: vi.fn(async () => monitors),
    monitorsCancel: cancel,
    subagentCancel,
    onMonitorsChanged: () => () => {}
  }
  await act(async () => { root.render(createElement(BackgroundTasksCard, { agentId: 'a1', onOpenPane })) })
  return { cancel, subagentCancel, onOpenPane }
}

describe('BackgroundTasksCard', () => {
  it('renders nothing without tasks', async () => {
    await render([])
    expect(container.querySelector('.chat-tasks')).toBeNull()
  })

  it('disappears as soon as the last task resolves', async () => {
    await render(MONITORS.filter(m => m.status === 'resolved'))
    expect(container.querySelector('.chat-tasks')).toBeNull()
  })

  it('lists the running tasks flat, with a done count', async () => {
    await render(MONITORS)
    const rows = [...container.querySelectorAll('.chat-tasks-row')]
    expect(rows).toHaveLength(1)
    expect(rows[0].querySelector('.chat-tasks-label')?.textContent).toBe('npm run dev')
    expect(rows[0].querySelector('.chat-tasks-time')?.textContent).toBe('42s')
    expect(container.querySelector('.chat-tasks-head')?.textContent).toContain('Running')
    expect(container.querySelector('.chat-tasks-done')?.textContent).toContain('Done')
    expect(container.querySelector('.chat-tasks-done')?.textContent).toContain('1')
  })

  it('lists a running sub-agent and opens its row', async () => {
    upsertSubagent({
      taskId: 'task-1', agentId: 'a1', description: 'Backend API', state: 'running',
      tools: [], startedAt: started
    })
    const { onOpenPane } = await render([])
    const row = container.querySelector<HTMLElement>('.chat-tasks-row')!
    expect(row.querySelector('.chat-tasks-label')?.textContent).toBe('Backend API')
    act(() => row.click())
    expect(onOpenPane).toHaveBeenCalledWith(undefined, 'task-1')
  })

  it('opens the pane with the watch a row belongs to', async () => {
    const { onOpenPane } = await render(MONITORS)
    act(() => container.querySelectorAll<HTMLElement>('.chat-tasks-row')[0].click())
    expect(onOpenPane).toHaveBeenLastCalledWith('m1', undefined)
  })

  it('stops one watch without opening the pane', async () => {
    const { cancel, onOpenPane } = await render(MONITORS)
    act(() => container.querySelector<HTMLElement>('.chat-tasks-stop')!.click())
    expect(cancel).toHaveBeenCalledWith('m1')
    expect(onOpenPane).not.toHaveBeenCalled()
  })

  it('stops every running task from the header', async () => {
    upsertSubagent({
      taskId: 'task-1', agentId: 'a1', description: 'Backend API', background: true,
      state: 'running', tools: [], startedAt: started
    })
    const { cancel, subagentCancel } = await render(MONITORS)
    act(() => container.querySelector<HTMLElement>('.chat-tasks-stopall')!.click())
    expect(cancel).toHaveBeenCalledWith('m1')
    expect(subagentCancel).toHaveBeenCalledWith('a1', 'task-1')
  })
})
