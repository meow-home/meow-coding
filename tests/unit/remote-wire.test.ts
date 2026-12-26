import { describe, expect, it } from 'vitest'
import type { AgentConfig, ChatEvent, ChatMessage, ChatTranscriptItem, PendingPromptInfo, ToolCallData } from '../../src/shared/types'
import {
  byteLength, cut, fitTranscript, MAX_PAGE_BYTES, toRemoteCall, toRemoteEvent, toRemoteMessage, toRemotePrompt, toRemoteSession
} from '../../src/main/remote/wire'
import { MAX_FRAME_BYTES, MAX_TOOL_CHARS } from '../../src/shared/remote-protocol'

const message = (extra: Partial<ChatMessage> = {}): ChatMessage => ({ id: 'm1', role: 'user', text: 'hi', createdAt: 5, ...extra })
const call = (extra: Partial<ToolCallData> = {}): ToolCallData => ({ id: 'c1', tool: 'bash', input: {}, permission: 'allowed', ...extra })

describe('messages', () => {
  it('sends only the listed fields, and what the user typed', () => {
    const wire = toRemoteMessage(message({
      text: '<system-reminder>\nsecret\n</system-reminder>\nexpanded',
      displayText: '/fix it',
      context: { note: 'cwd is C:/private', state: {} },
      delegation: { id: 'd', direction: 'incoming', peerAgentId: 'x', peerName: 'X' },
      tokens: { input: 1, output: 2 },
      images: [{ id: 'i', name: 'a.png', mimeType: 'image/png', dataUrl: 'data:AAAA', size: 9, path: 'C:/private/a.png' }],
      via: 'remote',
      ...{ addedLater: 'secret' }
    }))
    expect(wire).toEqual({
      id: 'm1', role: 'user', text: '/fix it', createdAt: 5, via: 'remote', images: [{ name: 'a.png', mimeType: 'image/png', size: 9 }]
    })
  })

  it('removes reminder blocks when there is no display text, or when it holds one too', () => {
    const text = 'a <system-reminder>secret</system-reminder> b'
    expect(toRemoteMessage(message({ text })).text).toBe('a b')
    expect(toRemoteMessage(message({ text: 'x', displayText: text })).text).toBe('a b')
  })

  it('shows a background shell notice instead of the text written for the model', () => {
    const wire = toRemoteMessage(message({ role: 'assistant', text: 'use bash_output', notice: { kind: 'background-shell', shellId: 's', command: 'npm test', exitCode: 1 } }))
    expect(wire.text).toContain('npm test')
    expect(wire.text).not.toContain('bash_output')
  })
})

describe('tool calls', () => {
  it('drops metadata and unknown fields, reminders in the output, and image paths', () => {
    expect(toRemoteCall(call({
      output: 'ok\n<system-reminder>secret</system-reminder>', metadata: { cwd: 'C:/private' },
      images: [{ path: 'C:\\private\\shot.png', mimeType: 'image/png', width: 1, height: 1 }],
      ...{ addedLater: 'secret' }
    }))).toEqual({ id: 'c1', tool: 'bash', input: {}, permission: 'allowed', output: 'ok\n', images: [{ name: 'shot.png', mimeType: 'image/png' }] })
  })

  it('cuts long strings, also nested ones, and says how much is missing', () => {
    const long = 'x'.repeat(MAX_TOOL_CHARS + 7)
    const wire = toRemoteCall(call({ input: { content: long, edits: [{ newText: long, line: 3 }] }, output: long }))
    const expected = 'x'.repeat(MAX_TOOL_CHARS) + '… [cut, 7 more characters]'
    expect(wire.output).toBe(expected)
    expect(wire.input).toEqual({ content: expected, edits: [{ newText: expected, line: 3 }] })
  })

  it('never cuts inside a surrogate pair', () => {
    expect(cut('ab😺cd', 3)).toBe('ab… [cut, 4 more characters]')
    expect(cut('ab😺cd', 4)).toBe('ab😺… [cut, 2 more characters]')
  })

  it('keeps a call with very many long strings small', () => {
    const edits = Array.from({ length: 200 }, () => ({ newText: 'é'.repeat(MAX_TOOL_CHARS) }))
    const wire = toRemoteCall(call({ input: { edits } }))
    expect(byteLength(wire)).toBeLessThan(MAX_FRAME_BYTES / 2)
    expect((wire.input.edits as unknown[]).length).toBe(200)
  })
})

