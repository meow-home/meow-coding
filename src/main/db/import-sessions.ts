import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { ChatTranscriptItem } from '../../shared/types'
import { DEFAULT_SESSION_TITLE, itemId, type StoredSession } from '../agent/session'
import { SessionDbStore } from '../agent/session-db-store'
import { migrateSessions, type SessionIndexEntry } from '../agent/session-migrate'
import { parseSessionJsonl } from '../agent/session-records'
import type { AppDatabase } from './app-database'
import { importOnce, readLegacyArray } from './legacy-import'

const time = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

function hasId(item: ChatTranscriptItem): boolean {
  try {
    return typeof itemId(item) === 'string'
  } catch {
    return false
  }
}

function listSessionFiles(root: string): string[] {
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true })
    .filter(dir => dir.isDirectory())
    .flatMap(dir => readdirSync(path.join(root, dir.name))
      .filter(name => name.endsWith('.jsonl'))
      .map(name => path.join(root, dir.name, name)))
}

/**
 * One-time import of the per-session `.jsonl` files (and, before them, of the
 * single `sessions.json`). The `.jsonl` files are left as they are.
 */
export function importSessions(db: AppDatabase, userDataDir: string, log: (message: string) => void): void {
  importOnce(db, 'import.sessions', () => {
    // Must not fail silently: the import below would be marked done without it.
    migrateSessions(userDataDir)

    // touch() only ever recorded its timestamp in the index.
    const touched = new Map(
      readLegacyArray<SessionIndexEntry>(path.join(userDataDir, 'sessions-index.json'), log)
        .filter(e => e && typeof e === 'object')
        .map(e => [e.id, e.updatedAt])
    )
    const store = new SessionDbStore(db)
    const expected = new Map<string, number>()
    for (const file of listSessionFiles(path.join(userDataDir, 'projects'))) {
      const text = readFileSync(file, 'utf-8')
      let parsed: StoredSession | null = null
      try {
        parsed = parseSessionJsonl(text)
      } catch { /* reported below */ }
      if (!parsed || typeof parsed.id !== 'string' || !parsed.id) {
        log(`legacy session is not readable, skipped: ${file}`)
        continue
      }
      const items = parsed.items.filter(hasId)
      if (items.length < parsed.items.length) {
        log(`legacy session has ${parsed.items.length - items.length} malformed items, dropped: ${file}`)
      }
      const createdAt = time(parsed.createdAt, Date.now())
      const session: StoredSession = {
        id: parsed.id,
        agentId: String(parsed.agentId ?? ''),
        projectPath: String(parsed.projectPath ?? ''),
        title: String(parsed.title ?? DEFAULT_SESSION_TITLE),
        items,
        todos: parsed.todos,
        usage: parsed.usage ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
        createdAt,
        updatedAt: time(touched.get(parsed.id), time(parsed.updatedAt, createdAt))
      }
      const other = store.row(session.id)
      if (other) {
        log(`legacy session ${session.id} exists twice; keeping the newer copy`)
        if (other.updatedAt >= session.updatedAt) continue
        store.remove(session.id)
      }
      store.create(session)
      expected.set(session.id, items.length)
    }

    const stored = db.prepare(
      'SELECT s.id, s.message_count AS count, (SELECT count(*) FROM session_items i WHERE i.session_id = s.id) AS items FROM sessions s'
    ).all()
    const complete = stored.length === expected.size &&
      stored.every(r => r.items === expected.get(r.id as string) && r.count === r.items)
    if (!complete) throw new Error('The imported sessions do not match the session files.')
  })
}
