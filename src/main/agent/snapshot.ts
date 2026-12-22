import { readFileSync, writeFileSync } from 'node:fs'
import type { AppDatabase } from '../db/app-database'

export interface SnapshotFile {
  filePath: string
  content: string
}

export interface SnapshotTurn {
  agentId: string
  ts: number
  before: Record<string, string>
  after: Record<string, string>
}

export const MAX_SNAPSHOTS = 50

function toBlob(text: string | undefined): Buffer | null {
  return text === undefined ? null : Buffer.from(text, 'utf-8')
}

function fromBlob(blob: Uint8Array): string {
  return Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength).toString('utf-8')
}

export class SnapshotStore {
  private buffer = new Map<string, Map<string, string>>()

  constructor(private db: AppDatabase) {}

  private insertTurn(turn: SnapshotTurn): void {
    const { lastInsertRowid } = this.db
      .prepare('INSERT INTO snapshot_turns (agent_id, ts) VALUES (?, ?)')
      .run(turn.agentId, turn.ts)
    const insertFile = this.db.prepare('INSERT INTO snapshot_files (turn_id, path, before, after) VALUES (?, ?, ?, ?)')
    for (const filePath of new Set([...Object.keys(turn.before), ...Object.keys(turn.after)])) {
      insertFile.run(lastInsertRowid, filePath, toBlob(turn.before[filePath]), toBlob(turn.after[filePath]))
    }
  }

  /** Adds turns as they are, without applying the history cap; for the legacy import. */
  importTurns(turns: SnapshotTurn[]): void {
    this.db.transaction(() => {
      for (const turn of turns) this.insertTurn(turn)
    })
  }

  beginTurn(agentId: string): void {
    if (!this.buffer.has(agentId)) this.buffer.set(agentId, new Map())
  }

  abortTurn(agentId: string): void {
    this.buffer.delete(agentId)
  }

  // Records the pre-change content of a file for the current in-progress turn.
  snapshot(agentId: string, filePath: string, content: string): void {
    const buf = this.buffer.get(agentId)
    if (!buf) return
    if (!buf.has(filePath)) buf.set(filePath, content)
  }

  commitTurn(agentId: string): string[] {
    const buf = this.buffer.get(agentId)
    this.buffer.delete(agentId)
    if (!buf || buf.size === 0) return []
    const before: Record<string, string> = {}
    const after: Record<string, string> = {}
    for (const [filePath, content] of buf) {
      before[filePath] = content
      try {
        after[filePath] = readFileSync(filePath, 'utf-8')
      } catch {
        after[filePath] = content
      }
    }
    this.pushTurn({ agentId, ts: Date.now(), before, after })
    return Object.keys(after)
  }

  // Pops the latest turn and restores its pre-change (before) contents.
  undo(agentId: string): SnapshotTurn | null {
    const turn = this.db.transaction((): SnapshotTurn | null => {
      const row = this.db
        .prepare('SELECT id, ts FROM snapshot_turns WHERE agent_id = ? ORDER BY ts DESC, id DESC LIMIT 1')
        .get(agentId) as { id: number; ts: number } | undefined
      if (!row) return null
      const found: SnapshotTurn = { agentId, ts: row.ts, before: {}, after: {} }
      const files = this.db
        .prepare('SELECT path, before, after FROM snapshot_files WHERE turn_id = ? ORDER BY id')
        .all(row.id) as unknown as Array<{ path: string; before: Uint8Array | null; after: Uint8Array | null }>
      for (const f of files) {
        if (f.before !== null) found.before[f.path] = fromBlob(f.before)
        if (f.after !== null) found.after[f.path] = fromBlob(f.after)
      }
      this.db.prepare('DELETE FROM snapshot_turns WHERE id = ?').run(row.id)
      return found
    })
    if (!turn) return null
    for (const [filePath, content] of Object.entries(turn.before)) {
      try {
        writeFileSync(filePath, content)
      } catch {
        /* file may have been deleted */
      }
    }
    return turn
  }

  // Re-inserts a turn (used by redo so the change can be undone again).
  pushTurn(turn: SnapshotTurn): void {
    this.db.transaction(() => {
      this.insertTurn(turn)
      this.db.prepare(`
        DELETE FROM snapshot_turns WHERE id IN (
          SELECT id FROM snapshot_turns WHERE agent_id = ? ORDER BY ts DESC, id DESC LIMIT -1 OFFSET ?
        )`).run(turn.agentId, MAX_SNAPSHOTS)
    })
  }

  // Earliest recorded pre-change content per file across history (for revert).
  originals(agentId: string): SnapshotFile[] {
    const rows = this.db.prepare(`
      SELECT f.path, f.before FROM snapshot_files f JOIN snapshot_turns t ON t.id = f.turn_id
      WHERE t.agent_id = ? AND f.before IS NOT NULL ORDER BY t.ts, t.id, f.id`)
      .all(agentId) as unknown as Array<{ path: string; before: Uint8Array }>
    const seen = new Map<string, string>()
    for (const { path, before } of rows) if (!seen.has(path)) seen.set(path, fromBlob(before))
    return [...seen.entries()].map(([filePath, content]) => ({ filePath, content }))
  }

  clear(agentId: string): void {
    this.buffer.delete(agentId)
    this.db.prepare('DELETE FROM snapshot_turns WHERE agent_id = ?').run(agentId)
  }
}
