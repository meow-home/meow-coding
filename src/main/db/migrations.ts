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
  );`,
  // seq only orders the items: gaps are fine, and item_id is not unique.
  `CREATE TABLE sessions (
    id TEXT NOT NULL PRIMARY KEY,
    agent_id TEXT NOT NULL,
    project_path TEXT NOT NULL,
    title TEXT NOT NULL,
    message_count INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    usage TEXT NOT NULL,
    todos TEXT NOT NULL
  );
  CREATE INDEX sessions_agent ON sessions (agent_id, updated_at);
  CREATE TABLE session_items (
    session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    item_id TEXT NOT NULL,
    json TEXT NOT NULL,
    PRIMARY KEY (session_id, seq)
  );
  CREATE INDEX session_items_item ON session_items (session_id, item_id);`,
  // The records are filtered in memory, so nothing but the id needs a column.
  `CREATE TABLE delegations (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    json TEXT NOT NULL
  );`
]
