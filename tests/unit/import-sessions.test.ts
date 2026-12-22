import { beforeEach, describe, expect, it, vi } from 'vitest'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { AppDatabase } from '../../src/main/db/app-database'
import { importSessions } from '../../src/main/db/import-sessions'
import { SessionDbStore, legacySessionFile } from '../../src/main/agent/session-db-store'
import { serializeSessionJsonl } from '../../src/main/agent/session-records'
import type { StoredSession } from '../../src/main/agent/session'

const usage = { input: 1, output: 2, cacheRead: 3, cacheWrite: 4, cost: 0.25 }

function session(id: string, over: Partial<StoredSession> = {}): StoredSession {
  return {
    id, agentId: 'a1', projectPath: 'E:\\p', title: `T-${id}`, todos: [{ content: 'x', status: 'pending' }], usage,
    createdAt: 10, updatedAt: 20,
    items: [
      { kind: 'message', message: {
        id: 'm1', role: 'user', text: 'xin chào', createdAt: 15,
        images: [{ id: 'i', name: 'a.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,AAAA', size: 3 }],
        context: { note: 'N', state: { git: 'G' } }
      } },
      { kind: 'tool', tool: { id: 't1', tool: 'bash', input: { command: 'ls' }, permission: 'approved', output: 'a\0b' } },
      { kind: 'error', error: { id: 'e1', message: 'boom', createdAt: 18, retryable: true } }
    ],
    ...over
  }
}

describe('importSessions', () => {
  let dir: string
  beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'meow-import-sess-')) })

  function seed(s: StoredSession, folder?: string): string {
    const file = folder ? path.join(dir, 'projects', folder, `${s.id}.jsonl`) : legacySessionFile(dir, s.projectPath, s.id)!
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, serializeSessionJsonl(s))
    return file
  }
  function run(db = AppDatabase.memory()) {
    const log = vi.fn()
    importSessions(db, dir, log)
    return { db, log, store: new SessionDbStore(db) }
  }

  it('imports every field once and leaves the files unchanged', () => {
    const file = seed(session('s1'))
    seed(session('s2', { projectPath: '/other', agentId: 'a2' }))
    const before = readFileSync(file)
    const { db, log, store } = run()
    expect(store.get('s1')).toEqual(session('s1'))
    expect(store.get('s2')?.projectPath).toBe('/other')
    store.saveMeta('s1', { updatedAt: 30, title: 'renamed' })
    run(db)
    expect(new SessionDbStore(db).get('s1')?.title).toBe('renamed')
    expect(readFileSync(file).equals(before)).toBe(true)
    expect(log).not.toHaveBeenCalled()
  })

  it('takes updatedAt from the index, where touch() recorded it', () => {
    seed(session('s1'))
    writeFileSync(path.join(dir, 'sessions-index.json'), JSON.stringify([{ id: 's1', updatedAt: 500 }]))
    expect(run().store.get('s1')?.updatedAt).toBe(500)
  })

  it('keeps what is readable of damaged files and reports the rest', () => {
    const cut = seed(session('cut'))
    appendFileSync(cut, '{"type":"message","uuid":"u","mess')
    const odd = seed(session('odd'))
    appendFileSync(odd, '{"type":"message","uuid":"u","ts":1}\n{"type":"todos","ts":1,"todos":"bad"}\n')
    writeFileSync(path.join(path.dirname(cut), 'garbage.jsonl'), 'not json\n')
    const { store, log } = run()
    expect(store.get('cut')?.items).toHaveLength(3)
    expect(store.get('odd')?.items).toHaveLength(3)
    expect(store.get('odd')?.todos).toEqual([])
    expect(store.list()).toHaveLength(2)
    expect(log.mock.calls.map(c => c[0]).join('\n')).toMatch(/garbage\.jsonl[\s\S]*1 malformed|1 malformed[\s\S]*garbage\.jsonl/)
  })

  it('keeps the newer copy of a session stored twice', () => {
    seed(session('s', { title: 'old', updatedAt: 20 }), 'one')
    seed(session('s', { title: 'new', updatedAt: 40 }), 'two')
    const { store } = run()
    expect(store.list().map(e => e.title)).toEqual(['new'])
  })

  it('imports a sessions.json that was never split into files', () => {
    writeFileSync(path.join(dir, 'sessions.json'), JSON.stringify([session('s1')]))
    expect(run().store.get('s1')?.items).toHaveLength(3)
    expect(existsSync(path.join(dir, 'sessions.json.migrated-bak'))).toBe(true)
  })

  it('imports nothing on a fresh profile', () => {
    expect(run().store.list()).toEqual([])
  })

  it('rolls back completely when it fails, and works on the next run', () => {
    seed(session('s1'))
    const blocked = path.join(dir, 'projects', 'E--p', 'zz.jsonl')
    mkdirSync(blocked)
    const db = AppDatabase.memory()
    expect(() => run(db)).toThrow()
    expect(new SessionDbStore(db).list()).toEqual([])
    expect(readdirSync(path.dirname(blocked))).toHaveLength(2)
    expect(db.getMeta('import.sessions')).toBeUndefined()
  })
})