describe('sessions and prompts', () => {
  it.each(['C:\\a\\web-shop', 'C:\\a\\web-shop\\', '/a/web-shop'])('names the project of %s by its folder only', cwd => {
    const agent: AgentConfig = { id: 'a1', name: 'Fix login', templateId: 'meow', cwd, kind: 'native', model: 'p/m', remote: true }
    expect(toRemoteSession(agent, 'idle', 7)).toEqual({
      id: 'a1', name: 'Fix login', project: 'web-shop', model: 'p/m', mode: 'build', status: 'idle', updatedAt: 7
    })
  })

  it('says nothing about a computer access request but that it waits', () => {
    const info: PendingPromptInfo = {
      promptId: 'p1', kind: 'computer-access', question: 'q', access: { reason: 'secret', apps: [{ id: 'x', name: 'Bank', tier: 'full' }] }
    }
    expect(toRemotePrompt(info)).toEqual({ promptId: 'p1', kind: 'computer-access' })
    expect(toRemoteEvent({ type: 'prompt-request', agentId: 'a1', ...info })).toEqual({ type: 'prompt-request', promptId: 'p1', kind: 'computer-access' })
  })
})

describe('events', () => {
  it('drops the agent id and internal detail', () => {
    expect(toRemoteEvent({ type: 'done', agentId: 'a1', reason: 'complete', cost: 3 })).toEqual({ type: 'done', reason: 'complete' })
    expect(toRemoteEvent({ type: 'compacted', agentId: 'a1', summary: 'secret' })).toEqual({ type: 'compacted' })
    expect(toRemoteEvent({ type: 'queue-updated', agentId: 'a1', queue: [{ id: 'q', text: 'raw', displayText: 'shown', images: [] }] }))
      .toEqual({ type: 'queue-updated', queue: [{ id: 'q', text: 'shown' }] })
  })

  it('does not send what v1 has no use for, and reloads where text was taken back', () => {
    expect(toRemoteEvent({ type: 'subagent-event', agentId: 'a1', taskId: 't', sub: 'start' })).toBeNull()
    expect(toRemoteEvent({ type: 'usage', agentId: 'a1', tokens: { input: 1, output: 1 }, sessionCost: 1, sessionTokens: { input: 1, output: 1 } })).toBeNull()
    expect(toRemoteEvent({ type: 'made-up', agentId: 'a1' } as unknown as ChatEvent)).toBeNull()
    expect(toRemoteEvent({ type: 'step-discarded', agentId: 'a1', reason: 'repetition' })).toBe('resync')
    expect(toRemoteEvent({ type: 'session-created', agentId: 'a1' })).toBe('resync')
  })
})

describe('fitTranscript', () => {
  const tool = (id: string, chars: number): ChatTranscriptItem => ({ kind: 'tool', tool: call({ id, output: 'x'.repeat(chars) }) })
  const ids = (page: { items: { kind: string }[] }) => page.items.map(i => (i as { tool?: { id: string } }).tool?.id)

  it('keeps everything that fits', () => {
    expect(fitTranscript([tool('1', 10), tool('2', 10)], false)).toMatchObject({ hasMore: false, items: [{ kind: 'tool' }, { kind: 'tool' }] })
  })

  it('drops the oldest items of a page that is too large', () => {
    const page = fitTranscript(Array.from({ length: 100 }, (_, i) => tool(String(i), MAX_TOOL_CHARS)), false)
    expect(page.hasMore).toBe(true)
    expect(ids(page).at(-1)).toBe('99')
    expect(page.items.length).toBeGreaterThan(10)
    expect(byteLength(page)).toBeLessThan(MAX_FRAME_BYTES)
  })

  it('cuts a single item harder instead of returning an empty page', () => {
    const page = fitTranscript([tool('old', 10), { kind: 'message', message: message({ text: 'ế'.repeat(100_000), reasoning: 'ế'.repeat(100_000) }) }], false, 50_000)
    expect(page.items.length).toBeGreaterThan(0)
    expect(byteLength(page)).toBeLessThan(51_000)
    expect(MAX_PAGE_BYTES).toBeLessThan(MAX_FRAME_BYTES)
  })
})
