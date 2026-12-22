# Backend Hotspots Implementation Plan: ripgrep and SQLite

Status: implemented; acceptance incomplete (full e2e stopped early with 5 unexplained failures, including relaunch after a kill; packaged build not launched; macOS/Linux packages not checked)
Branch: `perf/backend-hotspots`

**Goal:** stop the two measured main-process hotspots (content search, snapshot writes) and move session,
snapshot and delegation data into one SQLite database, without losing data or changing behavior the user sees.

This file is both the design and the plan; there is no separate spec.

## Baseline

Measured in Electron 41.7.1 on Windows with this repo's code and a real profile (medians).

| Operation | Before | Prototype |
|---|---|---|
| Search this repo (1,233 files) | 547-718 ms, about 640 ms main-process CPU | 114-136 ms, about 20 ms CPU (ripgrep) |
| Commit a snapshot turn (10 MB store) | about 100 ms blocked | 0.1 ms, worst 39 ms (SQLite) |
| Serialize a 9.4 MB session for a rewrite | 35 ms plus the write | one row |
| Read a whole 9.4 MB session | 66 ms | 78 ms (SQLite is **not** faster here) |
| Read its last 100 rows | not possible | 1.3 ms |

## Global Constraints

- Code, comments, test names and docs in **English**. Comments only for non-obvious decisions.
- **Do not commit, stage or push.** Leave changes in the working tree; the reviewer commits after each task.
- Do one task at a time, in order. Do not start the next task or widen the scope.
- **Never touch the real profile.** Do not run `npm run dev`, `npm run start` or a built app without
  `MEOW_USER_DATA` set to an empty temp directory: a launch would migrate the user's real data. Tests use temp
  directories or an in-memory database.
- Do not weaken, skip or delete a test unless the task names it. Where a constructor changes, change only the
  test's setup helper and keep its assertions.
- Update only the affected entries in `AGENTS.md` files and `docs/reference/`, keeping each file's format.
- UI text and OS dialogs go through `t()`; a new string needs a Vietnamese entry.
- Every task ends with `npm run typecheck` and `npm test` passing, besides its own **Verify** commands.

## Design

### D1. Database access

- `node:sqlite` ships with Electron 41 (Node 24) and Node 22.13+, so there is no native dependency to rebuild.
- `src/main/db/app-database.ts` is the **only** file that imports `node:sqlite`. The API is still marked
  experimental in Node 22; one wrapper keeps a later replacement cheap.
- One file, `userData/meow.db`. The app holds a single-instance lock, so there is one writer.
- Pragmas on open: `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`, `busy_timeout=5000`.
  `NORMAL` can lose the last commits on power loss but cannot corrupt the file. The current append path does not
  fsync either.
- Schema version is `PRAGMA user_version`; migrations are an ordered, append-only list, each in a transaction.

### D2. Legacy data

- Import runs once per data set. A `meta` row, written **in the same transaction** as the imported rows, marks
  it done. An interrupted import leaves neither rows nor marker and runs again at the next launch.
- **Legacy files are never modified by an import, and stay in place** as the backup. An older app version still
  opens and shows the state from before the migration.
- Deleting a session also deletes its legacy `.jsonl`, so a deleted chat does not survive on disk.
- Removing the legacy files is a later release's decision and is out of scope.

### D3. Failure policy

The app must never start on a silently empty history.

| Failure | Behavior |
|---|---|
| SQLite reports corruption (`SQLITE_CORRUPT`, `SQLITE_NOTADB`) | Rename `meow.db`, `-wal` and `-shm` to `*.corrupt-<timestamp>`, create a new database, import the legacy files again, log an error, tell the user |
| Any other open error, or a `user_version` newer than the app knows | Error dialog with the reason and the file path, then exit. Change nothing on disk |
| One unreadable legacy session file | Skip it, log its path, continue. The file stays |
| An import fails as a whole (disk full, constraint) | Roll back, then the same dialog and exit |

### D4. Search

ripgrep handles the plain project search. The JavaScript engine stays for everything ripgrep would answer
differently:

- `include` globs: a ripgrep `-g` whitelist overrides ignore rules, which changes the candidates.
- An explicit `files` list, or a caller-supplied `maxCandidates`.
- No binary, a spawn error, or a pattern the Rust regex engine rejects (lookaround, backreferences).
- ripgrep searched zero files, for example when an ignore rule covers everything under the searched directory.

