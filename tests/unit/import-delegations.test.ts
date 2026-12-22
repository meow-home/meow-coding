import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { AppDatabase } from '../../src/main/db/app-database'
import { importDelegations } from '../../src/main/db/import-delegations'
import { SessionDelegationStore } from '../../src/main/session-delegation-store'

const record = (id: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id, projectPath: '/proj', sourceAgentId: 's', sourceSessionId: 'ss', targetAgentId: 't', targetSessionId: 'ts',
  task: 'do', status: 'completed', revision: 4, targetBusyAtCreation: false, createdAt: 1, updatedAt: 2, ...over
})

describe('importDelegations', () => {
  it('imports records once, in order, and leaves the file unchanged', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-import-deleg-'))
    const file = path.join(dir, 'delegations.json')
    writeFileSync(file, JSON.stringify([
      record('b', { result: 'answer', touchedFiles: ['x.ts'], deliveredAt: 9 }), record('a', { status: 'weird' }), null, {}
    ]))
    const before = readFileSync(file)
    const log = vi.fn()
    const db = AppDatabase.memory()
    importDelegations(db, dir, log)
    importDelegations(db, dir, log)
    const store = new SessionDelegationStore(db)
    expect(store.list().map(d => [d.id, d.status, d.revision])).toEqual([['b', 'completed', 4], ['a', 'queued', 4]])
    expect(store.get('b')).toEqual(record('b', { result: 'answer', touchedFiles: ['x.ts'], deliveredAt: 9 }))
    expect(log).toHaveBeenCalledOnce()
    expect(readFileSync(file).equals(before)).toBe(true)
  })

  it('keeps the last record when an id repeats', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'meow-import-deleg-'))
    writeFileSync(path.join(dir, 'delegations.json'), JSON.stringify([record('a'), record('a', { revision: 5 })]))
    const db = AppDatabase.memory()
    importDelegations(db, dir, () => {})
    expect(new SessionDelegationStore(db).list().map(d => d.revision)).toEqual([5])
  })
})
