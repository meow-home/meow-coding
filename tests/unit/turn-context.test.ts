import { describe, expect, it } from 'vitest'
import { lastContextState, rebaseContext, renderContext, renderContextUpdate } from '../../src/main/agent/turn-context'
import { COMPACTION_MARKER } from '../../src/main/agent/compact'
import type { ChatMessage, ChatTranscriptItem, ChatTurnContext, ToolCallData } from '../../src/shared/types'

function message(role: ChatMessage['role'], text: string, context?: ChatTurnContext): ChatMessage {
  return { id: `m-${text}`, role, text, createdAt: 1, ...(context ? { context } : {}) }
}

function userItem(text: string, context?: ChatTurnContext): ChatTranscriptItem {
  return { kind: 'message', message: message('user', text, context) }
}

function assistantItem(text: string, context?: ChatTurnContext): ChatTranscriptItem {
  return { kind: 'message', message: message('assistant', text, context) }
}

function toolItem(): ChatTranscriptItem {
  const tool: ToolCallData = { id: 't1', tool: 'read', input: {}, permission: 'allowed' }
  return { kind: 'tool', tool }
}

describe('renderContext', () => {
  it('renders the full baseline in one system-reminder, sections in order', () => {
    const state = {
      environment: 'Environment: platform=win32, shell=cmd.exe, cwd=C:\\proj, date=2026-12-21',
      git: 'Git: on main, 2 dirty file(s).',
      memory: 'Memory index (C:\\proj\\.meow\\memory\\MEMORY.md):\n- [A](a.md) — a hook',
      browser: 'Browsers: two backends.\nNow: built-in browser (settings default).'
    }
    expect(renderContext(state)).toBe(
      '<system-reminder>\n' +
      `${state.environment}\n\n${state.git}\n\n${state.memory}\n\n${state.browser}\n` +
      '</system-reminder>'
    )
  })

  it('skips absent sections and keeps the canonical order', () => {
    const out = renderContext({ memory: 'Memory index (m):\n- x', environment: 'Environment: x', git: '' })
    expect(out).toBe('<system-reminder>\nEnvironment: x\n\nMemory index (m):\n- x\n</system-reminder>')
  })
})

describe('renderContextUpdate', () => {
  const environment = 'Environment: platform=win32, shell=cmd.exe, cwd=C:\\proj, date=2026-12-21'

  it('sends a changed section, an added section and a removed section', () => {
    const prev = {
      environment,
      git: 'Git: on main, 1 dirty file(s).',
      memory: 'Memory index (m):\n- old'
    }
    const next = {
      environment,
      git: 'Git: on main, 2 dirty file(s).',
      browser: 'Browsers: two backends.'
    }
    expect(renderContextUpdate(prev, next)).toBe(
      '<system-reminder>\n' +
      'Context update (replaces the earlier values):\n' +
      'Git: on main, 2 dirty file(s).\n\n' +
      'No longer applies: memory\n\n' +
      'Browsers: two backends.\n' +
      '</system-reminder>'
    )
  })

  it('returns null when nothing changed', () => {
    const state = { environment, git: 'Git: on main, 1 dirty file(s).' }
    expect(renderContextUpdate(state, { ...state })).toBeNull()
    expect(renderContextUpdate({}, {})).toBeNull()
  })
})

describe('lastContextState', () => {
  it('returns the newest stored state and skips messages without context', () => {
    const items: ChatTranscriptItem[] = [
      userItem('first', { note: 'n1', state: { environment: 'Environment: a' } }),
      assistantItem('answer'),
      userItem('second', { note: 'n2', state: { environment: 'Environment: b' } }),
      assistantItem('answer 2'),
      toolItem(),
      userItem('third')
    ]
    expect(lastContextState(items)).toEqual({ environment: 'Environment: b' })
  })

  it('returns undefined when no message carries a context', () => {
    expect(lastContextState([userItem('hi'), assistantItem('hello'), toolItem()])).toBeUndefined()
    expect(lastContextState([])).toBeUndefined()
  })
})

describe('rebaseContext', () => {
  const newest = {
    environment: 'Environment: platform=win32, shell=cmd.exe, cwd=C:\\proj, date=2026-12-21',
    git: 'Git: on main, 3 dirty file(s).'
  }

  it('rebases onto the compaction marker and strips later contexts', () => {
    const items: ChatTranscriptItem[] = [
      userItem(COMPACTION_MARKER),
      assistantItem('summary'),
      userItem('kept request', { note: 'old note', state: { environment: 'Environment: stale' } }),
      assistantItem('kept answer'),
      userItem('later request', { note: 'later note', state: newest })
    ]
    const snapshot = JSON.parse(JSON.stringify(items))
    const out = rebaseContext(items)

    expect(out).not.toBe(items)
    expect(out[0]).toEqual({
      kind: 'message',
      message: {
        ...message('user', COMPACTION_MARKER),
        context: { note: renderContext(newest), state: newest }
      }
    })
    expect(out[1]).toBe(items[1])
    expect(out[2]).not.toBe(items[2])
    expect((out[2] as { kind: 'message'; message: ChatMessage }).message.context).toBeUndefined()
    expect((out[4] as { kind: 'message'; message: ChatMessage }).message.context).toBeUndefined()
    expect(out[4]).not.toBe(items[4])
    // The input is untouched.
    expect(JSON.parse(JSON.stringify(items))).toEqual(snapshot)
  })

  it('rebases onto the first kept request when there is no compaction marker', () => {
    const items: ChatTranscriptItem[] = [
      userItem('plain request'),
      assistantItem('answer'),
      userItem('next request', { note: 'old note', state: newest })
    ]
    const out = rebaseContext(items)
    expect((out[0] as { kind: 'message'; message: ChatMessage }).message.context).toEqual({
      note: renderContext(newest),
      state: newest
    })
    expect((out[2] as { kind: 'message'; message: ChatMessage }).message.context).toBeUndefined()
    expect((items[0] as { kind: 'message'; message: ChatMessage }).message.context).toBeUndefined()
  })

  it('uses the given state when the items no longer hold one', () => {
    const items: ChatTranscriptItem[] = [userItem(COMPACTION_MARKER), assistantItem('summary')]
    const out = rebaseContext(items, newest)
    expect((out[0] as { kind: 'message'; message: ChatMessage }).message.context).toEqual({
      note: renderContext(newest),
      state: newest
    })
    expect(out[1]).toBe(items[1])
    expect((items[0] as { kind: 'message'; message: ChatMessage }).message.context).toBeUndefined()
  })

  it('returns items unchanged when no state exists', () => {
    const items: ChatTranscriptItem[] = [userItem('hi'), assistantItem('hello')]
    expect(rebaseContext(items)).toBe(items)
  })

  it('returns items unchanged when there is no user message', () => {
    const items: ChatTranscriptItem[] = [assistantItem('hello', { note: 'n', state: newest })]
    expect(rebaseContext(items)).toBe(items)
  })
})
