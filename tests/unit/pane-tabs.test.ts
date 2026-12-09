import { describe, expect, it } from 'vitest'
import {
  EMPTY_PANE, activate, closeTabs, move, openTab, promote, reconcile, setFileView, setFilesSidebar, setOpen,
  filesSidebarVisible, showFiles, tabKey, togglePinned, type PaneState, type PaneTabInput
} from '../../src/renderer/src/components/pane/pane-tabs'

const term = (id: string): PaneTabInput => ({ kind: 'terminal', id })
const browser = (id: number): PaneTabInput => ({ kind: 'browser', id })
const file = (name: string): PaneTabInput => ({ kind: 'file', path: `/proj/${name}` })

function keys(state: PaneState): string[] {
  return state.tabs.map(tabKey)
}

function expectValid(state: PaneState): void {
  if (state.active === null) {
    expect(state.tabs).toHaveLength(0)
    return
  }
  expect(keys(state)).toContain(state.active)
}

function build(...inputs: PaneTabInput[]): PaneState {
  return inputs.reduce((state, input) => openTab(state, input, { permanent: true }), EMPTY_PANE)
}

describe('tabKey', () => {
  it('builds a stable key per kind', () => {
    expect(tabKey({ kind: 'terminal', id: 't1' })).toBe('terminal:t1')
    expect(tabKey({ kind: 'browser', id: 4 })).toBe('browser:4')
    expect(tabKey({ kind: 'file', path: '/a.ts' })).toBe('file:/a.ts')
    expect(tabKey({ kind: 'tasks' })).toBe('tasks')
    expect(tabKey({ kind: 'git' })).toBe('git')
    expect(tabKey({ kind: 'subagent', taskId: 'x' })).toBe('subagent:x')
  })
})

describe('openTab', () => {
  it('opens the pane and activates the new tab', () => {
    const state = openTab(EMPTY_PANE, term('t1'))
    expect(keys(state)).toEqual(['terminal:t1'])
    expect(state.active).toBe('terminal:t1')
    expect(state.open).toBe(true)
  })

  it('focuses a tab that is already open without duplicating it', () => {
    const state = activate(build(term('t1'), browser(1)), 'terminal:t1')
    const again = openTab(state, browser(1))
    expect(keys(again)).toEqual(['terminal:t1', 'browser:1'])
    expect(again.active).toBe('browser:1')
  })

  it('inserts after the active tab', () => {
    let state = build(term('t1'), term('t2'), term('t3'))
    state = activate(state, 'terminal:t1')
    state = openTab(state, browser(1))
    expect(keys(state)).toEqual(['terminal:t1', 'browser:1', 'terminal:t2', 'terminal:t3'])
  })

  it('keeps tasks and git as singletons', () => {
    let state = openTab(EMPTY_PANE, { kind: 'tasks' })
    state = openTab(state, { kind: 'git' })
    state = openTab(state, { kind: 'tasks' })
    state = openTab(state, { kind: 'git' })
    expect(keys(state).sort()).toEqual(['git', 'tasks'])
    expect(state.active).toBe('git')
  })

  it('defaults a file to source and honours an explicit view', () => {
    const source = openTab(EMPTY_PANE, file('a.md'))
    expect(source.tabs[0]).toMatchObject({ view: 'source', preview: true, pinned: false })
    const rendered = openTab(EMPTY_PANE, { kind: 'file', path: '/proj/a.md', view: 'rendered' }, { permanent: true })
    expect(rendered.tabs[0]).toMatchObject({ view: 'rendered', preview: false })
  })
})

