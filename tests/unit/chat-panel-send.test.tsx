// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatEvent } from '../../src/shared/types'
import ChatPanel from '../../src/renderer/src/components/chat/ChatPanel'

type TranscriptPage = Awaited<ReturnType<Window['api']['listChatTranscript']>>

let root: ReturnType<typeof createRoot> | undefined

globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.ResizeObserver = class ResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

afterEach(() => {
  if (root) act(() => root?.unmount())
  root = undefined
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

/**
 * Mounts the chat panel with the smallest API surface a send needs. `events`
 * captures the push listener so a test can play main's events back.
 */
async function mount(opts: {
  running?: boolean
  transcript?: () => Promise<TranscriptPage>
  extra?: Record<string, unknown>
} = {}) {
  const events: { current?: (e: ChatEvent) => void } = {}
  const api = new Proxy({}, {
    get: (_target, key) => {
      if (key === 'listChatTranscript') return opts.transcript ?? (async () => ({ items: [], hasMore: false }))
      if (key === 'onChatEvent') {
        return (listener: (e: ChatEvent) => void) => { events.current = listener; return () => {} }
      }
      if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') {
        return async () => []
      }
      if (key === 'listSubagents') return async () => []
      if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
      if (key === 'isChatRunning') return async () => opts.running ?? false
      if (key === 'getPendingPrompt') return async () => null
      if (opts.extra && key in opts.extra) return opts.extra[key as string]
      return async () => undefined
    }
  }) as Window['api']
  Object.defineProperty(window, 'api', { configurable: true, value: api })
  const container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:/repo' }))
  })
  return { container, events }
}

async function send(container: HTMLElement, text: string) {
  const textarea = container.querySelector('textarea') as HTMLTextAreaElement
  expect(textarea).not.toBeNull()
  textarea.value = text
  await act(async () => {
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
}

const userBubbles = (container: HTMLElement): number =>
  container.querySelectorAll('.chat-msg.user').length

describe('sending one message', () => {
  it('renders one user bubble when the agent is idle', async () => {
    const { container, events } = await mount({
      extra: {
        sendChat: async (agentId: string, text: string) => {
          events.current?.({ type: 'user-message', agentId, message: { id: 'msg-1', role: 'user', text, createdAt: 1 } })
          events.current?.({ type: 'turn-started', agentId })
        }
      }
    })
    await send(container, 'hello there')

    expect(userBubbles(container)).toBe(1)
  })

  it('renders one user bubble when the message was queued behind a running turn', async () => {
    const { container, events } = await mount({
      running: true,
      extra: {
        sendChat: async (agentId: string, text: string) => {
          // Main is busy: the message queues, then steers into the turn.
          events.current?.({ type: 'queue-updated', agentId, queue: [{ id: 'q1', text }] })
          events.current?.({ type: 'queue-updated', agentId, queue: [] })
          events.current?.({ type: 'user-message', agentId, message: { id: 'q1', role: 'user', text, createdAt: 1 } })
        }
      }
    })
    act(() => events.current?.({ type: 'turn-started', agentId: 'agent-1' }))
    await send(container, 'queued please')

    expect(userBubbles(container)).toBe(1)
  })

  it('renders one user bubble when main queues while the renderer thought it was idle', async () => {
    const { container, events } = await mount({
      extra: {
        sendChat: async (agentId: string, text: string) => {
          // The renderer believed the agent was idle (a fresh mount, a stale
          // `done`), so it drew an optimistic row AND main queued the message.
          events.current?.({ type: 'queue-updated', agentId, queue: [{ id: 'q9', text }] })
          events.current?.({ type: 'queue-updated', agentId, queue: [] })
          events.current?.({ type: 'user-message', agentId, message: { id: 'q9', role: 'user', text, createdAt: 1 } })
        }
      }
    })
    await send(container, 'hello there')

    expect(userBubbles(container)).toBe(1)
  })

  it('does not double the row when a transcript load races a missed echo', async () => {
    let resolveTranscript!: (page: TranscriptPage) => void
    const transcript = new Promise<TranscriptPage>(resolve => { resolveTranscript = resolve })
    const { container } = await mount({
      transcript: () => transcript,
      extra: {
        // The echo is missed (the pane mounted mid-send), so only the transcript
        // load carries the stored message.
        sendChat: async () => undefined
      }
    })
    await send(container, 'hello there')
    await act(async () => {
      resolveTranscript({
        items: [{ kind: 'message', message: { id: 'msg-1', role: 'user', text: 'hello there', createdAt: 1 } }],
        hasMore: false
      })
      await transcript
    })

    expect(userBubbles(container)).toBe(1)
  })
})
