import { describe, expect, it } from 'vitest'
import type { ToolCallData } from '../../src/shared/types'
import { callTarget, computerCallTitle, computerSteps, describeRunning, diffStats, isSubagentCall, stripCdPrefix, subagentCallTitle, summarizeCalls } from '../../src/renderer/src/components/chat/toolSummary'

let seq = 0
function call(tool: string, input: Record<string, unknown>, extra: Partial<ToolCallData> = {}): ToolCallData {
  return { id: `tc-${++seq}`, tool, input, permission: 'allowed', ...extra }
}

describe('summarizeCalls', () => {
  it('groups calls by kind in first-seen order', () => {
    expect(summarizeCalls([
      call('read', { file_path: 'src/a.ts' }),
      call('bash', { command: 'ls' }),
      call('read', { file_path: 'src\\b.ts' }),
      call('edit', { file_path: 'src/a.ts', old_string: 'x', new_string: 'y' }),
      call('bash', { command: 'pwd' })
    ])).toBe('Read 2 files, ran 2 commands, edited a.ts')
  })

  it('names a single file and counts repeated reads of it once', () => {
    expect(summarizeCalls([call('read', { file_path: 'a/x.ts' }), call('read', { file_path: 'a/x.ts' })])).toBe('Read x.ts')
  })

  it('reads edited files out of apply-patch headers', () => {
    const patch = '*** Begin Patch\n*** Update File: src/a.ts\n@@\n-a\n+b\n*** Add File: src/b.ts\n+c\n*** End Patch'
    expect(summarizeCalls([call('apply-patch', { patch })])).toBe('Edited 2 files')
  })

  it('says the todo list was cleared when todowrite empties it', () => {
    expect(summarizeCalls([call('todowrite', { todos: [] })])).toBe('Cleared the todo list')
    expect(summarizeCalls([call('todowrite', { todos: [{ content: 'x', status: 'pending' }] })])).toBe('Updated todos')
  })

  it('covers searches, the browser and unknown tools', () => {
    expect(summarizeCalls([call('grep', { pattern: 'x' }), call('glob', { pattern: '*' })])).toBe('Ran 2 searches')
    expect(summarizeCalls([call('browser_open_tab', {}), call('browser_click', {})])).toBe('Used the browser (2 steps)')
    expect(summarizeCalls([call('browser_handoff', { reason: 'Sign in' })])).toBe('Handed the browser to you')
    expect(summarizeCalls([call('delegate_cli', {})])).toBe('Ran a sub-agent')
    expect(summarizeCalls([call('delegate_cli', { title: 'Audit the IPC contract' })])).toBe('Delegated “Audit the IPC contract”')
    expect(summarizeCalls([
      call('task', { description: 'Read the loop' }),
      call('delegate_session', { title: 'Fix the pane' })
    ])).toBe('Ran 2 sub-agents')
    expect(summarizeCalls([call('mcp_foo', {})])).toBe('Used mcp_foo')
  })
})

describe('describeRunning', () => {
  it('names the active step', () => {
    expect(describeRunning(call('read', { file_path: 'C:\\repo\\ChatPanel.tsx' }))).toBe('Reading ChatPanel.tsx')
    expect(describeRunning(call('bash', { command: 'npm test\nnpm run e2e' }))).toBe('Running npm test')
    expect(describeRunning(call('grep', { pattern: 'tool-cluster' }))).toBe('Searching for tool-cluster')
    expect(describeRunning(call('bash', { command: 'cd /c/repo && npm test' }))).toBe('Running npm test')
    expect(describeRunning(call('browser_handoff', { reason: 'Sign in' }))).toBe('Waiting for you')
    expect(describeRunning(call('delegate_cli', {}))).toBe('Running a sub-agent')
    expect(describeRunning(call('task', { description: 'Read the loop' }))).toBe('Running sub-agent “Read the loop”')
  })
})

describe('subagentCallTitle', () => {
  it('names a sub-agent call by its task title, never by the raw prompt', () => {
    expect(subagentCallTitle(call('delegate_session', { title: 'Fix the pane', task: 'long prompt' }))).toBe('Fix the pane')
    expect(subagentCallTitle(call('task', { description: 'Read the loop', prompt: 'long prompt' }))).toBe('Read the loop')
  })

  it('falls back to the prompt first line, capped at 80 characters', () => {
    const multi = 'Do the thing' + String.fromCharCode(10) + 'and more'
    expect(subagentCallTitle(call('task', { prompt: multi }))).toBe('Do the thing')
    const long = subagentCallTitle(call('task', { prompt: 'x'.repeat(200) }))
    expect(long).toBe('x'.repeat(80) + '…')
    expect(subagentCallTitle(call('task', {}))).toBe('')
  })

  it('recognises the three spawning tools', () => {
    expect(['task', 'delegate_session', 'delegate_cli'].every(isSubagentCall)).toBe(true)
    expect(isSubagentCall('bash')).toBe(false)
  })
})

