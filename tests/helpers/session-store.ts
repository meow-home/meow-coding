import { AppDatabase } from '../../src/main/db/app-database'
import { SessionStore } from '../../src/main/agent/session'
import { SessionDbStore } from '../../src/main/agent/session-db-store'

const databases = new Map<string, AppDatabase>()

/** A session store with an empty cache; the same key reopens the same data. */
export function makeSessionStore(key?: string): SessionStore {
  const db = (key && databases.get(key)) || AppDatabase.memory()
  if (key) databases.set(key, db)
  return new SessionStore(new SessionDbStore(db))
}
