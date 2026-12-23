// @vitest-environment jsdom
import { createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TerminalInfo } from '@shared/types'
import type { BrowserTabInfo } from '@shared/browser-types'
import type { SubagentOverlayItem } from '../../src/renderer/src/components/chat/SubagentOverlay'
import { resetSubagents, upsertSubagent } from '../../src/renderer/src/components/chat/subagentStore'
import WorkspacePane from '../../src/renderer/src/components/pane/WorkspacePane'
import {
  EMPTY_PANE, closeTabs, openTab, reconcile, setOpen, type PaneState
} from '../../src/renderer/src/components/pane/pane-tabs'
import { setBuffer, type FileBuffers } from '../../src/renderer/src/components/pane/file-buffers'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('@uiw/react-codemirror', () => ({
  default: ({ value, onChange }: { value: string; onChange?: (v: string) => void }) =>
    createElement('textarea', {
      className: 'cm-stub',
      value,
      onChange: (e: { target: { value: string } }) => onChange?.(e.target.value)
    })
}))
vi.mock('../../src/renderer/src/components/files/FilesTree', () => ({
  default: ({ onOpenFile, onOpenFilePermanent }: { onOpenFile: (p: string) => void; onOpenFilePermanent: (p: string) => void }) =>
    createElement('div', { className: 'tree-stub' },
      createElement('button', { className: 'tree-a', onClick: () => onOpenFile('/p/a.ts') }),
      createElement('button', { className: 'tree-b', onClick: () => onOpenFile('/p/b.ts') }),
      createElement('button', { className: 'tree-b-double', onClick: () => onOpenFilePermanent('/p/b.ts') }))
}))
vi.mock('../../src/renderer/src/components/terminal/TerminalView', () => ({
  default: ({ terminalId }: { terminalId: string }) => createElement('div', { className: 'terminal-view-stub' }, terminalId)
}))

const term = (id: string, status: TerminalInfo['status'] = 'running'): TerminalInfo => ({
  id, agentId: 'a1', title: `Terminal ${id}`, cwd: '/p', status, createdAt: 1
})

class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver

const page = (id: number): BrowserTabInfo => ({
  id, agentId: 'a1', url: `https://example.com/${id}`, title: `Page ${id}`, loading: false,
  canGoBack: false, canGoForward: false, crashed: false, control: 'idle'
})

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  resetSubagents()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  localStorage.clear()
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      getFileContent: vi.fn().mockResolvedValue({ content: 'disk' }),
      saveFileContent: vi.fn().mockResolvedValue({ ok: true }),
      showFileInFolder: vi.fn(),
      openFileInEditor: vi.fn(),
      gitGetStatusDetail: vi.fn().mockResolvedValue(null),
      browserPanelAttach: vi.fn().mockResolvedValue(undefined),
      browserPanelDetach: vi.fn().mockResolvedValue(undefined),
      browserPanelSetBounds: vi.fn().mockResolvedValue(undefined),
      browserTabActivate: vi.fn().mockResolvedValue(undefined),
      browserTabHistory: vi.fn().mockResolvedValue(undefined),
      browserTabNavigate: vi.fn().mockResolvedValue(undefined),
      browserOpenExternal: vi.fn().mockResolvedValue(undefined),
      onBrowserShortcut: vi.fn(() => () => {}),
      terminalRename: vi.fn().mockResolvedValue(undefined),
      terminalRestart: vi.fn().mockResolvedValue(undefined),
      terminalKill: vi.fn().mockResolvedValue(undefined),
      getSubagentTranscript: vi.fn().mockResolvedValue(null),
      listSubagents: vi.fn().mockResolvedValue([]),
      tasksHistory: vi.fn().mockResolvedValue([])
    }
  })
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