describe('computer use', () => {
  const act = call('computer_app_act', {
    app: 'Notepad', summary: 'Save the note',
    actions: [
      { type: 'click', element: 14 }, { type: 'type', element: 5, text: 'hi' }, { type: 'click', x: 3, y: 4 },
      { type: 'key', element: 5, key: 'Enter' }, { type: 'menu', path: ['File', 'Save'] }, { type: 'screenshot' }
    ]
  }, { metadata: { computer: { app: 'Notepad', lines: [{ type: 'click', outcome: 'done' }, { type: 'type', outcome: 'error' }] } } })

  it('titles a call with its summary or the apps it names', () => {
    expect(computerCallTitle(act)).toBe('Save the note')
    expect(computerCallTitle(call('computer_request_access', { apps: ['Notepad', 'C:\\x\\calc.exe'], reason: 'r' }))).toBe('Notepad, calc.exe')
    expect(computerCallTitle(call('computer_status', {}))).toBe('')
  })

  it('lists the actions with their outcomes', () => {
    expect(computerSteps(act)).toEqual([
      { text: 'click [14]', outcome: 'done' }, { text: 'type [5] "hi"', outcome: 'error' }, { text: 'click 3,4', outcome: undefined },
      { text: 'key [5] Enter', outcome: undefined }, { text: 'menu File > Save', outcome: undefined }, { text: 'screenshot', outcome: undefined }
    ])
    expect(computerSteps(call('computer_app_view', { app: 'Notepad' }))).toBeNull()
    expect(computerSteps(call('computer_app_act', { actions: [null] }))).toEqual([{ text: '', outcome: undefined }])
  })

  it('lists the actions on the screen', () => {
    const steps = computerSteps(call('computer_screen_act', {
      summary: 'Open Paint', actions: [{ type: 'click', x: 1, y: 2, button: 'right' }, { type: 'click', x: 1, y: 2, count: 2 }, { type: 'drag', x: 1, y: 2, toX: 3, toY: 4 }]
    }))
    expect(steps?.map(step => step.text)).toEqual(['right click 1,2', 'double click 1,2', 'drag 1,2 → 3,4'])
  })

  it('names the one action of computer_use', () => {
    const step = (input: Record<string, unknown>) => computerSteps(call('computer_use', input))?.[0].text
    expect(step({ action: 'left_click', coordinate: [1, 2] })).toBe('left click 1,2')
    expect(step({ action: 'left_click_drag', start_coordinate: [1, 2], coordinate: [3, 4] })).toBe('left click drag 1,2 → 3,4')
    expect(step({ action: 'type', text: 'hi' })).toBe('type "hi"')
    expect(step({ action: 'scroll', coordinate: [1, 2], scroll_direction: 'down' })).toBe('scroll 1,2 down')
  })

  it('names the app in the summary and while running', () => {
    const view = call('computer_app_view', { app: 'Notepad', view: 'screenshot' })
    expect(summarizeCalls([view, act])).toBe('Used Notepad')
    expect(summarizeCalls([view, call('computer_app_view', { app: 'Paint' })])).toBe('Used the computer (2 steps)')
    expect(summarizeCalls([call('computer_request_access', { apps: ['Notepad'] })])).toBe('Asked to use desktop apps')
    expect(describeRunning(act)).toBe('Using Notepad: Save the note')
    expect(describeRunning(view)).toBe('Using Notepad')
    expect(describeRunning(call('computer_request_access', {}))).toBe('Waiting for you')
  })
})

describe('stripCdPrefix', () => {
  it('drops a leading cd into the project, quoted or not, and nothing else', () => {
    expect(stripCdPrefix('cd /c/Users/me/repo && grep -rn x src')).toBe('grep -rn x src')
    expect(stripCdPrefix('cd "C:\\My Repo" && npm test')).toBe('npm test')
    expect(stripCdPrefix('npm test && cd dist')).toBe('npm test && cd dist')
  })
})

describe('diffStats', () => {
  it('counts only changed lines of an edit, whole content of a write, and +/- lines of a patch', () => {
    const edit = call('edit', { file_path: 'a', old_string: 'keep\nold\nkeep2', new_string: 'keep\nnew1\nnew2\nkeep2' })
    const write = call('write', { file_path: 'b', content: 'a\nb\nc' })
    const patch = call('apply-patch', { patch: '*** Update File: c\n--- c\n+++ c\n-x\n+y\n+z' })
    expect(diffStats([edit, write, patch])).toEqual({ added: 7, removed: 2 })
  })

  it('ignores denied and failed calls', () => {
    expect(diffStats([
      call('write', { content: 'a' }, { permission: 'denied' }),
      call('write', { content: 'a' }, { error: 'boom' })
    ])).toEqual({ added: 0, removed: 0 })
  })
})

describe('callTarget', () => {
  const call = (input: Record<string, unknown>): ToolCallData => ({ id: 'c', tool: 'x', input, permission: 'pending' })

  it('names what a pending call acts on, or nothing', () => {
    expect(callTarget(call({ command: 'npm test', description: 'run' }))).toBe('npm test')
    expect(callTarget(call({ file_path: 'src/a.ts' }))).toBe('src/a.ts')
    expect(callTarget(call({ command: '  ' }))).toBeNull()
    expect(callTarget(undefined)).toBeNull()
  })
})
