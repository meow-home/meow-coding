import { existsSync, readFileSync } from 'node:fs'
import type { AppDatabase } from './app-database'

/**
 * Runs `load` unless it already completed on this database. Its rows and the
 * marker commit together, so an interrupted import simply runs again.
 */
export function importOnce(db: AppDatabase, key: string, load: () => void): void {
  if (db.getMeta(key) !== undefined) return
  db.transaction(() => {
    load()
    db.setMeta(key, String(Date.now()))
  })
}

/**
 * Reads a legacy JSON array. A missing or unparsable file yields nothing, as the
 * stores always treated it; a file that cannot be read throws, because skipping
 * it would drop the data for good.
 */
export function readLegacyArray<T>(file: string, log: (message: string) => void): T[] {
  if (!existsSync(file)) return []
  const raw = readFileSync(file, 'utf-8')
  try {
    const parsed: unknown = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed as T[]
    log(`legacy file is not a list, skipped: ${file}`)
  } catch {
    log(`legacy file is not valid JSON, skipped: ${file}`)
  }
  return []
}
