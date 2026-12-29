// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatEvent, ToolCallData } from '../../src/shared/types'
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

describe('ChatPanel live event reconciliation', () => {
  it('keeps a completed tool result when transcript loading races with live events', async () => {
    let resolveTranscript!: (page: TranscriptPage) => void
    const transcript = new Promise<TranscriptPage>(resolve => { resolveTranscript = resolve })
    let onEvent: ((event: ChatEvent) => void) | undefined
    const api = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'listChatTranscript') return () => transcript
        if (key === 'onChatEvent') return (listener: (event: ChatEvent) => void) => { onEvent = listener; return () => {} }
        if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') {
          return async () => []
        }
        if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
        if (key === 'isChatRunning') return async () => true
        if (key === 'getPendingPrompt') return async () => null
        return async () => undefined
      }
    }) as Window['api']
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => { root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:\\repo' })) })
    const pending: ToolCallData = {
      id: 'tool-1', tool: 'bash', input: { command: 'npm test' }, permission: 'pending'
    }
    act(() => onEvent?.({ type: 'tool-start', agentId: 'agent-1', call: pending }))

    await act(async () => {
      resolveTranscript({ items: [], hasMore: false })
      await transcript
    })
    act(() => onEvent?.({
      type: 'tool-result', agentId: 'agent-1',
      call: { ...pending, permission: 'allowed', output: 'finished-output' }
    }))

    expect(container.querySelectorAll('.tool-call')).toHaveLength(1)
    expect(container.textContent).toContain('finished-output')
  })

  it('renders an incoming delegated task as a labelled bubble', async () => {
    let resolveTranscript!: (page: TranscriptPage) => void
    const transcript = new Promise<TranscriptPage>(resolve => { resolveTranscript = resolve })
    let onEvent: ((event: ChatEvent) => void) | undefined
    const api = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'listChatTranscript') return () => transcript
        if (key === 'onChatEvent') return (listener: (event: ChatEvent) => void) => { onEvent = listener; return () => {} }
        if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') {
          return async () => []
        }
        if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
        if (key === 'isChatRunning') return async () => false
        if (key === 'getPendingPrompt') return async () => null
        return async () => undefined
      }
    }) as Window['api']
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => { root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:\\repo' })) })
    act(() => onEvent?.({
      type: 'user-message', agentId: 'agent-1',
      message: {
        id: 'delegation-incoming:d1',
        role: 'user',
        text: 'do the thing',
        createdAt: Date.now(),
        delegation: { id: 'd1', direction: 'incoming', peerAgentId: 'src-agent', peerName: 'Staff Agent' }
      }
    }))
    await act(async () => { resolveTranscript({ items: [], hasMore: false }); await transcript })

    const label = container.querySelector('.chat-delegation-label')
    expect(label).not.toBeNull()
    expect(label!.textContent).toContain('From session: Staff Agent')
    expect(container.querySelector('.chat-delegation-badge')!.textContent).toBe('delegation')
    expect(container.querySelector('.chat-text')!.textContent).toContain('do the thing')
  })

  it('restores the delegated label from the transcript after a reload', async () => {
    let resolveTranscript!: (page: TranscriptPage) => void
    const transcript = new Promise<TranscriptPage>(resolve => { resolveTranscript = resolve })
    const api = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'listChatTranscript') return () => transcript
        if (key === 'onChatEvent') return () => () => {}
        if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') {
          return async () => []
        }
        if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
        if (key === 'isChatRunning') return async () => false
        if (key === 'getPendingPrompt') return async () => null
        return async () => undefined
      }
    }) as Window['api']
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => {
      root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:\\repo' }))
      resolveTranscript({
        items: [{
          kind: 'message',
          message: {
            id: 'delegation-incoming:d2',
            role: 'user',
            text: 'do the thing',
            createdAt: 1,
            delegation: { id: 'd2', direction: 'incoming', peerAgentId: 'src-agent', peerName: 'Staff Agent' }
          }
        }],
        hasMore: false
      })
      await transcript
    })

    expect(container.querySelector('.chat-delegation-label')!.textContent).toContain('From session: Staff Agent')
    expect(container.querySelector('.chat-msg.delegation')).not.toBeNull()
  })

  it('does not label ordinary user messages or delegation results', async () => {
    let resolveTranscript!: (page: TranscriptPage) => void
    const transcript = new Promise<TranscriptPage>(resolve => { resolveTranscript = resolve })
    let onEvent: ((event: ChatEvent) => void) | undefined
    const api = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'listChatTranscript') return () => transcript
        if (key === 'onChatEvent') return (listener: (event: ChatEvent) => void) => { onEvent = listener; return () => {} }
        if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') {
          return async () => []
        }
        if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
        if (key === 'isChatRunning') return async () => false
        if (key === 'getPendingPrompt') return async () => null
        return async () => undefined
      }
    }) as Window['api']
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => { root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:\\repo' })) })
    act(() => onEvent?.({
      type: 'user-message', agentId: 'agent-1',
      message: { id: 'msg-plain', role: 'user', text: 'typed by hand', createdAt: Date.now() }
    }))
    act(() => onEvent?.({
      type: 'user-message', agentId: 'agent-1',
      message: {
        id: 'delegation-result:d3',
        role: 'user',
        text: '### Delegation result — Staff Agent',
        createdAt: Date.now(),
        delegation: { id: 'd3', direction: 'result', peerAgentId: 'a1', peerName: 'Staff Agent' }
      }
    }))
    await act(async () => { resolveTranscript({ items: [], hasMore: false }); await transcript })

    expect(container.querySelectorAll('.chat-delegation-label')).toHaveLength(0)
    expect(container.querySelectorAll('.chat-msg.delegation')).toHaveLength(0)
    expect(container.querySelectorAll('.chat-msg.user')).toHaveLength(2)
    expect(container.textContent).toContain('typed by hand')
    expect(container.textContent).toContain('Delegation result — Staff Agent')
  })

  it('wraps every tool call (clustered or lone) in a cluster group', async () => {
    let resolveTranscript!: (page: TranscriptPage) => void
    const transcript = new Promise<TranscriptPage>(resolve => { resolveTranscript = resolve })
    let onEvent: ((event: ChatEvent) => void) | undefined
    const api = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'listChatTranscript') return () => transcript
        if (key === 'onChatEvent') return (listener: (event: ChatEvent) => void) => { onEvent = listener; return () => {} }
        if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') {
          return async () => []
        }
        if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
        if (key === 'isChatRunning') return async () => false
        if (key === 'getPendingPrompt') return async () => null
        return async () => undefined
      }
    }) as Window['api']
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => { root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:\\repo' })) })
    await act(async () => { resolveTranscript({ items: [], hasMore: false }); await transcript })

    // Two tool calls back-to-back → one cluster.
    act(() => onEvent?.({ type: 'tool-start', agentId: 'agent-1', call: { id: 'tc-1', tool: 'bash', input: { command: 'ls' }, permission: 'allowed', output: 'a.txt' } }))
    act(() => onEvent?.({ type: 'tool-start', agentId: 'agent-1', call: { id: 'tc-2', tool: 'read', input: { file_path: 'a.txt' }, permission: 'allowed', output: 'hello' } }))

    // An assistant message in between breaks the run.
    act(() => onEvent?.({
      type: 'user-message', agentId: 'agent-1',
      message: { id: 'u-1', role: 'user', text: 'now run a single tool', createdAt: Date.now() }
    }))

    // Lone tool call after the message → not clustered.
    act(() => onEvent?.({ type: 'tool-start', agentId: 'agent-1', call: { id: 'tc-3', tool: 'bash', input: { command: 'pwd' }, permission: 'allowed', output: '/repo' } }))

    expect(container.querySelectorAll('.tool-cluster')).toHaveLength(2)
    expect(container.querySelectorAll('.tool-cluster .tool-call')).toHaveLength(3)
    expect(container.querySelectorAll('.tool-call:not(.tool-cluster .tool-call)')).toHaveLength(0)
    // The lone tool wraps in its own 1-tool cluster.
    const titles = Array.from(container.querySelectorAll('.tool-cluster-title')).map(n => n.textContent ?? '')
    expect(titles).toContain('Ran a command')
    expect(titles).toContain('Ran a command, read a.txt')
  })

  it('renders a background shell exit as a compact row, not the raw system sentence', async () => {
    const api = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'listChatTranscript') {
          return async () => ({
            items: [
              { kind: 'message', message: { id: 'u-1', role: 'user', text: 'render the film', createdAt: 1 } },
              {
                kind: 'message',
                message: {
                  id: 'bg-1', role: 'assistant', createdAt: 2,
                  text: '[background bash bg1] `cd /repo && node render.mjs films/a | tail -25` exited (code 0). Read its output with bash_output({ id: "bg1" }).',
                  notice: {
                    kind: 'background-shell', shellId: 'bg1',
                    command: 'cd /repo && node render.mjs films/a | tail -25', exitCode: 0
                  }
                }
              }
            ],
            hasMore: false
          })
        }
        if (key === 'onChatEvent') return () => () => {}
        if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') {
          return async () => []
        }
        if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
        if (key === 'isChatRunning') return async () => false
        if (key === 'getPendingPrompt') return async () => null
        return async () => undefined
      }
    }) as Window['api']
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => { root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:\repo' })) })

    const row = container.querySelector('.chat-bg-shell')
    expect(row).not.toBeNull()
    // The one-line row drops the `cd <project> &&` prefix and names the exit code.
    expect(row!.querySelector('.chat-bg-shell-cmd')?.textContent).toBe('node render.mjs films/a | tail -25')
    expect(row!.querySelector('.chat-bg-shell-meta')?.textContent).toBe('exit 0')
    // The model-facing sentence never reaches the feed.
    expect(container.textContent).not.toContain('bash_output')
    expect(container.textContent).not.toContain('[background bash bg1]')
  })

  it('adds a background shell row from the live message-appended event', async () => {
    let onEvent: ((event: ChatEvent) => void) | undefined
    const api = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'listChatTranscript') return async () => ({ items: [], hasMore: false })
        if (key === 'onChatEvent') return (listener: (event: ChatEvent) => void) => { onEvent = listener; return () => {} }
        if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') {
          return async () => []
        }
        if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
        if (key === 'isChatRunning') return async () => false
        if (key === 'getPendingPrompt') return async () => null
        return async () => undefined
      }
    }) as Window['api']
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => { root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:\repo' })) })
    act(() => onEvent?.({
      type: 'message-appended', agentId: 'agent-1',
      message: {
        id: 'bg-live', role: 'assistant', createdAt: 3,
        text: '[background bash bg9] `npm test` exited (code 1). Read its output with bash_output({ id: "bg9" }).',
        notice: { kind: 'background-shell', shellId: 'bg9', command: 'npm test', exitCode: 1 }
      }
    }))
    const row = container.querySelector('.chat-bg-shell.status-failed')
    expect(row).not.toBeNull()
    expect(row!.querySelector('.chat-bg-shell-meta')?.textContent).toBe('exit 1')
  })

  it('does not render an empty JSON body for a todowrite that cleared the list', async () => {
    const api = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'listChatTranscript') {
          return async () => ({
            items: [
              { kind: 'message', message: { id: 'u-1', role: 'user', text: 'clear todos', createdAt: 1 } },
              { kind: 'tool', tool: { id: 'tc-clear', tool: 'todowrite', input: { todos: [] }, permission: 'allowed', output: '[]' } }
            ],
            hasMore: false
          })
        }
        if (key === 'onChatEvent') return () => () => {}
        if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') {
          return async () => []
        }
        if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
        if (key === 'isChatRunning') return async () => false
        if (key === 'getPendingPrompt') return async () => null
        return async () => undefined
      }
    }) as Window['api']
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => { root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:\repo' })) })

    expect(container.querySelector('.tool-cluster-title')!.textContent).toBe('Cleared the todo list')
    // The step exists (the user can still see the call ran), but its body is
    // not a framed empty JSON box — there is nothing to show for todos=[].
    const step = container.querySelector('.tool-cluster-body > .tool-call')
    expect(step).not.toBeNull()
    expect(step!.querySelector('.tool-call-body')).toBeNull()
    expect(step!.querySelector('.tool-call-input')).toBeNull()
    expect(step!.querySelector('.tool-call-output')).toBeNull()
  })

  it('keeps every tool call wrapped in a cluster, collapsed by default even while running', async () => {
    let resolveTranscript!: (page: TranscriptPage) => void
    const transcript = new Promise<TranscriptPage>(resolve => { resolveTranscript = resolve })
    let onEvent: ((event: ChatEvent) => void) | undefined
    const api = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'listChatTranscript') return () => transcript
        if (key === 'onChatEvent') return (listener: (event: ChatEvent) => void) => { onEvent = listener; return () => {} }
        if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') {
          return async () => []
        }
        if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
        if (key === 'isChatRunning') return async () => false
        if (key === 'getPendingPrompt') return async () => null
        return async () => undefined
      }
    }) as Window['api']
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => { root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:\\repo' })) })
    await act(async () => { resolveTranscript({ items: [], hasMore: false }); await transcript })

    // Cluster: two pending tool calls — both must render collapsed.
    act(() => onEvent?.({ type: 'tool-start', agentId: 'agent-1', call: { id: 'tc-1', tool: 'bash', input: { command: 'ls' }, permission: 'pending' } }))
    act(() => onEvent?.({ type: 'tool-start', agentId: 'agent-1', call: { id: 'tc-2', tool: 'read', input: { file_path: 'a.txt' }, permission: 'pending' } }))
    const clusterCards = container.querySelectorAll('.tool-cluster .tool-call')
    expect(clusterCards).toHaveLength(2)
    for (const card of Array.from(clusterCards)) {
      expect((card as HTMLDetailsElement).open).toBe(false)
    }

    // First tool finishes — still collapsed.
    act(() => onEvent?.({ type: 'tool-result', agentId: 'agent-1', call: { id: 'tc-1', tool: 'bash', input: { command: 'ls' }, permission: 'allowed', output: 'a.txt' } }))
    const finishedCards = container.querySelectorAll('.tool-cluster .tool-call')
    for (const card of Array.from(finishedCards)) {
      // tc-2 may have its own open attribute (pending, collapsed) — the test is
      // that nothing auto-opened after tc-1 finished.
      expect((card as HTMLDetailsElement).open).toBe(false)
    }

    // An assistant message between the cluster and the next tool call breaks the run.
    act(() => onEvent?.({
      type: 'user-message', agentId: 'agent-1',
      message: { id: 'u-break', role: 'user', text: 'break', createdAt: Date.now() }
    }))

    // Even a lone tool call is wrapped in its own 1-tool cluster, so it stays
    // collapsed by default (same collapseWhileRunning rule as the multi-tool
    // clusters). The user clicks the cluster header to open the step.
    act(() => onEvent?.({ type: 'tool-start', agentId: 'agent-1', call: { id: 'tc-lone', tool: 'bash', input: { command: 'pwd' }, permission: 'pending' } }))
    const clusters = Array.from(container.querySelectorAll('.tool-cluster')) as HTMLElement[]
    expect(clusters).toHaveLength(2) // original 2-tool cluster + new 1-tool cluster
    const loneCluster = clusters[clusters.length - 1]
    expect(loneCluster.querySelector('.tool-cluster-title')!.textContent).toBe('Running pwd…')
    expect((loneCluster as HTMLDetailsElement).open).toBe(false)
    const loneCard = loneCluster.querySelector('.tool-call') as HTMLDetailsElement
    expect(loneCard.open).toBe(false)
  })

  it('clusters consecutive tool calls across the empty assistant messages the agent persists between tool batches (reload case)', async () => {
    // The agent's loop calls appendMessage at line 264/423/473 with
    // `if (textBuffer || calls.length > 0 || reasoningBuffer)`, so it can
    // persist an empty assistant_msg (no text, no reasoning) BETWEEN batches
    // of tool calls. On reload the transcript returns those empty rows
    // interleaved with the tool items, and the renderer used to scatter the
    // tools because each empty message broke the clusterToolRows run.
    let resolveTranscript!: (page: TranscriptPage) => void
    const transcript = new Promise<TranscriptPage>(resolve => { resolveTranscript = resolve })
    let onEvent: ((event: ChatEvent) => void) | undefined
    const api = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'listChatTranscript') return () => transcript
        if (key === 'onChatEvent') return (listener: (event: ChatEvent) => void) => { onEvent = listener; return () => {} }
        if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') {
          return async () => []
        }
        if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
        if (key === 'isChatRunning') return async () => false
        if (key === 'getPendingPrompt') return async () => null
        return async () => undefined
      }
    }) as Window['api']
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => { root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:\\repo' })) })

    // Simulate the persisted transcript: empty assistant_msg BETWEEN tool items.
    // Same shape the SessionRunner writes between tool batches.
    await act(async () => {
      resolveTranscript({
        items: [
          { kind: 'message', message: { id: 'u-1', role: 'user', text: 'do a thing', createdAt: Date.now() } },
          { kind: 'message', message: { id: 'a-empty-1', role: 'assistant', text: '', createdAt: Date.now() } },
          { kind: 'tool', tool: { id: 'tc-1', tool: 'bash', input: { command: 'ls' }, permission: 'allowed', output: 'a.txt' } },
          { kind: 'message', message: { id: 'a-empty-2', role: 'assistant', text: '', createdAt: Date.now() } },
          { kind: 'tool', tool: { id: 'tc-2', tool: 'read', input: { file_path: 'a.txt' }, permission: 'allowed', output: 'hello' } },
          { kind: 'message', message: { id: 'a-empty-3', role: 'assistant', text: '', createdAt: Date.now() } },
          { kind: 'tool', tool: { id: 'tc-3', tool: 'bash', input: { command: 'cat' }, permission: 'allowed', output: 'done' } }
        ],
        hasMore: false
      })
      await transcript
    })

    // No live tool events fired — this is a pure reload path. We never call
    // onEvent, only resolveTranscript.

    // All three tools must fold into ONE cluster despite the interleaved empty
    // assistant messages. Empty messages themselves render nothing (FeedMessage
    // drops them), so the cluster should look the same as on a fresh live run.
    expect(container.querySelectorAll('.tool-cluster')).toHaveLength(1)
    expect(container.querySelectorAll('.tool-cluster .tool-call')).toHaveLength(3)
    expect(container.querySelector('.tool-cluster-title')!.textContent).toBe('Ran 2 commands, read a.txt')
    expect((container.querySelector('.tool-cluster') as HTMLDetailsElement).open).toBe(false)
    // The empty assistant messages are dropped entirely from the rendered feed.
    expect(container.querySelectorAll('.chat-msg.assistant')).toHaveLength(0)
  })

  it('folds reasoning-only messages between tool calls into one cluster as thought steps', async () => {
    const api = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'listChatTranscript') {
          return async () => ({
            items: [
              { kind: 'message', message: { id: 'u-1', role: 'user', text: 'look around', createdAt: 1 } },
              { kind: 'message', message: { id: 'a-1', role: 'assistant', text: '', reasoning: 'Check the repo first.', createdAt: 2 } },
              { kind: 'tool', tool: { id: 'tc-1', tool: 'bash', input: { command: 'ls' }, permission: 'allowed', output: 'a.txt' } },
              { kind: 'message', message: { id: 'a-2', role: 'assistant', text: '', reasoning: 'Now read it.\nThen decide.', createdAt: 3 } },
              { kind: 'tool', tool: { id: 'tc-2', tool: 'read', input: { file_path: 'a.txt' }, permission: 'allowed', output: 'hi' } },
              { kind: 'message', message: { id: 'a-3', role: 'assistant', text: 'Done.', reasoning: 'Wrap up.', createdAt: 4 } },
              { kind: 'message', message: { id: 'a-4', role: 'assistant', text: '', reasoning: 'Lonely thought.', createdAt: 5 } }
            ],
            hasMore: false
          })
        }
        if (key === 'onChatEvent') return () => () => {}
        if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') {
          return async () => []
        }
        if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
        if (key === 'isChatRunning') return async () => false
        if (key === 'getPendingPrompt') return async () => null
        return async () => undefined
      }
    }) as Window['api']
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => { root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:\\repo' })) })

    expect(container.querySelectorAll('.tool-cluster')).toHaveLength(1)
    const steps = Array.from(container.querySelectorAll('.tool-cluster-body > .tool-call'))
    expect(steps.map(s => s.classList.contains('tool-thought') ? 'thought' : 'tool')).toEqual(['thought', 'tool', 'thought', 'tool'])
    expect(steps[2].querySelector('.tool-thought-preview')!.textContent).toBe('Now read it.')
    expect(container.querySelector('.tool-cluster-title')!.textContent).toBe('Ran a command, read a.txt')
    // A message with real text stays outside, and a thought with no tool after it stays a bubble.
    const bubbles = container.querySelectorAll('.chat-msg.assistant')
    expect(bubbles).toHaveLength(2)
    expect(bubbles[1].querySelector('.chat-reasoning')).not.toBeNull()
  })

  it('renders a persisted error as a card with a Retry button that calls retryChat', async () => {
    let resolveTranscript!: (page: TranscriptPage) => void
    const transcript = new Promise<TranscriptPage>(resolve => { resolveTranscript = resolve })
    const retryChat = vi.fn(async () => {})
    const api = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'listChatTranscript') return () => transcript
        if (key === 'onChatEvent') return () => () => {}
        if (key === 'retryChat') return retryChat
        if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') {
          return async () => []
        }
        if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
        if (key === 'isChatRunning') return async () => false
        if (key === 'getPendingPrompt') return async () => null
        return async () => undefined
      }
    }) as Window['api']
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => {
      root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:\\repo' }))
      resolveTranscript({
        items: [
          { kind: 'message', message: { id: 'm1', role: 'assistant', text: 'partial answer', createdAt: 1 } },
          { kind: 'error', error: { id: 'e1', message: 'API Error: 500', createdAt: 2, retryable: true } }
        ],
        hasMore: false
      })
      await transcript
    })

    const card = container.querySelector('.chat-error-card')
    expect(card).not.toBeNull()
    expect(card!.textContent).toContain('API Error: 500')
    const retry = card!.querySelector('.chat-error-retry') as HTMLButtonElement
    expect(retry).not.toBeNull()
    await act(async () => { retry.click() })
    expect(retryChat).toHaveBeenCalledWith('agent-1', 'e1')
  })

  it('hides the Retry button on a non-retryable error card', async () => {
    let resolveTranscript!: (page: TranscriptPage) => void
    const transcript = new Promise<TranscriptPage>(resolve => { resolveTranscript = resolve })
    const api = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'listChatTranscript') return () => transcript
        if (key === 'onChatEvent') return () => () => {}
        if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') {
          return async () => []
        }
        if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
        if (key === 'isChatRunning') return async () => false
        if (key === 'getPendingPrompt') return async () => null
        return async () => undefined
      }
    }) as Window['api']
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => {
      root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:\\repo' }))
      resolveTranscript({
        items: [{ kind: 'error', error: { id: 'e2', message: '[hook] prompt blocked', createdAt: 1, retryable: false } }],
        hasMore: false
      })
      await transcript
    })

    expect(container.querySelector('.chat-error-card')).not.toBeNull()
    expect(container.querySelector('.chat-error-retry')).toBeNull()
  })

  it('removes the error card when the error-removed event arrives', async () => {
    let resolveTranscript!: (page: TranscriptPage) => void
    const transcript = new Promise<TranscriptPage>(resolve => { resolveTranscript = resolve })
    let onEvent: ((event: ChatEvent) => void) | undefined
    const api = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'listChatTranscript') return () => transcript
        if (key === 'onChatEvent') return (listener: (event: ChatEvent) => void) => { onEvent = listener; return () => {} }
        if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') {
          return async () => []
        }
        if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
        if (key === 'isChatRunning') return async () => false
        if (key === 'getPendingPrompt') return async () => null
        return async () => undefined
      }
    }) as Window['api']
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => { root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:\\repo' })) })
    act(() => onEvent?.({ type: 'error', agentId: 'agent-1', message: 'API Error: 500', errorId: 'e9', retryable: true }))
    await act(async () => { resolveTranscript({ items: [], hasMore: false }); await transcript })
    expect(container.querySelector('.chat-error-card')).not.toBeNull()

    act(() => onEvent?.({ type: 'error-removed', agentId: 'agent-1', errorId: 'e9' }))
    expect(container.querySelector('.chat-error-card')).toBeNull()
  })
})

