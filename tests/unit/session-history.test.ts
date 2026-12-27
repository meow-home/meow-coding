import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppDatabase } from '../../src/main/db/app-database'
import { SessionDbStore } from '../../src/main/agent/session-db-store'
import { SessionStore } from '../../src/main/agent/session'
import { COMPACTION_MARKER, itemId as transcriptItemId } from '../../src/shared/history'
import { foldCompactions } from '../../src/renderer/src/components/chat/compactionFeed'
import type { ChatTranscriptItem } from '../../src/shared/types'

const msg = (id: string, role: 'user' | 'assistant', text = id, createdAt = 1): ChatTranscriptItem =>
  ({ kind: 'message', message: { id, role, text, createdAt } })
const tool = (id: string, output = 'full output'): ChatTranscriptItem =>
  ({ kind: 'tool', tool: { id, tool: 'read', input: {}, output, permission: 'allowed' } })
const pair = (n: number): ChatTranscriptItem[] => [msg(`m${n}`, 'user', COMPACTION_MARKER, 100 + n), msg(`s${n}`, 'assistant', `summary ${n}`, 100 + n)]

describe('history kept across compaction', () => {
  let db: AppDatabase
  let store: SessionStore
  let id: string
  const open = () => new SessionStore(new SessionDbStore(db))
  const add = (...items: ChatTranscriptItem[]) => {
    for (const it of items) {
      if (it.kind === 'message') store.appendMessage(id, it.message)
      else if (it.kind === 'tool') store.appendTool(id, it.tool)
      else store.appendError(id, it.error)
    }
  }
  const shown = (s = store) => s.transcript(id).map(transcriptItemId)
  const live = (s = store) => s.get(id)!.items.map(transcriptItemId)

  beforeEach(() => {
    db = AppDatabase.memory()
    store = open()
    id = store.create('a1', '/p').id
  })
  afterEach(() => db.close())

  it('shows every message after two compactions and a restart, while the model sees the short list', () => {
    add(msg('u1', 'user'), msg('a1', 'assistant'), msg('u2', 'user'), msg('a2', 'assistant'))
    store.replaceItems(id, [...pair(1), msg('u2', 'user'), msg('a2', 'assistant')])
    add(msg('u3', 'user'), msg('a3', 'assistant'))
    store.replaceItems(id, [...pair(2), msg('u3', 'user'), msg('a3', 'assistant')])
    const all = ['u1', 'a1', 'm1', 's1', 'u2', 'a2', 'm2', 's2', 'u3', 'a3']
    expect(shown()).toEqual(all)
    expect(live()).toEqual(['m2', 's2', 'u3', 'a3'])
    expect(shown(open())).toEqual(all)
    expect(live(open())).toEqual(['m2', 's2', 'u3', 'a3'])
  })

  it('keeps a turn compacted halfway in order, and undo removes all of it', () => {
    add(msg('u1', 'user'), msg('a1', 'assistant'), msg('u2', 'user'), msg('b1', 'assistant'), tool('t1'), msg('b2', 'assistant'))
    store.replaceItems(id, [...pair(1), msg('u2', 'user'), msg('b2', 'assistant')])
    expect(shown()).toEqual(['u1', 'a1', 'u2', 'b1', 't1', 'm1', 's1', 'b2'])
    store.truncateFromLastUser(id)
    expect(shown()).toEqual(['u1', 'a1', 'm1', 's1'])
    expect(shown(open())).toEqual(['u1', 'a1', 'm1', 's1'])
  })

  it('keeps the full tool output when truncation only cleared it for the model', () => {
    add(msg('u1', 'user'), msg('a1', 'assistant'), tool('t1'), msg('a2', 'assistant'))
    store.replaceItems(id, [msg('u1', 'user'), msg('a1', 'assistant'), tool('t1', 'cleared'), msg('a2', 'assistant')])
    const item = store.transcript(id)[2]
    expect(item.kind === 'tool' && item.tool.output).toBe('full output')
    expect(shown()).toEqual(['u1', 'a1', 't1', 'a2'])
  })

  it('pages back into the archive without splitting a summary from its marker', () => {
    add(msg('u1', 'user'), msg('a1', 'assistant'), msg('u2', 'user'))
    store.replaceItems(id, [...pair(1), msg('u2', 'user')])
    const last = store.transcriptWindow(id, { limit: 2 })
    expect(last.items.map(transcriptItemId)).toEqual(['m1', 's1', 'u2'])
    expect(last.hasMore).toBe(true)
    const older = store.transcriptWindow(id, { limit: 5, beforeId: 'm1' })
    expect(older.items.map(transcriptItemId)).toEqual(['u1', 'a1', 'm1'])
    expect(older.hasMore).toBe(false)
  })

  it('removes messages from the archive too, and deletes it with the session', async () => {
    add(msg('u1', 'user'), msg('a1', 'assistant'), msg('u2', 'user'))
    store.replaceItems(id, [...pair(1), msg('u2', 'user')])
    expect(store.hasMessage(id, 'u1')).toBe(true)
    store.removeMessage(id, 'u1')
    expect(shown(open())).toEqual(['a1', 'm1', 's1', 'u2'])
    store.delete(id)
    expect(db.prepare('SELECT count(*) AS n FROM archived_items').get()?.n).toBe(0)
  })

  it('removes the error card of a retried turn from the archive', () => {
    add(msg('u1', 'user'), { kind: 'error', error: { id: 'e1', message: 'boom', createdAt: 1 } } as ChatTranscriptItem, msg('u2', 'user'))
    store.replaceItems(id, [...pair(1), msg('u2', 'user')])
    expect(shown()).toEqual(['u1', 'e1', 'm1', 's1', 'u2'])
    expect(store.removeError(id, 'e1')).toBe(true)
    expect(shown()).toEqual(['u1', 'm1', 's1', 'u2'])
  })

  it('pages exactly like slicing the whole history, wherever the page falls', () => {
    add(msg('u1', 'user'), msg('a1', 'assistant'), msg('u2', 'user'), msg('b1', 'assistant'), tool('t1'), msg('b2', 'assistant'))
    store.replaceItems(id, [...pair(1), msg('u2', 'user'), msg('b2', 'assistant')])
    add(msg('u3', 'user'), msg('a3', 'assistant'))
    store.replaceItems(id, [...pair(2), msg('u3', 'user'), msg('a3', 'assistant')])
    const all = shown()
    expect(all).toEqual(['u1', 'a1', 'u2', 'b1', 't1', 'm1', 's1', 'b2', 'm2', 's2', 'u3', 'a3'])
    for (let limit = 1; limit <= all.length + 1; limit++) {
      for (const beforeId of [undefined, ...all]) {
        const end = beforeId ? all.indexOf(beforeId) + 1 : all.length
        let start = Math.max(0, end - limit)
        if (all[start]?.startsWith('s') && all[start - 1]?.startsWith('m') && start > 0) start--
        const page = store.transcriptWindow(id, { limit, beforeId })
        expect({ ids: page.items.map(transcriptItemId), hasMore: page.hasMore }).toEqual({ ids: all.slice(start, end), hasMore: start > 0 })
      }
    }
  })

  it('folds the marker and summary into one divider, but not a user who types the marker', () => {
    const rows = foldCompactions([msg('u1', 'user'), ...pair(1), msg('q', 'user', COMPACTION_MARKER, 5), msg('r', 'assistant', 'We fixed it', 900)], transcriptItemId)
    expect(rows).toEqual(['u1', { kind: 'compaction', id: 'm1', summary: 'summary 1' }, 'q', 'r'])
  })
})
