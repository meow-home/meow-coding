// @vitest-environment jsdom
import { createElement } from 'react'
import type { ReactNode } from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PreviewPanel from '../../src/renderer/src/components/preview/PreviewPanel'
import type { OpenTabsState } from '../../src/renderer/src/components/files/open-tabs'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../../src/renderer/src/components/file-content/FileContentView', () => ({
  default: ({ path, toolbarActions }: { path: string; toolbarActions?: ReactNode }) =>
    createElement(
      'div',
      { className: 'mock-file' },
      createElement('span', { className: 'mock-path' }, path),
      toolbarActions
    )
}))

const TABS: OpenTabsState = {
  tabs: [
    { path: '/p/a.ts', name: 'a.ts', preview: false, pinned: false },
    { path: '/p/b.md', name: 'b.md', preview: false, pinned: false }
  ],
  activeTab: '/p/a.ts'
}

let root: Root | null = null
let container: HTMLDivElement | null = null

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  root = null
  container = null
})

function render(tabs: OpenTabsState, handlers: Record<string, (...args: any[]) => void> = {}): void {
  act(() => {
    root!.render(createElement(PreviewPanel, {
      tabs,
      root: '/p',
      agentId: 'a1',
      full: false,
      onToggleFull: handlers.onToggleFull ?? vi.fn(),
      onClose: handlers.onClose ?? vi.fn(),
      onActivate: handlers.onActivate ?? vi.fn(),
      onCloseTab: handlers.onCloseTab ?? vi.fn(),
      onOpenInFiles: handlers.onOpenInFiles ?? vi.fn()
    }))
  })
}

describe('PreviewPanel', () => {
  it('mounts one pane per tab and hides the inactive ones', () => {
    render(TABS)
    const panes = container!.querySelectorAll('.preview-tab-pane')
    expect(panes).toHaveLength(2)
    expect((panes[0] as HTMLElement).hidden).toBe(false)
    expect((panes[1] as HTMLElement).hidden).toBe(true)
    expect(container!.querySelectorAll('.panel-tab-label')).toHaveLength(2)
  })

  it('activates a tab and closes one from the tab strip', () => {
    const onActivate = vi.fn()
    const onCloseTab = vi.fn()
    render(TABS, { onActivate, onCloseTab })

    act(() => (container!.querySelectorAll('.panel-tab')[1] as HTMLElement).click())
    expect(onActivate).toHaveBeenCalledWith('/p/b.md')

    const close = container!.querySelector('.panel-tab .panel-tab-close') as HTMLElement
    act(() => close.click())
    expect(onCloseTab).toHaveBeenCalledWith('/p/a.ts')
  })

  it('hands the active file to the Files panel', () => {
    const onOpenInFiles = vi.fn()
    render(TABS, { onOpenInFiles })
    const edit = container!.querySelector('.preview-tab-pane:not([hidden]) button[title="Open in the Files panel"]') as HTMLElement
    act(() => edit.click())
    expect(onOpenInFiles).toHaveBeenCalledWith('/p/a.ts')
  })

  it('shows the empty state with no tabs', () => {
    render({ tabs: [], activeTab: null })
    expect(container!.querySelector('.preview-empty')?.textContent).toContain('No file open')
    expect(container!.querySelectorAll('.preview-tab-pane')).toHaveLength(0)
  })
})
