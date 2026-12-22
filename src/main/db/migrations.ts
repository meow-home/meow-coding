/**
 * Schema history of `meow.db`. The array index + 1 is the `user_version` an entry
 * produces: append new entries, never edit or reorder released ones.
 */
export const MIGRATIONS: readonly string[] = [
  'CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;',
  // before/after hold UTF-8 bytes: node:sqlite cuts a TEXT value at a NUL character, which
  // file contents may contain. NULL means the path is absent from that side.
  `CREATE TABLE snapshot_turns (
    id INTEGER PRIMARY KEY,
    agent_id TEXT NOT NULL,
    ts INTEGER NOT NULL
  );
  CREATE INDEX snapshot_turns_agent ON snapshot_turns (agent_id, ts, id);
  CREATE TABLE snapshot_files (
    id INTEGER PRIMARY KEY,
    turn_id INTEGER NOT NULL REFERENCES snapshot_turns (id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    before BLOB,
    after BLOB,
    UNIQUE (turn_id, path)
  );`
]
