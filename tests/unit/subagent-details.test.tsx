// @vitest-environment jsdom
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  SubagentDetails, subagentChatLabel, subagentTabLabel, type SubagentOverlayItem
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

describe('SubagentDetails', () => {
  it('renders one sub-agent without a panel header', () => {
    render({ taskId: 'bbbbbb-2', state: 'completed', tools: [], text: 'second output', result: 'done' })
    expect(container.querySelector('.panel-head')).toBeNull()
    expect(container.querySelector('.subagent-hero-role')?.textContent).toBe('sub-agent')
    expect(container.textContent).toContain('second output')
    expect(container.textContent).toContain('done')
  })

  it('labels a custom agent by name and shows a requested model', () => {
    render({ taskId: 'cccccc-3', subagentType: 'auditor', model: 'claude-sonnet-5-5', state: 'completed', tools: [], text: 'out' })
    expect(container.querySelector('.subagent-hero-role')?.textContent).toBe('auditor · claude-sonnet-5-5')
  })

  it('lists the executed tools', () => {
    render({ taskId: 'aaaaaa-1', state: 'running', tools: ['grep', 'bash'], text: '' })
    expect(container.querySelectorAll('.subagent-tool-row')).toHaveLength(2)
    expect(container.textContent).toContain('Agent is running')
  })

  it('builds the tab and chat labels', () => {
    expect(subagentTabLabel({ taskId: 'aaaaaa-1', subagentType: 'subagent' })).toBe('sub-agent aaaaaa')
    expect(subagentTabLabel({ taskId: 'cccccc-3', subagentType: 'auditor' })).toBe('auditor cccccc')
    expect(subagentChatLabel({ subagentType: 'auditor', model: 'm' })).toBe('sub-agent (auditor) · m')
  })
})
