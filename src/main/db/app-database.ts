import { existsSync, mkdirSync, renameSync } from 'node:fs'
import path from 'node:path'
// The only module that may import node:sqlite: the API is still marked
// experimental in Node 22, so a replacement must stay a one-file change.
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { MIGRATIONS } from './migrations'

const SQLITE_CORRUPT = 11
const SQLITE_NOTADB = 26

function isCorruption(err: unknown): boolean {
  const code = (err as { errcode?: unknown } | null)?.errcode
  if (typeof code !== 'number') return false
  // The low byte is the primary code; extended codes carry detail above it.
  const primary = code & 0xff
  return primary === SQLITE_CORRUPT || primary === SQLITE_NOTADB
}

export interface OpenResult {
  /** The previous file was corrupt; it was parked and a new database created. */
  recovered: boolean
}

export class AppDatabase {
  private db: DatabaseSync | null = null
  private statements = new Map<string, StatementSync>()

  /** Does no I/O: the app builds its stores before it is ready to open files. */
  constructor(readonly file: string, private readonly migrations: readonly string[] = MIGRATIONS) {}

  /** An opened in-memory database, for tests. */
  static memory(): AppDatabase {
    const db = new AppDatabase(':memory:')
    db.open()
    return db
  }

  /**
   * Opens the file and brings its schema up to date. A corrupt file is moved
   * aside and replaced; any other failure throws and leaves the file as it is.
   */
  open(): OpenResult {
    if (this.db) return { recovered: false }
    if (this.file !== ':memory:') mkdirSync(path.dirname(this.file), { recursive: true })
    try {
      this.connect()
      return { recovered: false }
    } catch (err) {
      this.close()
      if (!isCorruption(err)) throw err
    }
    this.park()
    try {
      this.connect()
    } catch (err) {
      this.close()
      throw err
    }
    return { recovered: true }
  }

  close(): void {
    this.statements.clear()
    const db = this.db
    this.db = null
    db?.close()
  }

  exec(sql: string): void {
    this.handle().exec(sql)
  }

  prepare(sql: string): StatementSync {
    const db = this.handle()
    let statement = this.statements.get(sql)
    if (!statement) {
      statement = db.prepare(sql)
      this.statements.set(sql, statement)
    }
    return statement
  }

  /**
   * Runs `fn` in a transaction and rolls back when it throws. A nested call joins
   * the outer transaction, so an inner failure must be left to propagate.
   */
  transaction<T>(fn: () => T): T {
    const db = this.handle()
    if (db.isTransaction) return this.runSync(fn)
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = this.runSync(fn)
      db.exec('COMMIT')
      return result
    } catch (err) {
      // SQLite has already rolled back after some errors, such as a full disk.
      if (db.isTransaction) db.exec('ROLLBACK')
      throw err
    }
  }

  getMeta(key: string): string | undefined {
    return this.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value as string | undefined
  }

  setMeta(key: string, value: string): void {
    this.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
      .run(key, value)
  }

  private handle(): DatabaseSync {
    if (!this.db) throw new Error('The app database is not open.')
    return this.db
  }

  // Awaiting inside a transaction would let unrelated work run inside it.
  private runSync<T>(fn: () => T): T {
    const result = fn()
    if (typeof (result as { then?: unknown } | null | undefined)?.then === 'function') {
      throw new Error('A database transaction must be synchronous.')
    }
    return result
  }

  private connect(): void {
    this.db = new DatabaseSync(this.file)
    // Checked before anything writes: a file from a newer app must stay untouched.
    const version = this.db.prepare('PRAGMA user_version').get()?.user_version as number
    if (version > this.migrations.length) {
      throw new Error(`The database has version ${version}; this app supports up to ${this.migrations.length}.`)
    }
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
    `)
    for (let v = version; v < this.migrations.length; v++) {
      this.transaction(() => {
        this.exec(this.migrations[v])
        this.exec(`PRAGMA user_version = ${v + 1}`)
      })
    }
  }

  private park(): void {
    const suffix = `.corrupt-${Date.now()}`
    for (const file of [this.file, `${this.file}-wal`, `${this.file}-shm`]) {
      if (existsSync(file)) renameSync(file, file + suffix)
    }
  }
}