describe('ChatPanel fork button', () => {
  it('appears on a streamed answer once it is stored, and forks by the stored id', async () => {
    let onEvent: ((event: ChatEvent) => void) | undefined
    const api = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'listChatTranscript') return async () => ({
          items: [{ kind: 'message', message: { id: 'old', role: 'assistant', text: 'earlier', createdAt: 1 } }], hasMore: false
        })
        if (key === 'onChatEvent') return (listener: (event: ChatEvent) => void) => { onEvent = listener; return () => {} }
        if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') {
          return async () => []
        }
        if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
        if (key === 'isChatRunning') return async () => true
        if (key === 'getPendingPrompt') return async () => null
        return async () => undefined
      }
    }) as Window['api']
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    const onFork = vi.fn()
    const buttons = () => container.querySelectorAll<HTMLButtonElement>('[aria-label="Fork chat from here"]')

    await act(async () => { root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:/repo', onFork })) })
    expect(buttons()).toHaveLength(1)

    act(() => onEvent?.({ type: 'step-start', agentId: 'agent-1', step: 1 }))
    act(() => onEvent?.({ type: 'text-delta', agentId: 'agent-1', delta: 'new answer' }))
    await act(async () => { await new Promise(r => setTimeout(r, 50)) })
    expect(container.textContent).toContain('new answer')
    expect(buttons()).toHaveLength(1)

    act(() => onEvent?.({ type: 'assistant-stored', agentId: 'agent-1', messageId: 'stored-1' }))
    expect(buttons()).toHaveLength(2)
    act(() => buttons()[1].click())
    expect(onFork).toHaveBeenCalledExactlyOnceWith('stored-1')
  })
})

