import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { AppDatabase } from '../../src/main/db/app-database'

const opened: AppDatabase[] = []
const tempFile = (): string => path.join(mkdtempSync(path.join(tmpdir(), 'meow-db-')), 'meow.db')
function make(file: string, migrations?: string[]): AppDatabase {
  const db = new AppDatabase(file, migrations)
  opened.push(db)
  return db
}
const version = (db: AppDatabase): unknown => db.prepare('PRAGMA user_version').get()?.user_version
const count = (db: AppDatabase): unknown => db.prepare('SELECT count(*) AS n FROM t').get()?.n

afterEach(() => {
  for (const db of opened.splice(0)) db.close()
})

describe('AppDatabase', () => {
  it('does nothing before open and refuses to be used', () => {
    const file = tempFile()
    const db = make(file)
    expect(() => db.getMeta('a')).toThrow(/not open/)
    expect(readdirSync(path.dirname(file))).toEqual([])
    db.close()
  })

  it('keeps data across a reopen and allows closing twice', () => {
    const file = tempFile()
    const first = make(file)
    expect(first.open()).toEqual({ recovered: false })
    first.setMeta('k', '1')
    first.setMeta('k', '2')
    first.close()
    first.close()
    const second = make(file)
    second.open()
    expect(second.getMeta('k')).toBe('2')
    expect(second.getMeta('missing')).toBeUndefined()
  })

  it('runs only the missing migrations, in order', () => {
    const file = tempFile()
    const one = 'CREATE TABLE t (a); INSERT INTO t VALUES (1);'
    const a = make(file, [one])
    a.open()
    a.close()
    const b = make(file, [one, 'INSERT INTO t VALUES (2);', 'INSERT INTO t SELECT count(*) FROM t;'])
    b.open()
    expect(b.prepare('SELECT a FROM t ORDER BY rowid').all().map(r => r.a)).toEqual([1, 2, 2])
    expect(version(b)).toBe(3)
  })

  it('rolls a failed migration back and throws', () => {
    const file = tempFile()
    expect(() => make(file, ['CREATE TABLE t (a);', 'INSERT INTO t VALUES (1); nonsense;']).open()).toThrow()
    const db = make(file, ['CREATE TABLE t (a);'])
    db.open()
    expect(version(db)).toBe(1)
    expect(count(db)).toBe(0)
  })

  it('refuses a database from a newer app without changing it', () => {
    const file = tempFile()
    const newer = make(file, ['CREATE TABLE t (a);', 'CREATE TABLE u (a);'])
    newer.open()
    newer.close()
    const before = readFileSync(file)
    expect(() => make(file, ['CREATE TABLE t (a);']).open()).toThrow(/version 2/)
    expect(readFileSync(file).equals(before)).toBe(true)
    expect(readdirSync(path.dirname(file))).toEqual(['meow.db'])
  })

  it('parks a corrupt file and starts a new database', () => {
    const file = tempFile()
    writeFileSync(file, 'this is not a database '.repeat(300))
    const db = make(file)
    expect(db.open()).toEqual({ recovered: true })
    db.setMeta('k', 'v')
    const parked = readdirSync(path.dirname(file)).filter(f => /^meow\.db\.corrupt-\d+$/.test(f))
    expect(parked).toHaveLength(1)
    expect(readFileSync(path.join(path.dirname(file), parked[0]), 'utf-8')).toContain('this is not a database')
  })

  it('throws, without parking anything, when the file cannot be opened', () => {
    const dir = path.dirname(tempFile())
    expect(() => make(dir).open()).toThrow()
    expect(readdirSync(path.dirname(dir)).filter(f => f.startsWith(path.basename(dir)))).toEqual([path.basename(dir)])
  })

  it('commits, rolls back and joins nested transactions', () => {
    const db = make(':memory:', ['CREATE TABLE t (a);'])
    db.open()
    const insert = (): unknown => db.prepare('INSERT INTO t VALUES (1)').run()
    expect(db.transaction(() => { insert(); return 'done' })).toBe('done')
    expect(count(db)).toBe(1)
    expect(() => db.transaction(() => {
      insert()
      db.transaction(insert)
      throw new Error('stop')
    })).toThrow('stop')
    expect(count(db)).toBe(1)
  })

  it('rejects an async transaction and rolls it back', () => {
    const db = make(':memory:', ['CREATE TABLE t (a);'])
    db.open()
    expect(() => db.transaction(async () => { db.prepare('INSERT INTO t VALUES (1)').run() })).toThrow(/synchronous/)
    expect(count(db)).toBe(0)
  })
})
