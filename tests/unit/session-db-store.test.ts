import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { AppDatabase } from '../../src/main/db/app-database'
import { SessionDbStore, legacySessionFile } from '../../src/main/agent/session-db-store'
import { itemId, SessionStore, type StoredSession } from '../../src/main/agent/session'
import type { ChatTranscriptItem } from '../../src/shared/types'

const message = (id: string, role: 'user' | 'assistant' = 'user', text = `text ${id}`): ChatTranscriptItem =>
  ({ kind: 'message', message: { id, role, text, createdAt: 1 } })
const tool = (id: string): ChatTranscriptItem =>
  ({ kind: 'tool', tool: { id, tool: 'bash', input: { a: 1 }, permission: 'approved' } })

function session(id: string, items: ChatTranscriptItem[] = [], agentId = 'a1'): StoredSession {
  return {
    id, agentId, projectPath: '/p', title: `T-${id}`, items, todos: [],
    usage: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, cost: 0.5 }, createdAt: 10, updatedAt: 20
  }
}

describe('SessionDbStore', () => {
  let db: AppDatabase
  beforeEach(() => { db = AppDatabase.memory() })
  afterEach(() => db.close())

  /** What a fresh start of the app would read. */
  const reload = (id: string): StoredSession | null => new SessionDbStore(db).get(id)

  it('lists summaries, reads one session and returns null for a missing one', () => {
    const store = new SessionDbStore(db)
    store.create(session('s1', [message('m1'), tool('t1')]))
    store.create(session('s2', [], 'a2'))
    expect(store.list().map(e => [e.id, e.agentId, e.messageCount, e.usage.cost])).toEqual([['s1', 'a1', 2, 0.5], ['s2', 'a2', 0, 0.5]])
    expect(reload('s1')).toEqual(session('s1', [message('m1'), tool('t1')]))
    expect(store.get('missing')).toBeNull()
    expect(store.latestId('nobody')).toBeNull()
  })

  it('reads the same session after every kind of change', () => {
    const store = new SessionDbStore(db)
    store.create(session('s', [message('a'), message('b'), tool('c'), message('d')]))
    const check = (ids: string[], updatedAt: number): void => {
      const cached = store.get('s')!
      expect(cached.items.map(itemId)).toEqual(ids)
      expect(cached.updatedAt).toBe(updatedAt)
      expect(reload('s')).toEqual(cached)
      expect(store.row('s')?.messageCount).toBe(ids.length)
    }
    store.deleteItems('s', [1], { updatedAt: 21 })
    check(['a', 'c', 'd'], 21)
    store.appendItem('s', message('e'), { updatedAt: 22, title: 'New' })
    check(['a', 'c', 'd', 'e'], 22)
    store.updateItem('s', 2, message('d', 'user', 'changed'), { updatedAt: 23 })
    check(['a', 'c', 'd', 'e'], 23)
    store.deleteItems('s', [2, 3], { updatedAt: 24 })
    check(['a', 'c'], 24)
    store.appendItem('s', message('f'), { updatedAt: 25 })
    check(['a', 'c', 'f'], 25)
    store.replaceItems('s', [message('x'), message('f')], { updatedAt: 26 })
    check(['x', 'f'], 26)
    store.saveMeta('s', { updatedAt: 27, todos: [{ content: 'do', status: 'pending' }], usage: { input: 9, output: 9, cacheRead: 9, cacheWrite: 9, cost: 9 } })
    check(['x', 'f'], 27)
    expect(reload('s')?.title).toBe('New')
  })

  it('changes only the addressed item when ids repeat', () => {
    const store = new SessionDbStore(db)
    store.create(session('s', [message('same', 'user', '1'), message('same', 'user', '2'), message('same', 'user', '3')]))
    store.updateItem('s', 1, message('same', 'user', 'two'), { updatedAt: 21 })
    store.deleteItems('s', [0], { updatedAt: 22 })
    expect(reload('s')?.items.map(i => i.kind === 'message' && i.message.text)).toEqual(['two', '3'])
  })

  it('appends to a session that is not loaded', () => {
    new SessionDbStore(db).create(session('s', [message('a')]))
    const store = new SessionDbStore(db)
    store.appendItem('s', message('b'), { updatedAt: 21 })
    expect(store.get('s')?.items.map(itemId)).toEqual(['a', 'b'])
  })

  it('leaves the cache and the rows unchanged when a write fails', () => {
    const store = new SessionDbStore(db)
    store.create(session('s', [message('a'), message('b')]))
    const before = structuredClone(store.get('s'))
    // The last statement of each change fails, after its item writes went through.
    db.exec("CREATE TRIGGER fail BEFORE UPDATE ON sessions BEGIN SELECT raise(ABORT, 'disk'); END")
    const patch = { updatedAt: 99, title: 'X' }
    for (const change of [
      () => store.appendItem('s', message('c'), patch),
      () => store.updateItem('s', 0, message('z'), patch),
      () => store.deleteItems('s', [0], patch),
      () => store.replaceItems('s', [], patch),
      () => store.saveMeta('s', patch)
    ]) {
      expect(change).toThrow('disk')
      expect(store.get('s')).toEqual(before)
      expect(reload('s')).toEqual(before)
    }
  })

  it('windows exactly like slicing the transcript', () => {
    const items = Array.from({ length: 9 }, (_, i) => (i % 3 === 2 ? tool(`i${i}`) : message(`i${i}`)))
    items.push(message('i4', 'user', 'repeated id'))
    const store = new SessionDbStore(db)
    store.create(session('s', items))
    // Gaps in seq must not matter.
    store.deleteItems('s', [1, 6], { updatedAt: 21 })
    const now = store.get('s')!.items
    for (const limit of [1, 2, 3, 7, 8, 9, 50]) {
      for (const beforeId of [undefined, 'unknown', ...now.map(itemId)]) {
        const index = beforeId ? now.findIndex(it => itemId(it) === beforeId) : -1
        const end = index < 0 ? now.length : index + 1
        const start = Math.max(0, end - limit)
        expect(store.window('s', limit, beforeId)).toEqual({ items: now.slice(start, end), hasMore: start > 0 })
      }
    }
    expect(store.window('missing', 5)).toEqual({ items: [], hasMore: false })
  })

  it('opens a session without loading its transcript', () => {
    new SessionDbStore(db).create(session('s', [message('a')]))
    const inner = new SessionDbStore(db)
    const get = vi.spyOn(inner, 'get')
    const store = new SessionStore(inner)
    const id = store.latestId('a1')!
    expect(store.has(id)).toBe(true)
    expect(store.summary(id)?.messageCount).toBe(1)
    expect(store.transcriptWindow(id).items).toHaveLength(1)
    store.todos(id)
    store.getUsage(id)
    store.touch(id)
    expect(get).not.toHaveBeenCalled()
  })

  it('orders new updates after stored ones even when the clock went back', () => {
    new SessionDbStore(db).create({ ...session('future'), updatedAt: Date.now() + 1e9 })
    const store = new SessionStore(new SessionDbStore(db))
    const created = store.create('a1', '/p')
    expect(store.latestId('a1')).toBe(created.id)
  })
})