Accepted differences, to be documented: `\w`, `\d` and `\b` are Unicode-aware; `$` matches before `\r\n`; binary
files are skipped; tracked files that match an ignore rule are not searched.

---

## Task 1: ripgrep search engine

**Files:** `package.json`, `package-lock.json`, `src/main/ripgrep.ts` (new), `src/main/project-search.ts`,
`src/main/agent/tools/grep.ts` (description only, if needed), `electron-builder.ts`,
`.github/workflows/build.yml`, `resources/third-party/` (license), `tests/unit/ripgrep.test.ts` (new),
`tests/unit/project-search.test.ts`, docs

1. Add `@vscode/ripgrep` 1.18.x to `dependencies`. It takes its binary from a per-platform optional package, not
   from a postinstall download. Do **not** use `@vscode/ripgrep-universal` (58 MB, every platform).
2. `ripgrep.ts`: `ripgrepPath(): string | null` resolves the binary, rewrites `app.asar` to `app.asar.unpacked`,
   checks that the file exists and caches the answer. It returns `null` instead of throwing.
3. `ripgrep.ts`: `searchWithRipgrep(root, pattern, { maxResults, maxFileBytes, timeBudgetMs })` returns
   `Promise<ProjectSearchResult | null>`; `null` means "use the JavaScript engine".
   - `spawn` without a shell, `windowsHide: true`, `cwd: root`. Pass the pattern with `-e` and end the options
     with `--`, so a pattern starting with `-` is not read as a flag.
   - Arguments: `--json --no-config --no-messages --crlf --no-ignore-dot --max-filesize <bytes>
     --max-count <maxResults + 1> --glob !**/node_modules/**`, then `.` as the path. Check that the negated glob
     does not bring ignored files back. Hidden files stay excluded, ripgrep's default.
   - Parse stdout line by line as a stream; decode UTF-8 across chunk boundaries. Handle both `text` and `bytes`
     fields in the JSON.
   - Normalize paths to forward slashes without the leading `./` (`.\` on Windows). Trim the text and cut it to
     `SEARCH_MAX_LINE_CHARS`, as today.
   - ripgrep walks in parallel, so its order varies. Collect, sort by path (code-unit order, like today's
     `.sort()`) and line, then cut to `maxResults`. More hits than that means `incomplete: 'results'`.
   - Stop collecting at 50,000 hits: kill the process and return `incomplete: 'results'`.
   - On the time budget, kill the process and return what was collected with `incomplete: 'time'`.
   - `scannedFiles` is `stats.searches` from the `summary` message. Zero searches returns `null`.
   - Exit code 2 **with** a summary is a partial read error: keep the results. Without a summary return `null`.
   - No child may outlive the call, on any path.
4. `searchProjectDetailed`: validate the pattern first with the existing `compile()`, so invalid patterns still
   throw. Return `incomplete: 'time'` at once when `timeBudgetMs` is not positive. Then use ripgrep unless D4
   says otherwise, and fall back on `null`. Add an `engine?: 'auto' | 'js'` option for tests.
5. Tests: run the existing `project-search.test.ts` cases against both engines with `describe.each`. New cases:
   lookahead falls back and still finds its match; a pattern starting with `-`; results in stable order over
   repeated runs; an ignored directory passed as `path`; a nested repository; Vietnamese text; a file above the
   size limit; `ripgrepPath` returning `null`; a JSON message split between two chunks.
6. Packaging:
   - Make sure the binary lands in `app.asar.unpacked` (add `asarUnpack` for `@vscode/ripgrep-*` rather than
     relying on detection), executable on macOS and Linux.
   - macOS packages x64 and arm64 on one runner, while `npm ci` installs only the runner's architecture. Extend
     the existing `node-pty-darwin-<arch>` step in `build.yml` to `@vscode/ripgrep-darwin-<arch>`, at the
     version `@vscode/ripgrep` pins.
   - Add the ripgrep license next to the CLIProxyAPI one.
7. Docs: `src/main/AGENTS.md` (`project-search.ts`, new `ripgrep.ts`), `docs/reference/04-tool-catalog.md`
   (`grep`, with the accepted differences), `10-build-test-release.md` (bundled binary, macOS step).

**Verify:** `npx vitest run tests/unit/ripgrep.test.ts tests/unit/project-search.test.ts`, `npm run typecheck`,
`npm run dist:dir` and check that `rg` exists under `release/*/resources/app.asar.unpacked`.

## Task 2: Database foundation

**Files:** `src/main/db/app-database.ts` (new), `src/main/db/migrations.ts` (new), `src/main/index.ts`, `src/main/i18n.ts`, `.github/workflows/build.yml`, `package.json`,
`tests/unit/app-database.test.ts` (new), docs

1. **CI runs Node 20, which has no `node:sqlite`.** Set `node-version: 24` in both jobs of `build.yml` and add
   `"engines": { "node": ">=22.13" }` to `package.json`. Mention the minimum in the setup docs.
2. `AppDatabase`: `new AppDatabase(file)` does no I/O, because `MainApp` builds its stores at module load, before
   the ready chain. Methods: `open()`, `close()` (idempotent), `prepare(sql)` (cached by SQL text), `exec(sql)`,
   `transaction(fn)`, `getMeta(key)`, `setMeta(key, value)`. `AppDatabase.memory()` returns an opened in-memory
   database for tests. Any use before `open()` throws a clear error.
3. `transaction(fn)`: `BEGIN IMMEDIATE`, commit, and roll back on throw. A nested call joins the outer
   transaction. Reject a function that returns a promise: an `await` inside would let other work into it.
4. `migrations.ts`: version 1 creates `meta(key TEXT PRIMARY KEY, value TEXT NOT NULL)`.
5. `open()` implements D3 and returns `{ recovered: boolean }`. Tell corruption apart from other errors by
   SQLite's error code, not by message text.
6. `index.ts`: `MainApp.db`. Today the ready chain runs `delegations.load()` and `delegationService.start()`
   **before** the v0.37 reset and `migrateLegacy()`, and starting the service can already touch sessions. Move the
   storage steps to the top of the chain, right after the `gotTheLock` check, in this order: v0.37 reset
   (`resetToSingleSession`), `migrateLegacy()`, `db.open()`, then the imports that Tasks 3 to 5 add. Everything
   else keeps its order. The reset keeps its own try/catch; a database failure follows D3 instead.
7. Close the database in `before-quit` after `delegationService.flush()`, `meowAgent.dispose()` and the final
   `Promise.allSettled`, just before `app.exit(0)`. Quitting before `open()` must not throw.
8. Tests: migrations run once and in order; a reopened file keeps its data; a failed migration rolls back its
   version; a newer `user_version` is refused and the file is unchanged; a garbage file is parked and replaced;
   nested, throwing and promise-returning transactions; use before `open()`; double `close()`.
9. Docs: `src/main/AGENTS.md`, `docs/reference/02-architecture.md`, `06-data-and-storage.md` (new `meow.db` row
   with D1 to D3).

**Verify:** `npx vitest run tests/unit/app-database.test.ts`, `npm run check:i18n`, `npm run typecheck`,
`npm run build && npx playwright test tests/e2e/smoke.spec.ts`.

## Task 3: Snapshots

**Files:** `src/main/agent/snapshot.ts`, `src/main/db/migrations.ts`, `src/main/db/import-snapshots.ts` (new),
`src/main/index.ts`, `tests/unit/agent-snapshot.test.ts`, `tests/unit/import-snapshots.test.ts` (new), setup
helpers in `tests/unit/meow-agent-manager.test.ts` and `meow-agent-manager-delegation.test.ts`, docs

1. Migration 2:
   - `snapshot_turns(id INTEGER PRIMARY KEY, agent_id TEXT NOT NULL, ts INTEGER NOT NULL)`, index
     `(agent_id, ts, id)`.
   - `snapshot_files(id INTEGER PRIMARY KEY, turn_id INTEGER NOT NULL REFERENCES snapshot_turns(id) ON DELETE
     CASCADE, path TEXT NOT NULL, before TEXT, after TEXT, UNIQUE(turn_id, path))`.
   - `NULL` means the path is absent from that side. An empty string is a real, empty file; keep them apart.
2. `SnapshotStore` takes an `AppDatabase`. Its public methods and `SnapshotTurn` do not change. The in-progress
   turn buffer stays in memory.
3. `commitTurn` and `pushTurn`: one transaction that inserts the turn and deletes that agent's turns beyond
   `MAX_SNAPSHOTS`, oldest first by `(ts, id)`. Read the files from disk **before** the transaction.
4. `undo` takes the newest turn by `(ts, id)`, deletes it, then restores the files, as today. `originals`
   returns the oldest `before` per path. `clear` deletes only that agent's turns.
5. `import-snapshots.ts`: reads `snapshots.json`, applies the current `normalize()` (including the legacy
   per-file entry) and inserts in array order. A missing file is a successful empty import. An unparsable file is
   logged and marked done, matching today's behavior of starting empty, but is left in place.
6. Tests: undo, redo, undo again; revert over several turns; the cap per agent does not affect other agents;
   equal timestamps keep insertion order; empty file against missing file; import of both formats, run twice,
   and interrupted by a throw halfway; the legacy file is byte-identical afterwards.
7. Docs: `src/main/agent/AGENTS.md`, `docs/reference/02-architecture.md`, `06-data-and-storage.md`. The
   reference says "max 50 turns"; the cap is per agent.

**Verify:** `npx vitest run tests/unit/agent-snapshot.test.ts tests/unit/import-snapshots.test.ts tests/unit/meow-agent-manager.test.ts tests/unit/meow-agent-manager-delegation.test.ts`.

## Task 4: Session storage

The riskiest task: this is the user's chat history. `SessionStore`'s public API, the IPC contract and the
renderer do not change.

**Files:** `src/main/agent/session-db-store.ts` (new), `src/main/agent/session.ts`,
`src/main/agent/session-file-store.ts` (removed), `src/main/agent/session-migrate.ts`,
`src/main/db/migrations.ts`, `src/main/db/import-sessions.ts` (new), `src/main/meow-agent-manager.ts`,
`src/main/index.ts`, `tests/unit/session-db-store.test.ts` (new, replaces `session-file-store.test.ts`),
`tests/unit/import-sessions.test.ts` (new), the session test setup helpers, docs

1. Migration 3:
   - `sessions(id TEXT PRIMARY KEY, agent_id, project_path, title, message_count, created_at, updated_at,
     usage TEXT, todos TEXT)`, all `NOT NULL`; index `(agent_id, updated_at)`.
   - `session_items(session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, seq INTEGER NOT NULL,
     item_id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY(session_id, seq))`, index `(session_id, item_id)`.
   - `json` is the whole `ChatTranscriptItem`. `item_id` is what `itemId()` returns and is **not** unique.
   - `seq` only orders items. Gaps are allowed; never renumber.
2. `SessionDbStore` keeps the cache of loaded `StoredSession` objects and offers narrow writes instead of
   `append(records)` and `rewrite`: `create`, `appendItem`, `updateItem`, `deleteItem`, `truncateFrom`,
   `replaceItems`, `saveMeta` (title, todos, usage, updatedAt), `remove`, `get`, `has`, `list`, `latestId`,
   `window`.
3. Each `SessionStore` mutation is one transaction covering the item change, `message_count` and `updated_at`.
   Write to the database first and change the cached object only after the commit, so a failed write cannot leave
   memory ahead of disk. `message_count` still counts every item, as today.
4. Mapping: `setMessageContext` updates one row; `removeMessage` and `removeError` delete one row;
   `truncateFromLastUser` deletes the tail; `replaceItems` (compaction) replaces the rows of that session.
   Address rows by position in the loaded transcript, not by `item_id` alone.
5. Do not load a whole transcript just to open a session: `transcriptWindow` reads from SQL when the session is
   not cached; `todos` and `getUsage` read the `sessions` row; `activeSessionId` in the manager uses `has` and
   `latestId`. `transcriptWindow` must return exactly what it returns today, including an unknown `beforeId` and
   the inclusive end.
6. `flush()` becomes a no-op or goes away with its callers. `remove` deletes the rows and then the legacy
   `.jsonl` (D2), whose location comes from `encodeProjectPath`. Validate that the resolved path stays inside
   `userData/projects`.
7. `import-sessions.ts`: walks `projects/*/*.jsonl` with `parseSessionJsonl`. `updatedAt` comes from
   `sessions-index.json` when it has the session, because `touch()` only ever wrote it there; otherwise from the
   parsed file. For a duplicate id keep the larger `updatedAt`. Before committing, compare the session count and
   each session's item count with what was parsed, and throw on a mismatch.
8. `migrateSessions` (`sessions.json` to `.jsonl`) stays and still runs first; it no longer needs
   `SessionIndexEntry` from the removed file, so move that type.
9. `nextUpdatedAt()` starts from the largest stored `updated_at`, so a clock set back cannot break ordering.
10. Tests: carry over every `session-file-store.test.ts` case that still applies, and list in the final answer
    the ones that do not with the reason. Add: a reopened database returns an identical session for each
    mutation; a write that throws leaves the cache and the rows unchanged; `window` against the array
    implementation for several sizes and `beforeId` values; duplicate `item_id`; opening a session does not
    hydrate it (spy on `get`); import with a truncated last line, a corrupt file, a missing index, corrupt
    `todos`, images and `context`; import run twice; legacy files byte-identical afterwards.
11. Docs: `src/main/AGENTS.md`, `src/main/agent/AGENTS.md`, `docs/reference/02-architecture.md`,
    `06-data-and-storage.md` (6.2 and 6.4; the JSONL format becomes a legacy import format).

**Verify:** `npx vitest run tests/unit/session-db-store.test.ts tests/unit/import-sessions.test.ts tests/unit/session-store.test.ts tests/unit/session-store-remove.test.ts tests/unit/session-migrate.test.ts tests/unit/session-records.test.ts tests/unit/session-delegation-store.test.ts tests/unit/meow-agent-manager.test.ts tests/unit/meow-agent-manager-delegation.test.ts tests/unit/prompt-cache-prefix.test.ts`,
then `npm run build && npm run e2e`.

## Task 5: Delegations

**Files:** `src/main/session-delegation-store.ts`, `src/main/db/migrations.ts`,
`src/main/db/import-delegations.ts` (new), `src/main/index.ts`, `tests/unit/session-delegation-store.test.ts`,
`tests/unit/session-delegation-service.test.ts`, `tests/unit/import-delegations.test.ts` (new), docs

1. Migration 4: `delegations(seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, json TEXT NOT NULL)`. Records stay
   in memory and are filtered there, so no other columns are needed. `seq` keeps creation order.
2. `SessionDelegationStore` takes an `AppDatabase`. `create`, `transition` and `markMetadata` write one row;
   `purgeTerminalBefore` deletes the purged ids in one transaction. Revision checks, allowed transitions and
   returned clones do not change. Memory changes only after the write succeeds.
3. Import `delegations.json` in array order through the existing `normalize()`, with the same rules as Task 3.
4. Tests: order and revisions survive a reopen; a failed write leaves memory unchanged; a purge removes only
   terminal records; import twice; legacy file unchanged. Some tests write or read the JSON file directly;
   convert that setup only.
5. Docs: `src/main/AGENTS.md`, `docs/reference/04-tool-catalog.md` (mentions `delegations.json`),
   `06-data-and-storage.md` (6.2 and 6.4b).

**Verify:** `npx vitest run tests/unit/session-delegation-store.test.ts tests/unit/session-delegation-service.test.ts tests/unit/import-delegations.test.ts tests/unit/external-delegation-facade.test.ts tests/integration/external-api-cli.test.ts`.

## Task 6: Acceptance (reviewer, not delegated)

1. Copy the real profile's `snapshots.json`, `projects/`, `sessions-index.json` and `delegations.json` to a temp
   directory, with the app closed. Import the copy and compare every session, turn and delegation with the legacy
   parsers' output. Delete the copy afterwards.
2. Repeat the baseline measurements on that copy. Targets: search under 200 ms; snapshot commit under 5 ms
   median; appending an item under 2 ms; opening the last 50 items of the largest session under 10 ms.
3. In a packaged build with `MEOW_USER_DATA` set: search, chat, undo, redo, delete a session, quit, reopen.
   Kill the process during a turn and check that history is intact.
4. `npm run typecheck`, `npm test`, `npm run check:i18n`, `npm run build && npm run e2e`.
5. macOS and Linux packages are only checked by CI: confirm that each contains its own `rg`, for both macOS
   architectures.

## Out of scope

`meow.json`, `workspaces.json`, `permissions.json`, `commands.json`, credentials, `truncation/` (agents read those
files by path), logs, `models.json`, terminal scrollback. Also a session cache limit, incremental token
estimates, full-text chat search, `utilityProcess`, batching token events, and replacing Electron.
