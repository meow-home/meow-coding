// @vitest-environment jsdom
import { createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TerminalInfo } from '@shared/types'
import WorkspacePane from '../../src/renderer/src/components/pane/WorkspacePane'
import {
  EMPTY_PANE, closeTabs, openTab, reconcile, setOpen, type PaneState
} from '../../src/renderer/src/components/pane/pane-tabs'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../../src/renderer/src/components/terminal/TerminalView', () => ({
  default: ({ terminalId }: { terminalId: string }) => createElement('div', { className: 'terminal-view-stub' }, terminalId)
}))

const term = (id: string, status: TerminalInfo['status'] = 'running'): TerminalInfo => ({
  id, agentId: 'a1', title: `Terminal ${id}`, cwd: '/p', status, createdAt: 1
})

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  localStorage.clear()
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      terminalRename: vi.fn().mockResolvedValue(undefined),
      terminalRestart: vi.fn().mockResolvedValue(undefined),
      terminalKill: vi.fn().mockResolvedValue(undefined)
    }
  })
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

// Mirrors App: one PaneState per session, terminals reconciled from main's list.
function Harness({ initial, terminals, onCloseTabs }: {
  initial: Record<string, PaneState>
  terminals: Record<string, TerminalInfo[]>
  onCloseTabs?: (keys: string[]) => void
}) {
  const [panes, setPanes] = useState(initial)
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
      onToggleMaximize: vi.fn(),
      terminals: terminals[session] ?? [],
      error: null,
      onDismissError: vi.fn(),
      onError: vi.fn(),
      onNew: vi.fn(),
      onCloseTabs: (keys: string[]) => {
        onCloseTabs?.(keys)
        setPanes(p => ({ ...p, [session]: closeTabs(p[session] ?? EMPTY_PANE, keys) }))
      },
      onOpenBrowser: vi.fn()
    })
  )
}

function paneWith(ids: string[]): PaneState {
  const state = reconcile(EMPTY_PANE, 'terminal', ids)
  return openTab(state, { kind: 'terminal', id: ids[0] })
}

const labels = () => [...container.querySelectorAll('.pane-tab-label')].map(el => el.textContent)
const click = (selector: string) => act(() => { container.querySelector<HTMLElement>(selector)!.click() })

describe('WorkspacePane', () => {
  it('shows one tab per terminal and the active terminal body', () => {
    const terminals = { a1: [term('t1'), term('t2')] }
    act(() => root.render(createElement(Harness, { initial: { a1: paneWith(['t1', 't2']) }, terminals })))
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

  it('steps tabs with Ctrl+Tab', () => {
    act(() => root.render(createElement(Harness, {
      initial: { a1: paneWith(['t1', 't2']) }, terminals: { a1: [term('t1'), term('t2')] }
    })))
    act(() => {
      container.querySelector('.pane-body')!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', ctrlKey: true, bubbles: true, cancelable: true })
      )
    })
    expect(container.querySelector('.terminal-view-stub')?.textContent).toBe('t2')
  })

  it('shows the empty state after the last tab closes', () => {
    act(() => root.render(createElement(Harness, {
      initial: { a1: paneWith(['t1']) }, terminals: { a1: [term('t1')] }
    })))
    click('.pane-tab-close')
    expect(container.querySelector('.pane-empty')?.textContent).toContain('No open tabs')
    expect(container.querySelector('.workspace-pane')).not.toBeNull()
  })

  it('offers Restart on an exited terminal', () => {
    act(() => root.render(createElement(Harness, {
      initial: { a1: paneWith(['t1']) }, terminals: { a1: [term('t1', 'exited')] }
    })))
    click('.terminal-restart-btn')
    expect(window.api.terminalRestart).toHaveBeenCalledWith('t1')
  })
})
