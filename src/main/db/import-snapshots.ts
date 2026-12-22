import path from 'node:path'
import { SnapshotStore, type SnapshotTurn } from '../agent/snapshot'
import type { AppDatabase } from './app-database'
import { importOnce, readLegacyArray } from './legacy-import'

type RawEntry = Partial<SnapshotTurn> & { filePath?: string; content?: string }

function textMap(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {}
  return Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string'))
}

function normalize(raw: RawEntry): SnapshotTurn {
  const agentId = String(raw.agentId ?? '')
  if (raw.before) {
    const ts = Number.isSafeInteger(raw.ts) ? raw.ts as number : 0
    return { agentId, ts, before: textMap(raw.before), after: textMap(raw.after) }
  }
  // Oldest format, one entry per file: {agentId, filePath, content} → single-file turn.
  return { agentId, ts: 0, before: raw.filePath ? textMap({ [raw.filePath]: raw.content }) : {}, after: {} }
}

/** One-time import of `snapshots.json`. The file is left as it is. */
export function importSnapshots(db: AppDatabase, userDataDir: string, log: (message: string) => void): void {
  importOnce(db, 'import.snapshots', () => {
    const entries = readLegacyArray<RawEntry>(path.join(userDataDir, 'snapshots.json'), log)
    new SnapshotStore(db).importTurns(entries.filter(e => e && typeof e === 'object').map(normalize))
  })
}
