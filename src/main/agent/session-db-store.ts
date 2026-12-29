import { rmSync } from 'node:fs'
import path from 'node:path'
import type { ChatTranscriptItem, TodoItem, TranscriptWindow, UsageSummary } from '../../shared/types'
import type { AppDatabase } from '../db/app-database'
import { encodeProjectPath } from '../project-encode'
import { isCompactionPair, itemId, itemsToArchive } from '../../shared/history'
import type { StoredSession } from './session'

/** A session without its transcript. */
export interface SessionRow extends Omit<StoredSession, 'items'> {
  messageCount: number
}

export interface MetaPatch {
  updatedAt: number
  title?: string
  todos?: TodoItem[]
  usage?: UsageSummary
}

interface LoadedSession {
  session: StoredSession
  /** Row key of each item, parallel to `session.items`. */
  seqs: number[]
}

type RawRow = Record<string, string | number>

const ROW_COLUMNS = 'id, agent_id, project_path, title, message_count, created_at, updated_at, usage, todos'

function toRow(raw: RawRow): SessionRow {
  const todos: unknown = JSON.parse(raw.todos as string)
  return {
    id: raw.id as string,
    agentId: raw.agent_id as string,
    projectPath: raw.project_path as string,
    title: raw.title as string,
    messageCount: raw.message_count as number,
    createdAt: raw.created_at as number,
    updatedAt: raw.updated_at as number,
    usage: JSON.parse(raw.usage as string) as UsageSummary,
    todos: Array.isArray(todos) ? todos as TodoItem[] : []
  }
}

/** Where a session lived before the database; null when its ids would leave `projects/`. */
export function legacySessionFile(userDataDir: string, projectPath: string, id: string): string | null {
  const root = path.join(userDataDir, 'projects')
  const file = path.join(root, encodeProjectPath(projectPath), `${id}.jsonl`)
  const rel = path.relative(root, file)
  return rel.startsWith('..') || path.isAbsolute(rel) ? null : file
}

/**
 * Sessions and their transcript items in the app database. Loaded sessions are
 * cached and returned by reference. Every write commits first and touches the
 * cached copy only afterwards, so memory never runs ahead of the disk.
 */
export class SessionDbStore {
  private loaded = new Map<string, LoadedSession>()

  /** `legacyDir` is the userData folder that may still hold pre-database session files. */
  constructor(private readonly db: AppDatabase, private readonly legacyDir?: string) {}

  list(): SessionRow[] {
    return (this.db.prepare(`SELECT ${ROW_COLUMNS} FROM sessions ORDER BY rowid`).all() as RawRow[]).map(toRow)
  }

  /** One agent's sessions, most recently updated first. */
  listForAgent(agentId: string): SessionRow[] {
    return (this.db
      .prepare(`SELECT ${ROW_COLUMNS} FROM sessions WHERE agent_id = ? ORDER BY updated_at DESC, rowid`)
      .all(agentId) as RawRow[]).map(toRow)
  }

  latestId(agentId: string): string | null {
    const row = this.db
      .prepare('SELECT id FROM sessions WHERE agent_id = ? ORDER BY updated_at DESC, rowid LIMIT 1')
      .get(agentId)
    return row ? row.id as string : null
  }

  maxUpdatedAt(): number {
    return (this.db.prepare('SELECT max(updated_at) AS ts FROM sessions').get()?.ts as number | null) ?? 0
  }

  has(id: string): boolean {
    return this.db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(id) !== undefined
  }

  /** The session without loading its transcript. */
  row(id: string): SessionRow | null {
    const raw = this.db.prepare(`SELECT ${ROW_COLUMNS} FROM sessions WHERE id = ?`).get(id) as RawRow | undefined
    return raw ? toRow(raw) : null
  }

  get(id: string): StoredSession | null {
    return this.load(id)?.session ?? null
  }