describe('ChatPanel reasoning across a tool call', () => {
  it('drops the output of an interrupted stream and shows a retry notice until the re-run streams', async () => {
    let resolveTranscript!: (page: TranscriptPage) => void
    const transcript = new Promise<TranscriptPage>(resolve => { resolveTranscript = resolve })
    let onEvent: ((event: ChatEvent) => void) | undefined
    const api = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'listChatTranscript') return () => transcript
        if (key === 'onChatEvent') return (listener: (event: ChatEvent) => void) => { onEvent = listener; return () => {} }
        if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') {
          return async () => []
        }
        if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
        if (key === 'isChatRunning') return async () => true
        if (key === 'getPendingPrompt') return async () => null
        return async () => undefined
      }
    }) as Window['api']
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => { root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:\repo' })) })
    await act(async () => { resolveTranscript({ items: [], hasMore: false }); await transcript })

    act(() => onEvent?.({ type: 'step-start', agentId: 'agent-1', step: 1 }))
    act(() => onEvent?.({ type: 'text-delta', agentId: 'agent-1', delta: 'half an answer' }))
    act(() => onEvent?.({
      type: 'tool-start', agentId: 'agent-1',
      call: { id: 'lost', tool: 'bash', input: { command: 'cat x' }, permission: 'pending' }
    }))
    await act(async () => { await new Promise(r => setTimeout(r, 50)) })
    expect(container.textContent).toContain('half an answer')
    expect(container.querySelectorAll('.tool-call').length).toBeGreaterThan(0)

    act(() => onEvent?.({
      type: 'step-discarded', agentId: 'agent-1', reason: 'interrupted', retry: { attempt: 1, of: 3 }, toolCallIds: ['lost']
    }))
    expect(container.textContent).not.toContain('half an answer')
    expect(container.querySelectorAll('.tool-call')).toHaveLength(0)
    expect(container.textContent).toContain('retrying (1/3)')

    act(() => onEvent?.({ type: 'step-start', agentId: 'agent-1', step: 1 }))
    act(() => onEvent?.({ type: 'text-delta', agentId: 'agent-1', delta: 'whole answer' }))
    await act(async () => { await new Promise(r => setTimeout(r, 50)) })
    expect(container.textContent).toContain('whole answer')
    expect(container.textContent).not.toContain('retrying (1/3)')
  })

  // A step streams its reasoning, then announces a tool call. The tool-start
  // arrives while the reasoning deltas are still sitting in the rAF buffer, so
  // the bubble must be flushed BEFORE the tool row is appended — otherwise the
  // rest of the reasoning lands in a second bubble after the tool, and one
  // thought reads as two (the second one cut).
  it('keeps one thought when a tool-start interrupts the reasoning stream', async () => {
    let resolveTranscript!: (page: TranscriptPage) => void
    const transcript = new Promise<TranscriptPage>(resolve => { resolveTranscript = resolve })
    let onEvent: ((event: ChatEvent) => void) | undefined
    const api = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'listChatTranscript') return () => transcript
        if (key === 'onChatEvent') return (listener: (event: ChatEvent) => void) => { onEvent = listener; return () => {} }
        if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') {
          return async () => []
        }
        if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
        if (key === 'isChatRunning') return async () => true
        if (key === 'getPendingPrompt') return async () => null
        return async () => undefined
      }
    }) as Window['api']
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => { root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:\repo' })) })
    await act(async () => { resolveTranscript({ items: [], hasMore: false }); await transcript })

    act(() => onEvent?.({ type: 'step-start', agentId: 'agent-1', step: 1 }))
    act(() => onEvent?.({ type: 'reasoning-delta', agentId: 'agent-1', delta: 'Let me check the file. ' }))
    // Let the animation frame fire, so the first half is committed as a bubble.
    await act(async () => { await new Promise(r => setTimeout(r, 50)) })
    // The tool call arrives, then the rest of the SAME thought keeps streaming.
    act(() => onEvent?.({
      type: 'tool-start', agentId: 'agent-1',
      call: { id: 'tool-1', tool: 'bash', input: { command: 'cat x' }, permission: 'pending' }
    }))
    act(() => onEvent?.({ type: 'reasoning-delta', agentId: 'agent-1', delta: 'Now I will edit it.' }))

    await act(async () => { await new Promise(r => setTimeout(r, 50)) })

    // The thought joins the tool's cluster as one step, whole, above the tool it announced.
    const steps = [...container.querySelectorAll('.tool-cluster-body > .tool-call')]
    expect(steps.map(s => s.classList.contains('tool-thought') ? 'thought' : 'tool')).toEqual(['thought', 'tool'])
    const thought = steps[0].querySelector('.tool-thought-text')!.textContent
    expect(thought).toContain('Let me check the file.')
    expect(thought).toContain('Now I will edit it.')
    expect(container.querySelectorAll('.chat-reasoning')).toHaveLength(0)
  })
  it('skipping a question ends the turn and closes the prompt', async () => {
    let resolveTranscript!: (page: TranscriptPage) => void
    const transcript = new Promise<TranscriptPage>(resolve => { resolveTranscript = resolve })
    let onEvent: ((event: ChatEvent) => void) | undefined
    const stopChat = vi.fn(async () => undefined)
    const api = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'listChatTranscript') return () => transcript
        if (key === 'onChatEvent') return (listener: (event: ChatEvent) => void) => { onEvent = listener; return () => {} }
        if (key === 'stopChat') return stopChat
        if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') {
          return async () => []
        }
        if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
        if (key === 'isChatRunning') return async () => true
        if (key === 'getPendingPrompt') return async () => null
        return async () => undefined
      }
    }) as Window['api']
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => { root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:\repo' })) })
    act(() => onEvent?.({
      type: 'prompt-request', agentId: 'agent-1', promptId: 'p1', kind: 'question',
      question: 'Which database?', options: [{ label: 'PostgreSQL' }], custom: true
    }))
    await act(async () => { resolveTranscript({ items: [], hasMore: false }); await transcript })

    const skip = container.querySelector<HTMLButtonElement>('.chat-prompt-skip')
    expect(skip).not.toBeNull()
    await act(async () => { skip!.click() })

    // Skip is the composer's Stop: it ends the turn. The prompt must close on
    // its own rather than wait for a `done` event that may never arrive.
    expect(stopChat).toHaveBeenCalledWith('agent-1')
    expect(container.querySelector('.chat-prompt')).toBeNull()
  })
  it('offers Skip on a multiple-select question', async () => {
    let resolveTranscript!: (page: TranscriptPage) => void
    const transcript = new Promise<TranscriptPage>(resolve => { resolveTranscript = resolve })
    let onEvent: ((event: ChatEvent) => void) | undefined
    const api = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'listChatTranscript') return () => transcript
        if (key === 'onChatEvent') return (listener: (event: ChatEvent) => void) => { onEvent = listener; return () => {} }
        if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') {
          return async () => []
        }
        if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
        if (key === 'isChatRunning') return async () => true
        if (key === 'getPendingPrompt') return async () => null
        return async () => undefined
      }
    }) as Window['api']
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => { root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:\repo' })) })
    act(() => onEvent?.({
      type: 'prompt-request', agentId: 'agent-1', promptId: 'p1', kind: 'question',
      question: 'Which databases?', options: [{ label: 'PostgreSQL' }, { label: 'SQLite' }], multiple: true
    }))
    await act(async () => { resolveTranscript({ items: [], hasMore: false }); await transcript })

    // The multi-select shape has one action row with Submit + Skip; Skip must be offered there
    // too, not only on the shapes that render a text input.
    const row = container.querySelector('.chat-prompt-actions')!
    expect(row.textContent).toContain('Submit')
    expect(row.querySelector('.chat-prompt-skip')).not.toBeNull()
  })
})

