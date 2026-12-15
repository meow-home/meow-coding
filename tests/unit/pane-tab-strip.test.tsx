// @vitest-environment jsdom
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PaneTabStrip, { stepTabKey, type PaneStripTab } from '../../src/renderer/src/components/pane/PaneTabStrip'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
})

const tabs: PaneStripTab[] = [
  { key: 'terminal:t1', kind: 'terminal', label: 'Terminal 1', title: 'Terminal 1', icon: null },
  { key: 'file:/a.ts', kind: 'file', label: 'a.ts', title: 'a.ts', icon: null, preview: true },
  { key: 'tasks', kind: 'tasks', label: 'Tasks', title: 'Tasks', icon: null, dirty: true }
]

function render(overrides: Partial<Parameters<typeof PaneTabStrip>[0]> = {}) {
  const props = {
    tabs,
    activeKey: 'terminal:t1',
    onSelect: vi.fn(),
    onClose: vi.fn(),
    onMove: vi.fn(),
    onNew: vi.fn(),
    ...overrides
  }
  act(() => root.render(createElement(PaneTabStrip, props)))
  return props
}

const labels = (): string[] => [...container.querySelectorAll('.pane-tab-label')].map(el => el.textContent ?? '')
const menuItems = (): HTMLButtonElement[] => [...document.body.querySelectorAll<HTMLButtonElement>('.base-dropdown-menu .menu-item')]
const click = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

describe('PaneTabStrip', () => {
  it('renders every tab and marks the active one and the preview', () => {
    render()
    expect(labels()).toEqual(['Terminal 1', 'a.ts', 'Tasks'])
    expect(container.querySelector('.pane-tab.active')?.textContent).toContain('Terminal 1')
    expect(container.querySelectorAll('.pane-tab.preview')).toHaveLength(1)
    expect(container.querySelectorAll('.pane-tab.dirty')).toHaveLength(1)
  })

  it('selects a tab on click', () => {
    const props = render()
    click(container.querySelectorAll('.pane-tab')[1])
    expect(props.onSelect).toHaveBeenCalledWith('file:/a.ts')
  })

  it('closes with the x button and with a middle click', () => {
    const props = render()
    click(container.querySelectorAll('.pane-tab-close')[0])
    expect(props.onClose).toHaveBeenCalledWith(['terminal:t1'])
    act(() => {
      container.querySelectorAll('.pane-tab')[1].dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }))
    })
    expect(props.onClose).toHaveBeenLastCalledWith(['file:/a.ts'])
  })

  it('offers close, close others, close to the right and the extra actions on right click', () => {
    const onSelect = vi.fn()
    const props = render({ contextActions: key => [{ id: 'pin', label: `Pin ${key}`, onSelect }] })
    act(() => {
      container.querySelectorAll('.pane-tab')[1].dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })
      )
    })
    expect(menuItems().map(item => item.textContent)).toEqual([
      'Close', 'Close others', 'Close to the right', 'Pin file:/a.ts'
    ])
    click(menuItems()[1])
    expect(props.onClose).toHaveBeenCalledWith(['terminal:t1', 'tasks'])
  })

  it('closes to the right of the tab', () => {
    const props = render()
    act(() => {
      container.querySelectorAll('.pane-tab')[0].dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })
      )
    })
    click(menuItems()[2])
    expect(props.onClose).toHaveBeenCalledWith(['file:/a.ts', 'tasks'])
  })

  it('runs a context action', () => {
    const onSelect = vi.fn()
    render({ contextActions: () => [{ id: 'pin', label: 'Pin', onSelect }] })
    act(() => {
      container.querySelectorAll('.pane-tab')[0].dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })
      )
    })
    click(menuItems()[3])
    expect(onSelect).toHaveBeenCalled()
  })

  it('lists every tab in the overflow menu when the strip overflows', () => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(900)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200)
    const props = render()
    const overflow = container.querySelector('.pane-overflow')
    expect(overflow).not.toBeNull()
    click(overflow!)
    expect(menuItems().map(item => item.textContent)).toEqual(['Terminal 1', 'a.ts', 'Tasks'])
    click(menuItems()[2])
    expect(props.onSelect).toHaveBeenCalledWith('tasks')
  })

  it('hides the overflow button when everything fits', () => {
    render()
    expect(container.querySelector('.pane-overflow')).toBeNull()
  })

  it('creates a new tab from the plus menu and shows why an item is disabled', () => {
    const props = render({ newDisabled: { git: 'Unavailable in draft sessions' } })
    click(container.querySelector('.pane-add')!)
    const items = menuItems()
    expect(items.map(item => item.textContent)).toEqual(['New terminal', 'New browser tab', 'Background tasks', 'Git'])
    expect(items[3].disabled).toBe(true)
    expect(items[3].title).toBe('Unavailable in draft sessions')
    click(items[1])
    expect(props.onNew).toHaveBeenCalledWith('browser')
  })

  it('offers Files in the plus menu, with an icon on every item', () => {
    const onOpenFiles = vi.fn()
    const props = render({ onOpenFiles })
    click(container.querySelector('.pane-add')!)
    const items = menuItems()
    expect(items.map(item => item.textContent)).toEqual(['New terminal', 'New browser tab', 'Files', 'Background tasks', 'Git'])
    expect(items.every(item => item.querySelector('svg'))).toBe(true)
    click(items[2])
    expect(onOpenFiles).toHaveBeenCalledTimes(1)
    expect(props.onNew).not.toHaveBeenCalled()
  })

  it('moves between tabs with the arrow keys', () => {
    const props = render()
    const first = container.querySelectorAll<HTMLElement>('.pane-tab')[0]
    act(() => {
      first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })
    expect(props.onSelect).toHaveBeenCalledWith('file:/a.ts')
  })
})

describe('stepTabKey', () => {
  const keys = ['a', 'b', 'c']
  it('wraps in both directions', () => {
    expect(stepTabKey(keys, 'c', 1)).toBe('a')
    expect(stepTabKey(keys, 'a', -1)).toBe('c')
    expect(stepTabKey(keys, 'a', 1)).toBe('b')
  })
  it('handles no active tab and no tabs', () => {
    expect(stepTabKey(keys, null, 1)).toBe('a')
    expect(stepTabKey(keys, null, -1)).toBe('c')
    expect(stepTabKey([], null, 1)).toBeNull()
  })
})