// Mirrors App: one PaneState per session, terminals reconciled from main's list.
function Harness({ initial, terminals, onCloseTabs, onNew, stripHost, browserTabs = [] }: {
  initial: Record<string, PaneState>
  terminals: Record<string, TerminalInfo[]>
  browserTabs?: BrowserTabInfo[]
  onCloseTabs?: (keys: string[]) => void
  onNew?: (kind: string) => void
  stripHost?: HTMLElement | null
}) {
  const [panes, setPanes] = useState(initial)
  const [buffers, setBuffers] = useState<FileBuffers>({})
  const [session, setSession] = useState('a1')
  const state = panes[session] ?? EMPTY_PANE
  return createElement('div', null,
    createElement('button', { id: 'toggle', onClick: () => setPanes(p => ({ ...p, [session]: setOpen(state, !state.open) })) }),
    createElement('button', { id: 'switch', onClick: () => setSession(s => (s === 'a1' ? 'a2' : 'a1')) }),
    state.open && createElement(WorkspacePane, {
      key: session,
      agentId: session,
      projectPath: '/p',
      state,
      onChange: (update: (s: PaneState) => PaneState) => setPanes(p => ({ ...p, [session]: update(p[session] ?? EMPTY_PANE) })),
      maximized: false,
      terminals: terminals[session] ?? [],
      browserTabs,
      tasks: createElement('div', { className: 'tasks-stub' }, 'tasks body'),
      fileBuffers: buffers['/p'] ?? {},
      onBufferChange: (path: string, buffer: { content: string; saved: string }) =>
        setBuffers(prev => setBuffer(prev, '/p', path, buffer.content, buffer.saved)),
      error: null,
      onDismissError: vi.fn(),
      onError: vi.fn(),
      onNew: onNew ?? vi.fn(),
      onCloseTabs: (keys: string[]) => {
        onCloseTabs?.(keys)
        setPanes(p => ({ ...p, [session]: closeTabs(p[session] ?? EMPTY_PANE, keys) }))
      },
      onOpenBrowser: vi.fn(),
      stripHost
    })
  )
}

function paneWith(ids: string[]): PaneState {
  const state = reconcile(EMPTY_PANE, 'terminal', ids)
  return openTab(state, { kind: 'terminal', id: ids[0] })
}

const labels = () => [...container.querySelectorAll('.pane-tab-label')].map(el => el.textContent)
const click = (selector: string) => act(() => { container.querySelector<HTMLElement>(selector)!.click() })

// File and terminal bodies load on demand: the first one to render is empty until its module is in.
const bodyLoaded = () => act(async () => { await vi.dynamicImportSettled() })