describe('SessionDbStore files', () => {
  let dir: string
  beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'meow-sdb-')) })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('survives closing and reopening the file', () => {
    const file = path.join(dir, 'meow.db')
    const first = new AppDatabase(file)
    first.open()
    new SessionDbStore(first).create(session('s', [message('a', 'user', 'nul \0 and 😀')]))
    first.close()
    const second = new AppDatabase(file)
    second.open()
    expect(new SessionDbStore(second).get('s')).toEqual(session('s', [message('a', 'user', 'nul \0 and 😀')]))
    second.close()
  })

  it('removes the rows and the legacy file of a deleted session', () => {
    const db = AppDatabase.memory()
    const legacy = legacySessionFile(dir, '/p', 's')!
    mkdirSync(path.dirname(legacy), { recursive: true })
    writeFileSync(legacy, 'x')
    const store = new SessionDbStore(db, dir)
    store.create(session('s', [message('a')]))
    store.create(session('other', [message('a')]))
    store.remove('s')
    store.remove('missing')
    expect(store.get('s')).toBeNull()
    expect(db.prepare('SELECT count(*) AS n FROM session_items').get()?.n).toBe(1)
    expect(existsSync(legacy)).toBe(false)
  })

  it('never resolves a legacy file outside projects/', () => {
    expect(legacySessionFile(dir, '/p', '../../../evil')).toBeNull()
    expect(legacySessionFile(dir, '..', '../evil')).toBeNull()
  })
})