describe('file preview tabs', () => {
  it('replaces the preview tab in place', () => {
    let state = openTab(EMPTY_PANE, term('t1'))
    state = openTab(state, file('a.ts'))
    state = openTab(state, term('t2'))
    state = openTab(state, file('b.ts'))
    expect(keys(state)).toEqual(['terminal:t1', 'file:/proj/b.ts', 'terminal:t2'])
    expect(state.active).toBe('file:/proj/b.ts')
    expectValid(state)
  })

  it('adds a permanent file next to a preview', () => {
    let state = openTab(EMPTY_PANE, file('a.ts'))
    state = openTab(state, file('b.ts'), { permanent: true })
    expect(keys(state)).toEqual(['file:/proj/a.ts', 'file:/proj/b.ts'])
    expect(state.tabs[0]).toMatchObject({ preview: true })
    expect(state.tabs[1]).toMatchObject({ preview: false })
  })

  it('promotes a preview that is opened permanently and never demotes', () => {
    let state = openTab(EMPTY_PANE, file('a.ts'))
    state = openTab(state, file('a.ts'), { permanent: true })
    expect(state.tabs[0]).toMatchObject({ preview: false })
    state = openTab(state, file('a.ts'))
    expect(state.tabs[0]).toMatchObject({ preview: false })
    expect(state.tabs).toHaveLength(1)
  })

  it('promote makes a preview permanent so the next preview adds a tab', () => {
    let state = promote(openTab(EMPTY_PANE, file('a.ts')), '/proj/a.ts')
    state = openTab(state, file('b.ts'))
    expect(keys(state)).toEqual(['file:/proj/a.ts', 'file:/proj/b.ts'])
  })

  it('never replaces a pinned tab with a preview', () => {
    let state = togglePinned(openTab(EMPTY_PANE, file('a.ts')), '/proj/a.ts')
    state = openTab(state, file('b.ts'))
    expect(keys(state)).toEqual(['file:/proj/a.ts', 'file:/proj/b.ts'])
    expect(state.tabs[0]).toMatchObject({ pinned: true, preview: false })
  })
})

describe('pinning', () => {
  it('sorts pinned file tabs first among file tabs only', () => {
    let state = build(file('a.ts'), term('t1'), file('b.ts'))
    state = togglePinned(state, '/proj/b.ts')
    expect(keys(state)).toEqual(['file:/proj/b.ts', 'terminal:t1', 'file:/proj/a.ts'])
    state = togglePinned(state, '/proj/b.ts')
    expect(state.tabs[0]).toMatchObject({ pinned: false, preview: false })
  })

  it('ignores an unknown path', () => {
    const state = build(file('a.ts'))
    expect(togglePinned(state, '/proj/zzz.ts')).toBe(state)
  })
})

describe('closeTabs', () => {
  it('activates the right neighbour of the closed active tab', () => {
    let state = build(term('t1'), term('t2'), term('t3'))
    state = activate(state, 'terminal:t2')
    const closed = closeTabs(state, ['terminal:t2'])
    expect(closed.active).toBe('terminal:t3')
    expectValid(closed)
  })

  it('falls back to the left neighbour at the end', () => {
    const closed = closeTabs(build(term('t1'), term('t2')), ['terminal:t2'])
    expect(closed.active).toBe('terminal:t1')
  })

  it('keeps the active tab when another one closes and leaves open alone', () => {
    const state = setOpen(build(term('t1'), term('t2')), false)
    const closed = closeTabs(state, ['terminal:t1'])
    expect(closed.active).toBe('terminal:t2')
    expect(closed.open).toBe(false)
  })

  it('empties the state when the last tab closes but keeps the pane open', () => {
    const closed = closeTabs(build(term('t1')), ['terminal:t1'])
    expect(closed.tabs).toEqual([])
    expect(closed.active).toBeNull()
    expect(closed.open).toBe(true)
  })

  it('skips other closing tabs when picking the neighbour', () => {
    let state = build(term('t1'), term('t2'), term('t3'), term('t4'))
    state = activate(state, 'terminal:t2')
    const closed = closeTabs(state, ['terminal:t2', 'terminal:t3'])
    expect(closed.active).toBe('terminal:t4')
  })

  it('returns the same state for unknown keys', () => {
    const state = build(term('t1'))
    expect(closeTabs(state, ['terminal:zzz'])).toBe(state)
  })
})

