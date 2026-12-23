import type { AppDatabase } from '../db/app-database'
import type { SubagentMeta, SubagentOverlayItem } from '../../shared/subagent'
import { subagentMeta } from '../../shared/subagent'

/**
 * Persists the sub-agent feed of one session, so the pane and the Tasks list
 * keep their history after the parent's chat panel unmounts, the session is
 * switched or the app restarts. The renderer folds the same `subagent-event`s
 * live (`@shared/subagent`); this store keeps the folded record.
 */

/** A runaway transcript would bloat the database; the tail is what matters. */
const MAX_RECORD_BYTES = 512 * 1024
const RETENTION_MS = 30 * 86_400_000

export class SubagentTranscriptStore {
  constructor(
    private db: AppDatabase,
    private now: () => number = Date.now
  ) {}

  /**
   * Writes the record. `projectPath` is stored so a history row can be filed
   * under its project even when the session's workspace entry is gone.
   */
  save(agentId: string, record: SubagentOverlayItem, projectPath?: string): void {
    const meta = subagentMeta(record)
    let json = JSON.stringify(record)
    if (Buffer.byteLength(json, 'utf8') > MAX_RECORD_BYTES) {
      json = JSON.stringify({ ...record, parts: trimParts(record), steps: undefined })
    }
    this.db.prepare(
      'INSERT INTO subagents (agent_id, task_id, project_path, updated_at, meta, json) VALUES (?, ?, ?, ?, ?, ?) ' +
      'ON CONFLICT (agent_id, task_id) DO UPDATE SET project_path = excluded.project_path, ' +
      'updated_at = excluded.updated_at, meta = excluded.meta, json = excluded.json'
    ).run(
      agentId,
      record.taskId,
      record.projectPath ?? projectPath ?? '',
      this.now(),
      JSON.stringify(meta),
      json
    )
  }

  get(agentId: string, taskId: string): SubagentOverlayItem | undefined {
    const row = this.db.prepare('SELECT json FROM subagents WHERE agent_id = ? AND task_id = ?').get(agentId, taskId)
    if (!row) return undefined
    return JSON.parse(row.json as string) as SubagentOverlayItem
  }

  /** List rows (no transcript), newest last, so a Tasks list can render them. */
  list(agentId: string): SubagentMeta[] {
    return this.db.prepare('SELECT meta FROM subagents WHERE agent_id = ? ORDER BY updated_at').all(agentId)
      .map(row => JSON.parse(row.meta as string) as SubagentMeta)
  }

  remove(agentId: string, taskId: string): void {
    this.db.prepare('DELETE FROM subagents WHERE agent_id = ? AND task_id = ?').run(agentId, taskId)
  }

  deleteForAgent(agentId: string): void {
    this.db.prepare('DELETE FROM subagents WHERE agent_id = ?').run(agentId)
  }

  purgeOlderThan(cutoff: number): number {
    const rows = this.db.prepare('SELECT agent_id, task_id FROM subagents WHERE updated_at < ?').all(cutoff)
    if (rows.length === 0) return 0
    this.db.transaction(() => {
      const remove = this.db.prepare('DELETE FROM subagents WHERE agent_id = ? AND task_id = ?')
      for (const row of rows) remove.run(row.agent_id as string, row.task_id as string)
    })
    return rows.length
  }

  /** Drops records of sessions that no longer exist (after a project/session delete). */
  purgeOrphans(isLive: (agentId: string) => boolean): number {
    const rows = this.db.prepare('SELECT DISTINCT agent_id FROM subagents').all()
    let purged = 0
    for (const row of rows) {
      const agentId = row.agent_id as string
      if (isLive(agentId)) continue
      const before = this.db.prepare('SELECT COUNT(*) AS n FROM subagents WHERE agent_id = ?').get(agentId)
      this.deleteForAgent(agentId)
      purged += Number(before?.n ?? 0)
    }
    return purged
  }
}

/** Keeps the newest parts (and the whole prompt) when a record is over the cap. */
function trimParts(record: SubagentOverlayItem): SubagentOverlayItem['parts'] {
  const parts = record.parts ?? []
  const out: NonNullable<SubagentOverlayItem['parts']> = []
  let bytes = 0
  for (let i = parts.length - 1; i >= 0; i--) {
    const size = Buffer.byteLength(JSON.stringify(parts[i]), 'utf8')
    if (bytes + size > MAX_RECORD_BYTES / 2) break
    bytes += size
    out.unshift(parts[i])
  }
  return out
}

export { RETENTION_MS }
