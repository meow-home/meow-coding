import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { AppDatabase } from '../../src/main/db/app-database'
import { SessionDbStore } from '../../src/main/agent/session-db-store'
import { SessionStore } from '../../src/main/agent/session'
import { forkName } from '../../src/main/agent/session-fork'
import { ToolImageStore } from '../../src/main/tool-images'
import { COMPACTION_MARKER, itemId } from '../../src/shared/history'
import type { ChatTranscriptItem, TodoItem } from '../../src/shared/types'

const msg = (id: string, role: 'user' | 'assistant', text = id, createdAt = 1): ChatTranscriptItem =>
  ({ kind: 'message', message: { id, role, text, createdAt } })
const tool = (id: string, name = 'read', input: Record<string, unknown> = {}): ChatTranscriptItem =>
  ({ kind: 'tool', tool: { id, tool: name, input, output: 'ok', permission: 'allowed' } })
const pair = (n: number): ChatTranscriptItem[] =>
  [msg(`m${n}`, 'user', COMPACTION_MARKER, 100 + n), msg(`s${n}`, 'assistant', `summary ${n}`, 100 + n)]
const todo = (content: string, status: TodoItem['status'] = 'pending') => ({ content, status }) as TodoItem

describe('SessionStore.fork', () => {
  let db: AppDatabase
  let store: SessionStore
  let id: string
  const open = () => new SessionStore(new SessionDbStore(db))
  const add = (...items: ChatTranscriptItem[]) => {
    for (const it of items) {
      if (it.kind === 'message') store.appendMessage(id, it.message)
      else if (it.kind === 'tool') store.appendTool(id, it.tool)
    }
  }
  const fork = (through?: string) => store.fork(id, 'fork', { throughMessageId: through })!.id
  // Read through a fresh store, so the assertions see what reached the database.
  const shown = (sid: string) => open().transcript(sid).map(itemId)
  const live = (sid: string) => open().get(sid)!.items.map(itemId)

  beforeEach(() => {
    db = AppDatabase.memory()
    store = open()
    id = store.create('src', '/p').id
  })
  afterEach(() => db.close())

  it('copies up to and including the message, and the two sessions then go their own way', () => {
    add(msg('u1', 'user', 'First question'), msg('a1', 'assistant'), msg('u2', 'user'), msg('a2', 'assistant'))
    store.addUsage(id, { input: 5, output: 5, cacheRead: 0, cacheWrite: 0, cost: 1 })
    const f = fork('a1')
    expect(shown(f)).toEqual(['u1', 'a1'])
    expect(store.get(f)).toMatchObject({ agentId: 'fork', projectPath: '/p', title: 'First question', usage: { input: 0, cost: 0 } })
    store.appendMessage(f, { id: 'x', role: 'user', text: 'other way', createdAt: 2 })
    expect(shown(id)).toEqual(['u1', 'a1', 'u2', 'a2'])
    store.delete(id)
    expect(shown(f)).toEqual(['u1', 'a1', 'x'])
  })

  it('returns null for a message that is not in the session', () => {
    add(msg('u1', 'user'))
    expect(store.fork(id, 'fork', { throughMessageId: 'nope' })).toBeNull()
    expect(store.list('fork')).toEqual([])
  })

  it('copies the compacted history along with the short prompt', () => {
    add(msg('u1', 'user'), msg('a1', 'assistant'), msg('u2', 'user'), msg('a2', 'assistant'))
    store.replaceItems(id, [...pair(1), msg('u2', 'user'), msg('a2', 'assistant')])
    add(msg('u3', 'user'), msg('a3', 'assistant'))
    const whole = fork()
    expect(shown(whole)).toEqual(['u1', 'a1', 'm1', 's1', 'u2', 'a2', 'u3', 'a3'])
    expect(live(whole)).toEqual(['m1', 's1', 'u2', 'a2', 'u3', 'a3'])
    const part = fork('a2')
    expect(shown(part)).toEqual(['u1', 'a1', 'm1', 's1', 'u2', 'a2'])
    expect(live(part)).toEqual(['m1', 's1', 'u2', 'a2'])
  })

  it('gives the model the messages themselves when forking before the compaction', () => {
    add(msg('u1', 'user'), msg('a1', 'assistant'), msg('u2', 'user'), msg('a2', 'assistant'))
    store.replaceItems(id, [...pair(1)])
    const f = fork('a1')
    expect(shown(f)).toEqual(['u1', 'a1'])
    expect(live(f)).toEqual(['u1', 'a1'])
  })

  it('starts from the earlier summary when forking between two compactions', () => {
    add(msg('u1', 'user'), msg('a1', 'assistant'), msg('u2', 'user'), msg('a2', 'assistant'))
    store.replaceItems(id, [...pair(1), msg('u2', 'user'), msg('a2', 'assistant')])
    add(msg('u3', 'user'), msg('a3', 'assistant'))
    store.replaceItems(id, [...pair(2)])
    const f = fork('a2')
    expect(shown(f)).toEqual(['u1', 'a1', 'm1', 's1', 'u2', 'a2'])
    expect(live(f)).toEqual(['m1', 's1', 'u2', 'a2'])
  })

  it('keeps the request of a turn that was compacted halfway', () => {
    add(msg('u1', 'user'), msg('b1', 'assistant'), tool('t1'), msg('b2', 'assistant'))
    store.replaceItems(id, [...pair(1), msg('u1', 'user'), msg('b2', 'assistant')])
    add(msg('u2', 'user'), msg('a2', 'assistant'))
    store.replaceItems(id, [...pair(2)])
    const f = fork('b2')
    expect(shown(f)).toEqual(['u1', 'b1', 't1', 'm1', 's1', 'b2'])
    expect(live(f)).toEqual(['m1', 's1', 'u1', 'b2'])
  })

  it('drops the empty message of a step whose tools are still running', () => {
    add(msg('u1', 'user'), msg('a1', 'assistant', ''))
    expect(shown(fork())).toEqual(['u1'])
    expect(shown(id)).toEqual(['u1', 'a1'])
  })

  it('restores the todo list as it was at the message', () => {
    add(msg('u1', 'user'), msg('a1', 'assistant'), tool('t1', 'todowrite', { todos: [todo('one')] }), msg('a2', 'assistant'),
      tool('t2', 'todowrite', { todos: [todo('one', 'completed')] }), msg('a3', 'assistant'))
    store.setTodos(id, [todo('current')])
    expect(store.todos(fork('a1'))).toEqual([])
    expect(store.todos(fork('a2'))).toEqual([todo('one')])
    expect(store.todos(fork('a3'))).toEqual([])
    expect(store.todos(fork())).toEqual([todo('current')])
  })
})

describe('ToolImageStore.copyTo', () => {
  it('keeps the picture after the source session is deleted', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'meow-fork-img-'))
    try {
      const images = new ToolImageStore(root, bytes => ({ bytes, mimeType: 'image/png', width: 1, height: 1 }))
      const image = (await images.save('src', new Uint8Array([1, 2, 3]), 'image/png'))!
      const copy = images.copyTo('dst', image)
      images.removeSession('src')
      expect(existsSync(image.path)).toBe(false)
      expect(images.load(copy.path)).toBe('AQID')
      expect(images.copyTo('dst2', image)).toEqual(image)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('forkName', () => {
  it('numbers forks instead of stacking the suffix', () => {
    expect(forkName('Fix login', ['Fix login'])).toBe('Fix login (fork)')
    expect(forkName('Fix login', ['Fix login', 'Fix login (fork)'])).toBe('Fix login (fork 2)')
    expect(forkName('Fix login (fork 2)', ['Fix login (fork)', 'Fix login (fork 2)'])).toBe('Fix login (fork 3)')
  })
})