  /** A page of the history the user reads: the archive, then the live items it does not hold. */
  window(id: string, limit: number, beforeId?: string): TranscriptWindow {
    const seqOf = (table: 'session_items' | 'archived_items'): number | null => beforeId === undefined
      ? null
      : this.db.prepare(`SELECT min(seq) AS seq FROM ${table} WHERE session_id = ? AND item_id = ?`)
        .get(id, beforeId)?.seq as number | null
    // An archived anchor means the page ends before the live items start.
    const archivedAnchor = seqOf('archived_items')
    // One row more than asked for tells whether older items exist.
    const wanted = limit + 1
    const rows = archivedAnchor !== null ? [] : this.db.prepare(`
      SELECT json FROM session_items AS live WHERE session_id = ? AND seq <= ? AND NOT EXISTS
        (SELECT 1 FROM archived_items AS old WHERE old.session_id = live.session_id AND old.item_id = live.item_id)
      ORDER BY seq DESC LIMIT ?`).all(id, seqOf('session_items') ?? Number.MAX_SAFE_INTEGER, wanted)
    if (rows.length < wanted) {
      rows.push(...this.db
        .prepare('SELECT json FROM archived_items WHERE session_id = ? AND seq <= ? ORDER BY seq DESC LIMIT ?')
        .all(id, archivedAnchor ?? Number.MAX_SAFE_INTEGER, wanted - rows.length))
    }
    const items = rows.reverse().map(r => JSON.parse(r.json as string) as ChatTranscriptItem)
    if (items.length <= limit) return { items, hasMore: false }
    // A page never opens on a summary cut off from its marker.
    if (!isCompactionPair(items[0], items[1])) return { items: items.slice(1), hasMore: true }
    return { items, hasMore: this.hasOlder(id, itemId(items[0])) }
  }

  private hasOlder(id: string, itemIdAtStart: string): boolean {
    const older = (table: 'session_items' | 'archived_items'): boolean => this.db.prepare(`
      SELECT 1 FROM ${table} AS older JOIN ${table} AS first
        ON first.session_id = older.session_id AND older.seq < first.seq
      WHERE first.session_id = ? AND first.item_id = ? LIMIT 1`).get(id, itemIdAtStart) !== undefined
    if (this.isArchived(id, itemIdAtStart)) return older('archived_items')
    return older('session_items') || this.db.prepare('SELECT 1 FROM archived_items WHERE session_id = ? LIMIT 1').get(id) !== undefined
  }

  isArchived(id: string, itemIdToFind: string): boolean {
    return this.db.prepare('SELECT 1 FROM archived_items WHERE session_id = ? AND item_id = ?').get(id, itemIdToFind) !== undefined
  }

  removeArchived(id: string, itemIdToRemove: string): boolean {
    return this.db.prepare('DELETE FROM archived_items WHERE session_id = ? AND item_id = ?').run(id, itemIdToRemove).changes > 0
  }

  /** Drops an archived item and everything archived after it; does nothing when it is not archived. */
  cutArchive(id: string, fromItemId: string): void {
    this.db.prepare(`DELETE FROM archived_items WHERE session_id = ? AND seq >=
      (SELECT min(seq) FROM archived_items WHERE session_id = ? AND item_id = ?)`).run(id, id, fromItemId)
  }

  /** What compaction took out of the prompt, oldest first. */
  archived(id: string): ChatTranscriptItem[] {
    return this.db.prepare('SELECT json FROM archived_items WHERE session_id = ? ORDER BY seq').all(id)
      .map(r => JSON.parse(r.json as string) as ChatTranscriptItem)
  }

