// @vitest-environment jsdom
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BackgroundProcInfo, MonitorInfo } from '@shared/types'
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

async function render(monitors: MonitorInfo[], shells: BackgroundProcInfo[] = []) {
  const onOpenPane = vi.fn()
  ;(window as unknown as { api: unknown }).api = {
    monitorsList: vi.fn(async () => monitors),
    backgroundProcsList: vi.fn(async () => shells),
    onMonitorsChanged: () => () => {}
  }
  await act(async () => { root.render(createElement(BackgroundTasksCard, { agentId: 'a1', onOpenPane })) })
  return { onOpenPane }
}

const SHELLS: BackgroundProcInfo[] = [
  {
    id: 'bg1', command: 'cd /repo && node render.mjs films/a | tail -25', cwd: '/repo',
    startedAt: started, status: 'running', exitCode: null
  },
  {
    id: 'bg0', command: 'npm run build', cwd: '/repo',
    startedAt: started, status: 'exited', exitCode: 0
  }
]

describe('BackgroundTasksCard', () => {
  it('renders nothing without tasks', async () => {
    await render([])
    expect(container.querySelector('.chat-tasks')).toBeNull()
  })

  it('disappears as soon as the last task resolves', async () => {
    await render(MONITORS.filter(m => m.status === 'resolved'))
    expect(container.querySelector('.chat-tasks')).toBeNull()
  })

  it('shows one card with the number of running tasks, and no rows', async () => {
    upsertSubagent({
      taskId: 'task-1', agentId: 'a1', description: 'Backend API', state: 'running',
      tools: [], startedAt: started
    })
    await render(MONITORS, SHELLS)
    expect(container.querySelectorAll('.chat-tasks')).toHaveLength(1)
    expect(container.querySelector('.chat-tasks-label')?.textContent).toBe('3 background tasks running')
    expect(container.querySelectorAll('button')).toHaveLength(1)
    expect(container.textContent).not.toContain('Backend API')
  })

  it('uses the singular for one task', async () => {
    await render(MONITORS)
    expect(container.querySelector('.chat-tasks-label')?.textContent).toBe('1 background task running')
  })

  it('does not count finished shells', async () => {
    await render([], [SHELLS[1]])
    expect(container.querySelector('.chat-tasks')).toBeNull()
  })

  it('opens the Tasks pane without focusing a task', async () => {
    const { onOpenPane } = await render([], SHELLS)
    act(() => container.querySelector<HTMLElement>('.chat-tasks')!.click())
    expect(onOpenPane).toHaveBeenCalledTimes(1)
    expect(onOpenPane).toHaveBeenCalledWith()
  })
})