describe('activate and move', () => {
  it('ignores an unknown key', () => {
    const state = build(term('t1'))
    expect(activate(state, 'git')).toBe(state)
  })

  it('moves a tab to an index', () => {
    const state = build(term('t1'), term('t2'), term('t3'))
    expect(keys(move(state, 'terminal:t3', 0))).toEqual(['terminal:t3', 'terminal:t1', 'terminal:t2'])
    expect(keys(move(state, 'terminal:t1', 99))).toEqual(['terminal:t2', 'terminal:t3', 'terminal:t1'])
    expect(move(state, 'terminal:t1', 0)).toBe(state)
  })
})

describe('reconcile', () => {
  it('appends ids the strip lacks without changing the active tab', () => {
    const state = build(term('t1'))
    const next = reconcile(state, 'terminal', ['t1', 't2'])
    expect(keys(next)).toEqual(['terminal:t1', 'terminal:t2'])
    expect(next.active).toBe('terminal:t1')
  })

  it('drops ids that are gone and applies the close rule', () => {
    let state = build(term('t1'), browser(1), term('t2'))
    state = activate(state, 'terminal:t1')
    const next = reconcile(state, 'terminal', ['t2'])
    expect(keys(next)).toEqual(['browser:1', 'terminal:t2'])
    expect(next.active).toBe('browser:1')
  })

  it('keeps the order of surviving tabs and parses browser ids as numbers', () => {
    const state = build(browser(3), browser(1))
    const next = reconcile(state, 'browser', [1, 2, 3])
    expect(keys(next)).toEqual(['browser:3', 'browser:1', 'browser:2'])
    expect(next.tabs[2]).toEqual({ kind: 'browser', id: 2 })
  })

  it('never touches other kinds', () => {
    const state = build(file('a.ts'), { kind: 'tasks' }, { kind: 'git' }, { kind: 'subagent', taskId: 'x' }, term('t1'))
    const next = reconcile(state, 'browser', [])
    expect(next).toBe(state)
    const cleared = reconcile(state, 'terminal', [])
    expect(keys(cleared)).toEqual(['file:/proj/a.ts', 'tasks', 'git', 'subagent:x'])
  })

  it('activates the first tab when nothing was active', () => {
    const next = reconcile(EMPTY_PANE, 'terminal', ['t1'])
    expect(next.active).toBe('terminal:t1')
    expect(next.open).toBe(false)
  })
})

describe('flags and file view', () => {
  it('sets open and the sidebar flag', () => {
    expect(setOpen(EMPTY_PANE, true).open).toBe(true)
    expect(setFilesSidebar(EMPTY_PANE, false).filesSidebar).toBe(false)
    expect(setOpen(EMPTY_PANE, false)).toBe(EMPTY_PANE)
  })

  it('switches a file view', () => {
    const state = setFileView(openTab(EMPTY_PANE, file('a.md')), '/proj/a.md', 'rendered')
    expect(state.tabs[0]).toMatchObject({ view: 'rendered' })
  })
})

describe('the Files tree', () => {
  it('shows only beside a file tab or in an empty pane', () => {
    const withTree = setFilesSidebar(EMPTY_PANE, true)
    expect(filesSidebarVisible(withTree)).toBe(true)
    const onTerminal = openTab(withTree, term('t1'))
    expect(filesSidebarVisible(onTerminal)).toBe(false)
    expect(filesSidebarVisible(openTab(onTerminal, file('a.ts')))).toBe(true)
    expect(filesSidebarVisible(setFilesSidebar(openTab(onTerminal, file('a.ts')), false))).toBe(false)
  })

  it('opening Files brings up the latest file tab, or no tab when none is open', () => {
    const onBrowser = openTab(openTab(openTab(EMPTY_PANE, file('a.ts')), file('b.ts'), { permanent: true }), browser(1))
    const shown = showFiles(onBrowser)
    expect(shown.filesSidebar).toBe(true)
    expect(shown.active).toBe(tabKey({ kind: 'file', path: '/proj/b.ts' }))
    expect(filesSidebarVisible(shown)).toBe(true)

    const noFiles = showFiles(openTab(EMPTY_PANE, term('t1')))
    expect(noFiles.active).toBeNull()
    expect(filesSidebarVisible(noFiles)).toBe(true)
  })
})
