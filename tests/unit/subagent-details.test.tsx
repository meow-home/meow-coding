// @vitest-environment jsdom
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  SubagentDetails, subagentChatLabel, subagentTabLabel, subagentTitle, type SubagentOverlayItem
} from '../../src/renderer/src/components/chat/SubagentOverlay'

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
})

const render = (item: SubagentOverlayItem) => act(() => root.render(createElement(SubagentDetails, { item })))

const started = Date.now() - 72_000

describe('SubagentDetails', () => {
  it('reads as a chat frame: title, prompt, model and transcript', () => {
    render({
      taskId: 'bbbbbb-2', description: 'Backend API', prompt: 'Implement the HTTP part',
      model: 'Sonnet 5.5', state: 'completed', tools: [], text: 'second output', result: 'done',
      startedAt: started, endedAt: started + 72_000
    })
    // No header of its own: the title-bar tab names the pane.
    expect(container.querySelector('.sa-pane-head')).toBeNull()
    expect(container.querySelector('.sa-pane-task')?.textContent).toContain('Implement the HTTP part')
    expect(container.querySelector('.sa-pane-meta')?.textContent).toContain('Sonnet 5.5')
    expect(container.querySelector('.sa-pane-run')?.textContent).toContain('Finished in')
    expect(container.textContent).toContain('second output')
    // The streamed transcript already ends with the answer: the repeated
    // `result` must not render a second copy of it.
    expect(container.textContent).not.toContain('done')
  })

  it('titles the pane with the tab label when the model gave no description', () => {
    render({ taskId: 'cccccc-3', subagentType: 'auditor', model: 'claude-sonnet-5-5', state: 'completed', tools: [], text: 'out' })
    expect(container.querySelector('.sa-pane-meta')?.textContent).toContain('claude-sonnet-5-5')
  })

  it('shows the step it is on and a read-only composer', () => {
    render({
      taskId: 'aaaaaa-1', state: 'running', tools: ['bash'], text: '',
      startedAt: Date.now(),
      steps: [{ id: 'call-1', name: 'bash', detail: 'npm test', startedAt: Date.now() }]
    })
    expect(container.querySelector('.sa-pane-run')?.textContent).toContain('npm test')
    expect(container.querySelector('.sa-pane-dots')).not.toBeNull()
    expect(container.querySelector('.sa-pane-composer')?.getAttribute('title')).toBe('Sub-agents do not take messages')
    expect(container.querySelector('input, textarea')).toBeNull()
  })

  it('marks a failed run', () => {
    render({ taskId: 'dddddd-4', state: 'error', tools: [], text: 'boom', startedAt: started, endedAt: started + 5000 })
    expect(container.querySelector('.sa-pane-run')?.textContent).toContain('Failed after')
  })

  it('builds the tab, chat and pane labels', () => {
    expect(subagentTabLabel({ taskId: 'aaaaaa-1', subagentType: 'subagent' })).toBe('Sub Agent aaaaaa')
    expect(subagentTabLabel({ taskId: 'cccccc-3', subagentType: 'auditor' })).toBe('auditor cccccc')
    expect(subagentChatLabel({ subagentType: 'auditor', model: 'm' })).toBe('Sub Agent (auditor) · m')
    expect(subagentTitle({ taskId: 'aaaaaa-1', subagentType: 'subagent' })).toBe('Sub Agent aaaaaa')
    expect(subagentTitle({ taskId: 'aaaaaa-1', description: 'Backend API' })).toBe('Backend API')
  })
})
