import { describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { AppDatabase } from '../../src/main/db/app-database'
import { importOnce } from '../../src/main/db/legacy-import'
import { importSnapshots } from '../../src/main/db/import-snapshots'
import { SnapshotStore } from '../../src/main/agent/snapshot'

const makeDir = (): string => mkdtempSync(path.join(tmpdir(), 'meow-import-snap-'))
const turns = (db: AppDatabase): unknown => db.prepare('SELECT count(*) AS n FROM snapshot_turns').get()?.n

describe('importSnapshots', () => {
  it('imports both formats once and leaves the file unchanged', () => {
    const dir = makeDir()
    const missing = path.join(dir, 'gone', 'f.ts')
    const file = path.join(dir, 'snapshots.json')
    writeFileSync(file, JSON.stringify([
      { agentId: 'old', filePath: missing, content: 'legacy' },
      { agentId: 'a1', ts: 10, before: { [missing]: '', '/b': 'nul\0inside' }, after: { [missing]: 'x' } },
      { agentId: 'a1', ts: 20, before: { [missing]: 'x' }, after: { [missing]: 'y' } },
      null
    ], null, 2))
    const before = readFileSync(file)
    const db = AppDatabase.memory()
    importSnapshots(db, dir, () => {})
    importSnapshots(db, dir, () => {})
    expect(turns(db)).toBe(3)
    const store = new SnapshotStore(db)
    expect(store.originals('old')).toEqual([{ filePath: missing, content: 'legacy' }])
    expect(store.undo('a1')).toEqual({ agentId: 'a1', ts: 20, before: { [missing]: 'x' }, after: { [missing]: 'y' } })
    expect(store.originals('a1')).toEqual([{ filePath: missing, content: '' }, { filePath: '/b', content: 'nul\0inside' }])
    expect(readFileSync(file).equals(before)).toBe(true)
  })

  it('treats a missing or unparsable file as empty', () => {
    const dir = makeDir()
    const db = AppDatabase.memory()
    importSnapshots(db, dir, () => {})
    expect(turns(db)).toBe(0)
    writeFileSync(path.join(dir, 'snapshots.json'), '[{')
    const log = vi.fn()
    const other = AppDatabase.memory()
    importSnapshots(other, dir, log)
    expect(log).toHaveBeenCalledOnce()
    expect(turns(other)).toBe(0)
  })

  it('throws, and imports later, when the file cannot be read', () => {
    const dir = makeDir()
    mkdirSync(path.join(dir, 'snapshots.json'))
    const db = AppDatabase.memory()
    expect(() => importSnapshots(db, dir, () => {})).toThrow()
    expect(db.getMeta('import.snapshots')).toBeUndefined()
  })
})

describe('importOnce', () => {
  it('leaves neither rows nor marker when interrupted, then runs again', () => {
    const db = AppDatabase.memory()
    const store = new SnapshotStore(db)
    const add = (): void => store.importTurns([{ agentId: 'a', ts: 1, before: {}, after: {} }])
    expect(() => importOnce(db, 'k', () => { add(); throw new Error('stop') })).toThrow('stop')
    expect(turns(db)).toBe(0)
    importOnce(db, 'k', add)
    importOnce(db, 'k', add)
    expect(turns(db)).toBe(1)
  })
})
