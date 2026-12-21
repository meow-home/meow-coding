// @vitest-environment jsdom
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SubagentDetails, subagentChatLabel, subagentTabLabel, subagentTitle,
  type SubagentOverlayItem, type SubagentStep
} from '../../src/renderer/src/components/chat/SubagentOverlay'
import { foldSubagentEvent, type SubagentEvent } from '../../src/renderer/src/components/chat/subagent-model'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

const event = (taskId: string, patch: Omit<SubagentEvent, 'type' | 'agentId' | 'taskId'>): SubagentEvent =>
  ({ type: 'subagent-event', agentId: 'a1', taskId, ...patch } as SubagentEvent)

const base = (taskId = 'aaaaaa-1'): SubagentOverlayItem => ({
  taskId, agentId: 'a1', state: 'running', tools: [], startedAt: Date.now()
})

function apply(item: SubagentOverlayItem, patch: Omit<SubagentEvent, 'type' | 'agentId' | 'taskId'>, at = Date.now()): SubagentOverlayItem {
  return foldSubagentEvent(item, event(item.taskId, patch), at)
}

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

const render = (item: SubagentOverlayItem) => act(() => root.render(createElement(SubagentDetails, { item })))

const started = Date.now() - 72_000

describe('SubagentDetails', () => {
  it('reads as the chat feed: prompt bubble, thought, tool cluster and prose in event order', () => {
    let item = base('t1')
    item = apply(item, { sub: 'start', subagentType: 'subagent', description: 'Audit pane', prompt: 'Do the audit', model: 'claude-sonnet-4-5' })
    item = apply(item, { sub: 'delta', reasoning: 'let me look first' })
    item = apply(item, { sub: 'tool', tool: 'read', toolId: 'c1', toolDetail: 'a.ts' })
    item = apply(item, { sub: 'tool', tool: 'grep', toolId: 'c2', toolDetail: 'emitSubagent' })
    item = apply(item, { sub: 'tool-end', toolId: 'c1' })
    item = apply(item, { sub: 'tool-end', toolId: 'c2' })
    item = apply(item, { sub: 'delta', text: 'The store flattens the stream.' })
    item = apply(item, { sub: 'tool', tool: 'bash', toolId: 'c3', toolDetail: 'npm test' })
    render(item)

    // No header of its own: the title-bar tab names the pane.
    expect(container.querySelector('.sa-pane-head')).toBeNull()
    const feed = container.querySelector('.sa-feed')!
    const rows = [...feed.children]
    expect(rows.map(row => row.className)).toEqual([
      'chat-msg user',
      'chat-reasoning',
      'tool-cluster',
      'chat-msg assistant',
      'tool-cluster running'
    ])
    // The task prompt is the first user bubble.
    expect(rows[0].querySelector('.chat-text')?.textContent).toContain('Do the audit')
    // Reasoning is the chat's marginal note, word count and all.
    expect(rows[1].textContent).toContain('Thought')
    expect(rows[1].textContent).toContain('4 words')
    // Consecutive tool calls fold into one summary line; the steps stay inside.
    expect(rows[2].querySelector('.tool-cluster-title')?.textContent).toBe('Read 1 file, searched the code')
    expect(rows[2].querySelectorAll('.sa-step')).toHaveLength(2)
    expect(rows[2].querySelector('.sa-step-detail')?.textContent).toBe('a.ts')
    // A step in flight names itself and carries its progress.
    expect(rows[4].querySelector('.tool-cluster-title')?.textContent).toBe('Running npm test…')
    expect(rows[4].querySelector('.tool-cluster-progress')?.textContent).toBe('0/1')
    // Role, model, scope and run state live in the footer, not in the body.
    const footer = container.querySelector('.sa-footer')!
    expect(footer.textContent).toContain('Sub Agent')
    expect(footer.textContent).toContain('claude-sonnet-4-5')
    expect(footer.textContent).toContain('Foreground')
    expect(footer.textContent).toContain('Running npm test')
  })

  it('collapses a long prompt with Show more, like the chat does', () => {
    const prompt = 'Audit the sub-agent pane. '.repeat(20)
    let item = base('t2')
    item = apply(item, { sub: 'start', prompt })
    render(item)
    const body = () => container.querySelector('.chat-text-body')!
    expect(body().className).toContain('collapsed')
    const toggle = container.querySelector<HTMLButtonElement>('.chat-msg-toggle-btn')!
    expect(toggle.textContent).toContain('Show more')
    act(() => toggle.click())
    expect(body().className).not.toContain('collapsed')
    expect(toggle.textContent).toContain('Collapse')
  })

  it('places a steered message as a user bubble in order and shows pending steers in the queue card', () => {
    const api = {
      subagentMessage: vi.fn(async () => undefined),
      subagentQueueRemove: vi.fn(async () => undefined)
    }
    Object.defineProperty(window, 'api', { configurable: true, value: api })

    let item = base('t3')
    item = apply(item, { sub: 'start', prompt: 'Do the audit' })
    item = apply(item, { sub: 'delta', text: 'First look.' })
    item = apply(item, { sub: 'queue', queue: [{ id: 'q1', text: 'Also rename the tab' }] })
    item = apply(item, { sub: 'user', text: 'Skip the composer for now' })
    render(item)

    const users = container.querySelectorAll('.chat-msg.user')
    expect(users).toHaveLength(2)
    expect(users[1].textContent).toContain('Skip the composer for now')

    const queue = container.querySelector('.chat-queue')!
    expect(queue.textContent).toContain('Queued Messages')
    expect(queue.textContent).toContain('1')
    expect(queue.textContent).toContain('Sends at the next step')
    expect(queue.textContent).toContain('Also rename the tab')

    act(() => container.querySelector<HTMLButtonElement>('.chat-queue-action.edit')!.click())
    expect(api.subagentQueueRemove).toHaveBeenCalledWith('a1', 't3', 'q1')
    expect(container.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe('Also rename the tab')

    act(() => container.querySelector<HTMLButtonElement>('.chat-queue-action.remove')!.click())
    expect(api.subagentQueueRemove).toHaveBeenCalledTimes(2)
  })

  it('sends from the composer with Enter and clears the draft', () => {
    const api = {
      subagentMessage: vi.fn(async () => undefined),
      subagentQueueRemove: vi.fn(async () => undefined)
    }
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    let item = base('t4')
    item = apply(item, { sub: 'start', prompt: 'Do the audit' })
    render(item)

    const textarea = container.querySelector<HTMLTextAreaElement>('textarea')!
    expect(textarea.getAttribute('placeholder')).toBe('Message the sub-agent…')
    expect(textarea.getAttribute('aria-label')).toBe('Message the sub-agent')
    expect(container.querySelector('.sa-input-hint')?.textContent).toBe('Sends at the next step')

    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    act(() => {
      setter.call(textarea, 'Also check the tab label')
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => {
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(api.subagentMessage).toHaveBeenCalledWith('a1', 't4', 'Also check the tab label')
    expect(container.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe('')
  })

  it('offers a follow-up composer once the run has finished', () => {
    let item = base('t5')
    item = apply(item, { sub: 'start', prompt: 'Do the audit' })
    item = apply(item, { sub: 'delta', text: 'The store flattens the stream.' })
    item = apply(item, { sub: 'done', state: 'completed', result: 'The store flattens the stream.' })
    item.startedAt = started
    item.endedAt = started + 72_000
    render(item)

    const textarea = container.querySelector<HTMLTextAreaElement>('textarea')!
    expect(textarea.getAttribute('placeholder')).toBe('Send a follow-up — resumes this sub-agent')
    expect(container.querySelector('.sa-input-hint')).toBeNull()
    expect(container.querySelector('.sa-footer')?.textContent).toContain('Finished in 1:12')
    // The streamed text already ends with the answer: `result` must not render a second copy.
    expect(container.querySelectorAll('.chat-msg.assistant')).toHaveLength(1)
  })

  it('marks a failed run and shows the reason at the end of the transcript', () => {
    let item = base('t6')
    item = apply(item, { sub: 'start', prompt: 'Do the audit' })
    item = apply(item, { sub: 'done', state: 'error', text: 'provider rejected the request' })
    item.startedAt = started
    item.endedAt = started + 5000
    render(item)
    expect(container.querySelector('.sa-footer')?.textContent).toContain('Failed after')
    expect(container.textContent).toContain('provider rejected the request')
  })

  it('falls back to the legacy fields for items recorded before parts existed', () => {
    const steps: SubagentStep[] = [{ id: 's1', name: 'bash', detail: 'npm test', startedAt: started, endedAt: started + 10 }]
    render({
      taskId: 't7', state: 'completed', tools: ['bash'], prompt: 'Check it', model: 'Sonnet 5.5',
      steps, text: 'second output', result: 'done', startedAt: started, endedAt: started + 72_000
    })
    expect(container.querySelector('.sa-feed > .chat-msg.user')?.textContent).toContain('Check it')
    expect(container.querySelector('.sa-feed > .tool-cluster')).not.toBeNull()
    expect(container.textContent).toContain('second output')
    expect(container.querySelector('.sa-footer')?.textContent).toContain('Sonnet 5.5')
  })

  it('builds the tab, chat and pane labels', () => {
    expect(subagentTabLabel({ taskId: 'aaaaaa-1', subagentType: 'subagent' })).toBe('Sub Agent aaaaaa')
    expect(subagentTabLabel({ taskId: 'cccccc-3', subagentType: 'auditor' })).toBe('auditor cccccc')
    expect(subagentChatLabel({ subagentType: 'auditor', model: 'm' })).toBe('Sub Agent (auditor) · m')
    expect(subagentTitle({ taskId: 'aaaaaa-1', subagentType: 'subagent' })).toBe('Sub Agent aaaaaa')
    expect(subagentTitle({ taskId: 'aaaaaa-1', description: 'Backend API' })).toBe('Backend API')
  })
})