  create(session: StoredSession, archived: readonly ChatTranscriptItem[] = []): void {
    const seqs = session.items.map((_, i) => i)
    this.db.transaction(() => {
      this.db.prepare(`INSERT INTO sessions (${ROW_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        session.id, session.agentId, session.projectPath, session.title, session.items.length,
        session.createdAt, session.updatedAt, JSON.stringify(session.usage), JSON.stringify(session.todos)
      )
      session.items.forEach((item, i) => this.insertItem(session.id, i, item))
      archived.forEach((item, i) => this.insertArchived(session.id, i, item))
    })
    this.loaded.set(session.id, { session, seqs })
  }

  saveMeta(id: string, patch: MetaPatch): void {
    this.updateRow(id, patch, 0)
    this.applyMeta(id, patch)
  }

  appendItem(id: string, item: ChatTranscriptItem, patch: MetaPatch): void {
    const seq = this.db.transaction(() => {
      const next = this.db
        .prepare('SELECT coalesce(max(seq), -1) + 1 AS seq FROM session_items WHERE session_id = ?')
        .get(id)?.seq as number
      this.insertItem(id, next, item)
      this.updateRow(id, patch, 1)
      return next
    })
    const entry = this.loaded.get(id)
    if (entry) {
      entry.session.items.push(item)
      entry.seqs.push(seq)
    }
    this.applyMeta(id, patch)
  }

  /** Replaces the item at a transcript position. */
  updateItem(id: string, index: number, item: ChatTranscriptItem, patch: MetaPatch): void {
    const entry = this.require(id)
    this.db.transaction(() => {
      this.db.prepare('UPDATE session_items SET item_id = ?, json = ? WHERE session_id = ? AND seq = ?')
        .run(itemId(item), JSON.stringify(item), id, entry.seqs[index])
      this.updateRow(id, patch, 0)
    })
    entry.session.items = entry.session.items.map((it, i) => (i === index ? item : it))
    this.applyMeta(id, patch)
  }

  /** Removes the items at the given transcript positions. */
  deleteItems(id: string, indexes: readonly number[], patch: MetaPatch): void {
    const entry = this.require(id)
    this.db.transaction(() => {
      const remove = this.db.prepare('DELETE FROM session_items WHERE session_id = ? AND seq = ?')
      for (const index of indexes) remove.run(id, entry.seqs[index])
      this.updateRow(id, patch, -indexes.length)
    })
    const gone = new Set(indexes)
    entry.session.items = entry.session.items.filter((_, i) => !gone.has(i))
    entry.seqs = entry.seqs.filter((_, i) => !gone.has(i))
    this.applyMeta(id, patch)
  }

  replaceItems(id: string, items: ChatTranscriptItem[], patch: MetaPatch): void {
    const entry = this.require(id)
    const archived = new Set(this.db.prepare('SELECT item_id FROM archived_items WHERE session_id = ?').all(id).map(r => r.item_id as string))
    const dropped = itemsToArchive(archived, entry.session.items, items)
    this.db.transaction(() => {
      const next = this.db
        .prepare('SELECT coalesce(max(seq), -1) + 1 AS seq FROM archived_items WHERE session_id = ?')
        .get(id)?.seq as number
      dropped.forEach((item, i) => this.insertArchived(id, next + i, item))
      this.db.prepare('DELETE FROM session_items WHERE session_id = ?').run(id)
      items.forEach((item, i) => this.insertItem(id, i, item))
      this.updateRow(id, patch, items.length - entry.seqs.length)
    })
    entry.session.items = items
    entry.seqs = items.map((_, i) => i)
    this.applyMeta(id, patch)
  }

  remove(id: string): void {
    const row = this.row(id)
    if (!row) return
    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id)
    this.loaded.delete(id)
    // The pre-database copy must go too: a deleted chat may not survive on disk.
    const legacy = this.legacyDir ? legacySessionFile(this.legacyDir, row.projectPath, id) : null
    if (legacy) {
      try { rmSync(legacy, { force: true }) } catch { /* best effort */ }
    }
  }

  private load(id: string): LoadedSession | null {
    const cached = this.loaded.get(id)
    if (cached) return cached
    const row = this.row(id)
    if (!row) return null
    const rows = this.db.prepare('SELECT seq, json FROM session_items WHERE session_id = ? ORDER BY seq').all(id)
    const { messageCount: _count, ...meta } = row
    const entry: LoadedSession = {
      session: { ...meta, items: rows.map(r => JSON.parse(r.json as string) as ChatTranscriptItem) },
      seqs: rows.map(r => r.seq as number)
    }
    this.loaded.set(id, entry)
    return entry
  }

  private require(id: string): LoadedSession {
    const entry = this.load(id)
    if (!entry) throw new Error(`Session not found: ${id}`)
    return entry
  }

  private insertItem(id: string, seq: number, item: ChatTranscriptItem): void {
    this.db.prepare('INSERT INTO session_items (session_id, seq, item_id, json) VALUES (?, ?, ?, ?)')
      .run(id, seq, itemId(item), JSON.stringify(item))
  }

  private insertArchived(id: string, seq: number, item: ChatTranscriptItem): void {
    this.db.prepare('INSERT INTO archived_items (session_id, seq, item_id, json) VALUES (?, ?, ?, ?)')
      .run(id, seq, itemId(item), JSON.stringify(item))
  }

  private updateRow(id: string, patch: MetaPatch, countDelta: number): void {
    this.db.prepare(`
      UPDATE sessions SET updated_at = ?, message_count = message_count + ?,
        title = coalesce(?, title), todos = coalesce(?, todos), usage = coalesce(?, usage)
      WHERE id = ?`).run(
      patch.updatedAt, countDelta, patch.title ?? null,
      patch.todos ? JSON.stringify(patch.todos) : null, patch.usage ? JSON.stringify(patch.usage) : null, id
    )
  }

  private applyMeta(id: string, patch: MetaPatch): void {
    const session = this.loaded.get(id)?.session
    if (!session) return
    session.updatedAt = patch.updatedAt
    if (patch.title !== undefined) session.title = patch.title
    if (patch.todos) session.todos = patch.todos
    if (patch.usage) session.usage = patch.usage
  }
}