describe('ChatPanel todo card', () => {
  it('renders the todo list as a feed row above a pending question', async () => {
    let onEvent: ((event: ChatEvent) => void) | undefined
    const api = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'listChatTranscript') return async () => ({ items: [], hasMore: false })
        if (key === 'onChatEvent') return (listener: (event: ChatEvent) => void) => { onEvent = listener; return () => {} }
        if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') {
          return async () => []
        }
        if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
        if (key === 'isChatRunning') return async () => true
        if (key === 'getPendingPrompt') return async () => null
        return async () => undefined
      }
    }) as Window['api']
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => { root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:\repo' })) })
    act(() => onEvent?.({
      type: 'todo-updated', agentId: 'agent-1',
      todos: [
        { content: 'Add tokens', status: 'completed' },
        { content: 'Wire toggle', status: 'in_progress' },
        { content: 'Run tests', status: 'pending' }
      ]
    }))
    act(() => onEvent?.({
      type: 'prompt-request', agentId: 'agent-1', promptId: 'p1', kind: 'question',
      question: 'Where?', options: [{ label: 'Appearance' }], custom: true
    }))

    const feed = container.querySelector('.chat-feed-content')!
    const order = [...feed.children].map(el => el.className.split(' ')[0])
    expect(order.indexOf('chat-todo')).toBeGreaterThanOrEqual(0)
    expect(order.indexOf('chat-prompt')).toBe(order.indexOf('chat-todo') + 1)
    expect(container.querySelector('.chat-todo-count')!.textContent).toBe('1/3')
    expect(container.querySelector('.chat-todo-item.status-in_progress .spinning')).not.toBeNull()

    // Collapsed, the header keeps naming the active task.
    await act(async () => { container.querySelector<HTMLButtonElement>('.chat-todo-head')!.click() })
    expect(container.querySelector('.chat-todo-list')).toBeNull()
    expect(container.querySelector('.chat-todo-active')!.textContent).toBe('Wire toggle')

    act(() => onEvent?.({ type: 'todo-updated', agentId: 'agent-1', todos: [] }))
    expect(container.querySelector('.chat-todo')).toBeNull()
  })

  it('handles meow:composer-insert event to insert text into the composer', async () => {
    const api = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'listChatTranscript') return async () => ({ items: [], hasMore: false })
        if (key === 'onChatEvent') return () => () => {}
        if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') {
          return async () => []
        }
        if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
        if (key === 'isChatRunning') return async () => false
        if (key === 'getPendingPrompt') return async () => null
        return async () => undefined
      }
    }) as Window['api']
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => { root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:\\repo' })) })

    // Dispatch custom event for another agent — should be ignored
    act(() => {
      window.dispatchEvent(
        new CustomEvent('meow:composer-insert', {
          detail: { agentId: 'other-agent', text: 'ignored text' }
        })
      )
    })
    const textarea = container.querySelector<HTMLTextAreaElement>('textarea')!
    expect(textarea.value).toBe('')

    // Dispatch custom event for agent-1 — should insert text
    act(() => {
      window.dispatchEvent(
        new CustomEvent('meow:composer-insert', {
          detail: { agentId: 'agent-1', text: '```\necho "hello"\n```' }
        })
      )
    })
    expect(textarea.value).toBe('```\necho "hello"\n```')
  })
})