describe('WorkspacePane', () => {
  it('shows one tab per terminal and the active terminal body', async () => {
    const terminals = { a1: [term('t1'), term('t2')] }
    act(() => root.render(createElement(Harness, { initial: { a1: paneWith(['t1', 't2']) }, terminals })))
    await bodyLoaded()
    expect(labels()).toEqual(['Terminal t1', 'Terminal t2'])
    expect(container.querySelector('.terminal-view-stub')?.textContent).toBe('t1')
    act(() => { container.querySelectorAll<HTMLElement>('.pane-tab')[1].click() })
    expect(container.querySelector('.terminal-view-stub')?.textContent).toBe('t2')
  })

  it('keeps the tabs while the pane is hidden and shown again', () => {
    const terminals = { a1: [term('t1'), term('t2')] }
    act(() => root.render(createElement(Harness, { initial: { a1: paneWith(['t1', 't2']) }, terminals })))
    click('#toggle')
    expect(container.querySelector('.workspace-pane')).toBeNull()
    click('#toggle')
    expect(labels()).toEqual(['Terminal t1', 'Terminal t2'])
  })

  it('shows each session its own tabs', () => {
    const terminals = { a1: [term('t1')], a2: [term('u1'), term('u2')] }
    act(() => root.render(createElement(Harness, {
      initial: { a1: paneWith(['t1']), a2: paneWith(['u1', 'u2']) },
      terminals
    })))
    expect(labels()).toEqual(['Terminal t1'])
    click('#switch')
    expect(labels()).toEqual(['Terminal u1', 'Terminal u2'])
    click('#switch')
    expect(labels()).toEqual(['Terminal t1'])
  })

  it('closes the active tab with Ctrl+W', () => {
    const onCloseTabs = vi.fn()
    act(() => root.render(createElement(Harness, {
      initial: { a1: paneWith(['t1', 't2']) }, terminals: { a1: [term('t1'), term('t2')] }, onCloseTabs
    })))
    act(() => {
      container.querySelector('.pane-body')!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'w', ctrlKey: true, bubbles: true, cancelable: true })
      )
    })
    expect(onCloseTabs).toHaveBeenCalledWith(['terminal:t1'])
  })

  it('steps tabs with Ctrl+Tab', async () => {
    act(() => root.render(createElement(Harness, {
      initial: { a1: paneWith(['t1', 't2']) }, terminals: { a1: [term('t1'), term('t2')] }
    })))
    act(() => {
      container.querySelector('.pane-body')!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', ctrlKey: true, bubbles: true, cancelable: true })
      )
    })
    await bodyLoaded()
    expect(container.querySelector('.terminal-view-stub')?.textContent).toBe('t2')
  })

  it('shows the empty state after the last tab closes', () => {
    act(() => root.render(createElement(Harness, {
      initial: { a1: paneWith(['t1']) }, terminals: { a1: [term('t1')] }
    })))
    click('.pane-tab-close')
    const items = [...container.querySelectorAll('.pane-launcher-label')].map(el => el.textContent)
    expect(items).toEqual(['Changes', 'Browser', 'Files', 'Terminal', 'Background tasks'])
    expect(container.querySelector('.workspace-pane')).not.toBeNull()
    expect(container.querySelector<HTMLElement>('.pane-toolbar')!.hidden).toBe(true)
    expect(container.querySelector<HTMLElement>('.files-side')!.hidden).toBe(true)
  })

  it('portals the tab strip and a resize edge into the title-bar host and sizes it', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    act(() => root.render(createElement(Harness, {
      initial: { a1: paneWith(['t1']) }, terminals: { a1: [term('t1')] }, stripHost: host
    })))
    expect(host.querySelector('.pane-head-titlebar .pane-tab')).not.toBeNull()
    expect(container.querySelector('.workspace-pane .pane-head')).toBeNull()
    expect(host.style.width).toMatch(/px$/)

    // Hovering either part of the resize edge lights both: the title-bar part and the pane's own.
    const titleResizer = host.querySelector<HTMLElement>('.pane-resizer-titlebar')!
    const paneResizer = container.querySelector<HTMLElement>('.workspace-pane > .pane-resizer')!
    act(() => { titleResizer.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    expect(titleResizer.classList.contains('hot')).toBe(true)
    expect(paneResizer.classList.contains('hot')).toBe(true)
    act(() => { titleResizer.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })) })
    expect(paneResizer.classList.contains('hot')).toBe(false)
    act(() => root.render(createElement(Harness, {
      initial: { a1: paneWith(['t1']) }, terminals: { a1: [term('t1')] }, stripHost: null
    })))
    expect(host.querySelector('.pane-tab')).toBeNull()
    host.remove()
  })

  it('opens each launcher entry: tabs through onNew, Files as the sidebar', () => {
    const onNew = vi.fn()
    act(() => root.render(createElement(Harness, { initial: { a1: setOpen(EMPTY_PANE, true) }, terminals: {}, onNew })))
    const item = (label: string) => [...container.querySelectorAll<HTMLButtonElement>('.pane-launcher-item')]
      .find(el => el.textContent?.includes(label))!
    expect(item('Changes').textContent).toContain('Ctrl+Shift+D')
    act(() => { item('Changes').click() })
    act(() => { item('Browser').click() })
    act(() => { item('Terminal').click() })
    act(() => { item('Background tasks').click() })
    expect(onNew.mock.calls.map(c => c[0])).toEqual(['git', 'browser', 'terminal', 'tasks'])
    act(() => { item('Files').click() })
    expect(container.querySelector<HTMLElement>('.files-side')!.hidden).toBe(false)
    act(() => { item('Files').click() })
    expect(container.querySelector<HTMLElement>('.files-side')!.hidden).toBe(true)
  })

  it('attaches the native page only while its tab is active and detaches for any other tab', async () => {
    let state = reconcile(EMPTY_PANE, 'terminal', ['t1'])
    state = reconcile(state, 'browser', [1])
    state = openTab(state, { kind: 'browser', id: 1 })
    act(() => root.render(createElement(Harness, {
      initial: { a1: state }, terminals: { a1: [term('t1')] }, browserTabs: [page(1)]
    })))
    expect(window.api.browserPanelAttach).toHaveBeenCalledTimes(1)
    expect(window.api.browserTabActivate).toHaveBeenCalledWith('a1', 1)
    expect(window.api.browserPanelDetach).not.toHaveBeenCalled()

    act(() => { container.querySelectorAll<HTMLElement>('.pane-tab')[0].click() })
    await bodyLoaded()
    expect(container.querySelector('.terminal-view-stub')?.textContent).toBe('t1')
    expect(window.api.browserPanelDetach).toHaveBeenCalledTimes(1)

    act(() => { container.querySelectorAll<HTMLElement>('.pane-tab')[1].click() })
    expect(window.api.browserPanelAttach).toHaveBeenCalledTimes(2)
  })

  it('detaches the native page when the pane is hidden', () => {
    const state = openTab(reconcile(EMPTY_PANE, 'browser', [1]), { kind: 'browser', id: 1 })
    act(() => root.render(createElement(Harness, { initial: { a1: state }, terminals: {}, browserTabs: [page(1)] })))
    expect(window.api.browserPanelAttach).toHaveBeenCalledTimes(1)
    click('#toggle')
    expect(window.api.browserPanelDetach).toHaveBeenCalledTimes(1)
  })

  it('shows the page title on the tab and an agent dot while the agent owns it', () => {
    const state = openTab(reconcile(EMPTY_PANE, 'browser', [1]), { kind: 'browser', id: 1 })
    const owned = { ...page(1), control: 'agent' as const }
    act(() => root.render(createElement(Harness, { initial: { a1: state }, terminals: {}, browserTabs: [owned] })))
    expect(labels()).toEqual(['Page 1'])
    expect(container.querySelector('.pane-tab .browser-tab-dot.agent')).not.toBeNull()
  })

  it('opens files from the sidebar: a single click previews, the next replaces, a double click keeps', async () => {
    act(() => root.render(createElement(Harness, { initial: { a1: { ...EMPTY_PANE, open: true } }, terminals: {} })))
    await act(async () => { container.querySelector<HTMLElement>('.tree-a')!.click() })
    expect(labels()).toEqual(['a.ts'])
    expect(container.querySelector('.pane-tab.preview')).not.toBeNull()
    await act(async () => { container.querySelector<HTMLElement>('.tree-b')!.click() })
    expect(labels()).toEqual(['b.ts'])
    await act(async () => { container.querySelector<HTMLElement>('.tree-b-double')!.click() })
    expect(container.querySelector('.pane-tab.preview')).toBeNull()
    await act(async () => { container.querySelector<HTMLElement>('.tree-a')!.click() })
    expect(labels()).toEqual(['b.ts', 'a.ts'])
  })

  it('keeps an unsaved edit across hiding the pane and a session switch', async () => {
    const file = openTab(EMPTY_PANE, { kind: 'file', path: '/p/a.ts' }, { permanent: true })
    act(() => root.render(createElement(Harness, { initial: { a1: file, a2: file }, terminals: {} })))
    await bodyLoaded()
    const area = () => container.querySelector<HTMLTextAreaElement>('.cm-stub')!
    expect(area().value).toBe('disk')
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area(), 'edited')
      area().dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(container.querySelector('.pane-tab.dirty')).not.toBeNull()

    click('#toggle')
    click('#toggle')
    await act(async () => {})
    expect(area().value).toBe('edited')

    click('#switch')
    await act(async () => {})
    expect(area().value).toBe('edited')
    expect(window.api.getFileContent).toHaveBeenCalledTimes(1)
  })

  it('shows the Files sidebar and its toggle only beside a file tab', async () => {
    const state = openTab(paneWith(['t1']), { kind: 'file', path: '/p/a.ts' }, { permanent: true })
    act(() => root.render(createElement(Harness, { initial: { a1: state }, terminals: { a1: [term('t1')] } })))
    await act(async () => {})
    const sidebar = () => container.querySelector<HTMLElement>('.files-side')!
    const toggle = () => container.querySelector<HTMLElement>('[aria-label="Toggle file tree"]')
    expect(sidebar().hidden).toBe(true)
    click('[aria-label="Toggle file tree"]')
    expect(sidebar().hidden).toBe(false)

    // A terminal tab is its own view: no tree beside it, and no tree toggle.
    act(() => { container.querySelector<HTMLElement>('.pane-tab[data-tab-key="terminal:t1"]')!.click() })
    expect(sidebar().hidden).toBe(true)
    expect(toggle()).toBeNull()

    act(() => { container.querySelector<HTMLElement>('.pane-tab[data-tab-key^="file:"]')!.click() })
    expect(sidebar().hidden).toBe(false)
    click('[aria-label="Toggle file tree"]')
    expect(sidebar().hidden).toBe(true)
  })

  it('hosts Tasks, Git and sub-agent tabs as header-less bodies', async () => {
    const item: SubagentOverlayItem = { taskId: 'abcdef123', agentId: 'a1', state: 'running', tools: ['bash'], text: 'working' }
    upsertSubagent(item)
    let state = openTab(openTab(openTab(EMPTY_PANE, { kind: 'tasks' }), { kind: 'git' }), { kind: 'subagent', taskId: 'abcdef123' })
    state = setOpen(state, true)
    act(() => root.render(createElement(Harness, { initial: { a1: state }, terminals: {} })))
    await act(async () => {})
    expect(labels()).toEqual(['Background tasks', 'Git', 'Sub Agent abcdef'])
    expect(container.querySelector('.sa-pane')).not.toBeNull()
    expect(container.querySelector('.panel-head')).toBeNull()
    await act(async () => { container.querySelectorAll<HTMLElement>('.pane-tab')[1].click() })
    expect(window.api.gitGetStatusDetail).toHaveBeenCalledWith('/p')
    expect(container.querySelector('.panel-head')).toBeNull()
    await act(async () => { container.querySelectorAll<HTMLElement>('.pane-tab')[0].click() })
    expect(container.querySelector('.tasks-stub')?.textContent).toBe('tasks body')
  })

  it('offers Restart on an exited terminal', () => {
    act(() => root.render(createElement(Harness, {
      initial: { a1: paneWith(['t1']) }, terminals: { a1: [term('t1', 'exited')] }
    })))
    click('.terminal-restart-btn')
    expect(window.api.terminalRestart).toHaveBeenCalledWith('t1')
  })
})
