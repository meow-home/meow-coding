import type { AppDatabase } from '../db/app-database'
import type { TaskHistoryRow } from '../../shared/types'

/**
 * The session's background-task history: one row per shell or watch, written
 * while it runs and settled when it ends. The live stores are in memory (a
 * process cannot outlive the app), so without this the Tasks pane forgot every
 * shell and watch on restart.
 */

export interface TaskHistoryInput {
  agentId: string
  id: string
  kind: TaskHistoryRow['kind']
  projectPath: string
  label: string
  status: string
  startedAt: number
  endedAt?: number
  detail?: Record<string, unknown>
}

const RETENTION_MS = 30 * 86_400_000

export class TaskHistoryStore {
  constructor(
    private db: AppDatabase,
    private now: () => number = Date.now
  ) {}

  /**
   * Inserts or updates one row. A settle-only update (the process exited, the
   * watch resolved) may omit `endedAt`; the first one seen is kept, so a later
   * poll of the live list cannot move a task's end time.
   */
  upsert(input: TaskHistoryInput): void {
    this.db.prepare(
      'INSERT INTO task_history (agent_id, id, kind, project_path, label, status, started_at, ended_at, detail) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ' +
      'ON CONFLICT (agent_id, id) DO UPDATE SET ' +
      'project_path = excluded.project_path, label = excluded.label, status = excluded.status, ' +
      'started_at = MIN(task_history.started_at, excluded.started_at), ' +
      'ended_at = COALESCE(task_history.ended_at, excluded.ended_at), ' +
      'detail = excluded.detail'
    ).run(
      input.agentId,
      input.id,
      input.kind,
      input.projectPath,
      input.label,
      input.status,
      input.startedAt,
      input.endedAt ?? null,
      input.detail ? JSON.stringify(input.detail) : null
    )
  }

  list(agentId: string): TaskHistoryRow[] {
    return this.db.prepare(
      'SELECT id, kind, label, status, started_at, ended_at, detail FROM task_history ' +
      'WHERE agent_id = ? ORDER BY started_at'
    ).all(agentId).map(row => ({
      id: row.id as string,
      kind: row.kind as TaskHistoryRow['kind'],
      label: row.label as string,
      status: row.status as string,
      startedAt: Number(row.started_at),
      ...(row.ended_at !== null ? { endedAt: Number(row.ended_at) } : {}),
      ...(row.detail ? { detail: JSON.parse(row.detail as string) as Record<string, unknown> } : {})
    }))
  }

  deleteForAgent(agentId: string): void {
    this.db.prepare('DELETE FROM task_history WHERE agent_id = ?').run(agentId)
  }

  purgeOlderThan(cutoff: number): number {
    const row = this.db.prepare(
      'SELECT COUNT(*) AS n FROM task_history WHERE COALESCE(ended_at, started_at) < ?'
    ).get(cutoff)
    this.db.prepare('DELETE FROM task_history WHERE COALESCE(ended_at, started_at) < ?').run(cutoff)
    return Number(row?.n ?? 0)
  }
}

export { RETENTION_MS }