describe('ChatPanel answered questions', () => {
  it('shows an answered question outside the cluster and folds only its own echo into it', async () => {
    const user = (id: string, text: string) =>
      ({ kind: 'message' as const, message: { id, role: 'user' as const, text, createdAt: 1 } })
    const page: TranscriptPage = {
      items: [
        { kind: 'tool', tool: { id: 't1', tool: 'bash', input: { command: 'pwd' }, permission: 'allowed', output: 'x' } },
        {
          kind: 'tool',
          tool: {
            id: 'q1', tool: 'question', input: { question: 'Go on?', options: [{ label: 'Yes' }, { label: 'No' }] },
            permission: 'allowed', output: 'User answered: Yes', metadata: { answer: 'Yes' }
          }
        },
        user('echo', 'Yes'),
        { kind: 'message', message: { id: 'a1', role: 'assistant', text: 'ok', createdAt: 2 } },
        user('real', 'Yes')
      ],
      hasMore: false
    }
    const api = new Proxy({}, {
      get: (_target, key) => {
        if (key === 'listChatTranscript') return async () => page
        if (String(key).startsWith('on')) return () => () => {}
        if (key === 'getAgentVariants' || key === 'getChatTodos' || key === 'listCommands' || key === 'listModels') return async () => []
        if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
        if (key === 'isChatRunning') return async () => false
        if (key === 'getPendingPrompt') return async () => null
        return async () => undefined
      }
    }) as Window['api']
    Object.defineProperty(window, 'api', { configurable: true, value: api })
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => { root?.render(createElement(ChatPanel, { agentId: 'agent-1', cwd: 'C:\\repo' })) })

    const row = container.querySelector<HTMLElement>('.chat-answered')!
    expect(row.querySelector('.chat-answered-title')!.textContent).toContain('Go on?')
    expect(row.querySelector('li.selected')!.textContent).toBe('Yes')
    // The scroll anchor finds the answer by the echoed message's id.
    expect(row.dataset.chatMessageId).toBe('echo')
    expect(container.querySelectorAll('.tool-cluster .tool-call')).toHaveLength(1)
    const bubbles = Array.from(container.querySelectorAll<HTMLElement>('.chat-msg.user'))
    expect(bubbles.map(b => b.dataset.chatMessageId)).toEqual(['real'])
  })
})
