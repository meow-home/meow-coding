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
  );`,
  // One row per sub-agent task: `meta` is the list row (title, state, times) so
  // the Tasks list never parses a transcript, `json` the whole feed record.
  `CREATE TABLE subagents (
    agent_id TEXT NOT NULL,
    task_id TEXT NOT NULL,
    project_path TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    meta TEXT NOT NULL,
    json TEXT NOT NULL,
    PRIMARY KEY (agent_id, task_id)
  );
  CREATE INDEX subagents_agent ON subagents (agent_id, updated_at);`,
  // Background work that outlived its process: one row per shell or watch, so
  // a session's task history survives a restart.
  `CREATE TABLE task_history (
    agent_id TEXT NOT NULL,
    id TEXT NOT NULL,
    kind TEXT NOT NULL,
    project_path TEXT NOT NULL,
    label TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    detail TEXT,
    PRIMARY KEY (agent_id, id)
  );
  CREATE INDEX task_history_agent ON task_history (agent_id, started_at);`,
  // What compaction took out of a session's prompt, still shown in the chat.
  `CREATE TABLE archived_items (
    session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    item_id TEXT NOT NULL,
    json TEXT NOT NULL,
    PRIMARY KEY (session_id, seq)
  );
  CREATE INDEX archived_items_item ON archived_items (session_id, item_id);`
]
