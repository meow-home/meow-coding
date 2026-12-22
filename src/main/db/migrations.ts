/**
 * Schema history of `meow.db`. The array index + 1 is the `user_version` an entry
 * produces: append new entries, never edit or reorder released ones.
 */
export const MIGRATIONS: readonly string[] = [
  'CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;'
]
