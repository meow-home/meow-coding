// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DRAFT_SESSION_ID, type WorkspaceSummary } from '@shared/types'
import SessionTitle from '../../src/renderer/src/components/SessionTitle'
import Sidebar from '../../src/renderer/src/components/Sidebar'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../../src/renderer/src/components/remote/RemoteButton', () => ({ default: () => null }))

let root: Root
let container: HTMLDivElement
const writeText = vi.fn(async () => {})

const copyItem = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.menu-item'))
  .find(b => b.textContent === 'Copy session ID')

function openMenu(selector: string): void {
  act(() => { container.querySelector<HTMLButtonElement>(selector)!.click() })
}

function renderTitle(agentId: string): void {
  act(() => {
    root.render(createElement(SessionTitle, {
      agentId, name: 'Fix login', state: { id: agentId, status: 'idle', exitCode: null } as never,
      onFork: vi.fn(), onRemove: vi.fn(), onOpenRemoteSettings: vi.fn()
    }))
  })
  openMenu('[title="Session menu"]')
}

describe('Copy session ID', () => {
  beforeEach(() => {
    localStorage.clear()
    writeText.mockClear()
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })
  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('copies the active session id from the title menu and closes it', () => {
    renderTitle('session-1')
    act(() => copyItem()!.click())
    expect(writeText).toHaveBeenCalledExactlyOnceWith('session-1')
    expect(copyItem()).toBeUndefined()
  })

  it('is hidden for a draft, which has no session id yet', () => {
    renderTitle(DRAFT_SESSION_ID)
    expect(document.querySelector('.menu-item.danger')).not.toBeNull()
    expect(copyItem()).toBeUndefined()
  })

  it('copies the id of the sidebar row without selecting that session', () => {
    localStorage.setItem('meow.sidebar.expanded', JSON.stringify({ '/p': true }))
    const onSelectSession = vi.fn()
    const workspace = {
      projectPath: '/p', name: 'p', sessions: [{ id: 'session-2', name: 'Other' }]
    } as unknown as WorkspaceSummary
    act(() => {
      root.render(createElement(Sidebar, {
        workspaces: [workspace], needsInput: {}, activePath: '/p', runtimes: {}, activeSessionByPath: {},
        onOpen: vi.fn(), onRemove: vi.fn(), onRefresh: vi.fn(), onOpenSettings: vi.fn(), onOpenGit: vi.fn(),
        onNewSession: vi.fn(), onSelectSession, onRenameSession: vi.fn(), onDeleteSession: vi.fn(), onStopSession: vi.fn(), onForkSession: vi.fn()
      }))
    })
    openMenu('.session-menu [title="Session menu"]')
    act(() => copyItem()!.click())
    expect(writeText).toHaveBeenCalledExactlyOnceWith('session-2')
    expect(onSelectSession).not.toHaveBeenCalled()
  })
})
