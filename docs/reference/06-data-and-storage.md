# 06 — Data & Storage

Everything Meow Coding persists, where it lives, and what it contains.

## 6.1 Locations

**`userData`** is Electron's per-user application directory:

| Platform | Path |
|---|---|
| Windows | `%APPDATA%\Meow Coding` |
| macOS | `~/Library/Application Support/Meow Coding` |
| Linux | `~/.config/Meow Coding` |

It can be overridden with the **`MEOW_USER_DATA`** environment variable — this is how e2e tests get
an isolated profile (`app.setPath('userData', process.env.MEOW_USER_DATA)` runs before anything else
in `src/main/index.ts`).

**Project-level** configuration lives in `<project>/.meow/` and in `AGENTS.md` / `CLAUDE.md` files.

## 6.2 `userData` inventory

| Path | Written by | Format | Notes |
|---|---|---|---|
| `meow.json` | `agent/config.ts` `writeMeowConfig` | object | The whole agent configuration; see [6.3](#63-meowjson-reference) |
| `meow.db` (+ `-wal`, `-shm`) | `db/app-database.ts` | SQLite | The app database; see [6.2a](#62a-the-database-meowdb) |
| `delegations.json` | nothing (legacy) | `SessionDelegation[]` | Delegation records from before `meow.db`, imported once by `db/import-delegations.ts`; see [6.4b](#64b-session-delegation-delegations) |
| `workspaces.json` | `workspace-store.ts` | `Workspace[]` | Project path, name, agents (id, name, templateId, cwd, kind, mode, variant, model, accountId, background, parentAgentId for delegated sub-sessions, remote when the session is switched on for remote control) |
| `scratch/` | `ScratchFolder` handler in `index.ts` | directory | Shared working directory for "Start from scratch" sessions (chat without a project folder). Registered once in `workspaces.json` as the project named `Scratch` |
| `projects/<encoded>/<sessionId>.jsonl` | nothing (legacy) | JSONL records | Session storage from before `meow.db`, imported once by `db/import-sessions.ts` and kept as a backup. Only deleting a session removes its file. See [6.4](#64-session-format) |
| `sessions-index.json` | `agent/session-migrate.ts` (legacy) | `SessionIndexEntry[]` | Summaries of the JSONL files; the import takes `updatedAt` from it |
| `sessions.json.migrated-bak` | `agent/session-migrate.ts` | `StoredSession[]` | The legacy single-file store, kept as a backup after the one-time migration. Never deleted |
| `.sessions-migrated-v1` | `agent/session-migrate.ts` | timestamp text | Flag for the one-time `sessions.json` -> per-session jsonl migration (flag-guarded, idempotent) |
| `.max-steps-unlimited` | `migrateUnlimitedSteps` in `agent/config.ts` (boot block in `index.ts`) | timestamp text | Flag for the one-time switch to unlimited step budgets: `maxSteps: 100` / `subagentMaxSteps: 30` (the old defaults) in `meow.json` become `0`; other values are kept. Written only after the migration succeeds |
| `.sessions-model-reset` | `fresh-start.ts` (boot block in `index.ts`) | timestamp text | Flag for the one-time **destructive** v0.37 model switch (every project reset to one native session, `sessions.json` deleted). Written only after the reset succeeds, so an absent flag means the migration is retried on the next launch |
| `snapshots.json` | nothing (legacy) | `SnapshotTurn[]` | Undo history from before `meow.db`: `{ agentId, ts, before: {path: content}, after: {path: content} }`. Imported once by `db/import-snapshots.ts`, never changed |
| `permissions.json` | `agent/saved-permissions.ts` | `SavedPermission[]` | "Always allow" decisions per (project, tool) |
| `browser-trusted.json` | `browser/trusted-store.ts` | `TrustedExtension[]` | Approved Chrome extension ids (`{ id, version?, approvedAt }`) — the browser bridge allowlist; see [08 — Browser bridge](08-integrations.md#83-chrome-browser-bridge) |
| `learned-limits.json` | `agent/learned-limits.ts` | `LearnedLimitEntry[]` | Debounced 500ms; keyed `baseUrl\|model`; values only ever tighten |
| `commands.json` | `agent/commands.ts` `CommandStore` | `Command[]` | User slash commands |
| `models.json` | `models-catalog.ts` | object | Cached models.dev catalog (falls back to the bundled `models-snapshot.json`) |
| `external-api.json` | `external-api/config-file.ts` | object | `{ enabled, port, token, cliPath }` for the external-delegation loopback API; `token` is 32 random bytes (hex), created once and kept until `regenerateToken()`; `port` is `null` when not listening; mode `0600` on POSIX. See [08 — Integrations](08-integrations.md#86-external-delegation-claude-code--meow) |
| `remote.json` | `remote/config-file.ts` | object | `{ origin, deviceId, account }` of the linked meow-chatui server; absent when not linked. The device token is in the vault as `remote:device-token` |
| `bin/meow-delegate.mjs` | `external-api/manager.ts` | file | The external-delegation CLI, copied from `resources/external-api/meow-delegate.mjs` on every app start |
| `terminals/<agentId>/index.json` | `terminal-store.ts` | `TerminalInfo[]` | Session terminal metadata; see [6.4c](#64c-session-terminals-terminalsagentid) below |
| `terminals/<agentId>/<termId>.log` | `terminal-store.ts` | text | Terminal scrollback log (max 512 KiB), pruned on save when not in index.json |
| `logs/<agentId>.log` | `log-manager.ts` | text | Raw PTY output, append-only |
| `logs/<YYYY-MM-DD>-log.txt` | `system-logger.ts` | text | App-wide system log (main/render/agent), append-only, pruned after 7 days on startup |
| `truncation/<agentId>-<toolId>.txt` | `agent/truncation.ts` | text | Full text of truncated tool output, JSON pretty-printed; MCP output is keyed by the call id so a repeat call cannot overwrite an earlier file; cleaned up after 7 days on startup |
| `computer-captures/*.jpg` | `computer/captures.ts` | image | Window and screen pictures on their way from the desktop helper; each is deleted once read, leftovers at the next capture after a start |
| `tool-images/<sessionId>/*.{png,jpg}` | `tool-images.ts` | image | Images returned by tools, shrunk to 1568 px / 1.15 MP. The transcript stores only the path and size. Deleted with the session, and after 30 days on startup |
| `connections/index.json` | `connections/connection-store.ts` | `{ version: 1, accounts: ConnectionAccount[] }` | **Metadata only** — never secrets |
| `connections/vault.json` | `vault.ts` | `{ ref: base64 }` | `safeStorage`-encrypted secrets |
| `connections/runtime/` | `connections/codex-proxy-manager.ts` | random owner-only dir | Sidecar config containing OAuth tokens; removed on graceful shutdown, stale dirs cleaned at next launch |
| `browser-screenshots/`, `browser-snapshots/` | `browser/bridge.ts`, `browser/embedded-browser.ts`, `browser/snapshot-output.ts` | png / text | Page screenshots and structure snapshots produced by `browser_*` tools |
| `browser-extension/` | `browser/chrome-launcher.ts` | files | The unpacked MV3 extension copied from the build output so the user can Load unpacked |
| `Partitions/meow-browser/` | Chromium (`persist:meow-browser`) | Chromium storage | Cookies and site data for the built-in browser, shared by every session. **Not** a Chrome profile — never point it at the user's Chrome data |
| `skills/` | user | `*.md` or `<name>/SKILL.md` | User-level skills |
| `agents/` | user | `*.md` | User-level subagent roles |
| `tools/` | user | `*.js` / `*.cjs` | User-level tools |

### `JsonStore` write semantics

`createJsonStore<T>(filePath, { debounceMs })` (`src/main/json-store.ts`):

- The in-memory cache is authoritative — the file is owned by this process, so `load()` never
  re-parses after the first read. (Re-parsing on every read made long sessions quadratic: the agent
  loop reads the transcript several times per step.)
- Writes are atomic: serialize → write `<file>.tmp` → `rename`.
- On Windows a rename over an existing file can throw `EPERM`/`EACCES`/`EBUSY` while the destination
  is transiently locked (antivirus, Search Indexer, OneDrive). The rename is retried with backoff
  `[10, 20, 40, 80]ms`, then falls back to an in-place `writeFileSync`.
- With `debounceMs > 0`, saves are batched and a `process.on('exit')` hook flushes them; `flush()`
  forces a write (called from `MeowAgentManager.dispose`).
- A file that fails to parse is **renamed to `<file>.corrupt`** rather than discarded, and the store
  starts empty.

### 6.2a The database (`meow.db`)

SQLite through Node's built-in `node:sqlite` (no native dependency), opened by `AppDatabase` in WAL mode with
`synchronous=NORMAL` and foreign keys on. The single-instance lock guarantees one writer. The schema version is
`PRAGMA user_version`; `db/migrations.ts` is an append-only list, each entry run in its own transaction. The
`meta` table holds key/value markers.

| Table | Content |
|---|---|
| `sessions` | One row per session: ids, title, `message_count`, timestamps, `usage` and `todos` as JSON |
| `session_items` | One row per transcript item: `(session_id, seq)` key, `item_id` (not unique), the item as JSON. `seq` only orders; gaps are normal. Holds what the model sees |
| `archived_items` | Items compaction took out of `session_items`, same columns. The chat shows them in front of the live items; an item in both keeps its archived place |
| `delegations` | One row per delegation, the record as JSON; `seq` keeps creation order |
| `subagents` | One row per sub-agent task of a session: `meta` (the Tasks-list row: title, state, times, tools) and `json` (the whole feed record). Written while the run streams (deltas coalesced to 1/s), so the pane and the Tasks list keep their history after a restart; 30-day retention |
| `task_history` | One row per background shell or watch: label, status, start/end and a JSON detail (command, cwd, exit code, watch target, result). The live stores are in memory, so this is what makes a session's task history survive the process; 30-day retention |
| `snapshot_turns`, `snapshot_files` | Undo history (`agent/snapshot.ts`): one row per turn and one per file with its `before`/`after` content as UTF-8 bytes, max 50 turns per agent. `NULL` means the path is absent from that side. Raw text that may hold a NUL character must be a `BLOB`: `node:sqlite` cuts `TEXT` there (JSON columns escape it) |

**Legacy import** (`db/import-*.ts`, run by `openStorage()`): each data set that used to be JSON files is read once
into the database. Its `meta` marker is written in the same transaction, so an interrupted import runs again. The
legacy files are never changed and stay as a backup; an older app version still opens them.

The database opens first in the app-ready chain, and the app never starts on a silently empty history:

| Failure at startup | Behavior |
|---|---|
| Corrupt file | `meow.db`, `-wal` and `-shm` are renamed to `*.corrupt-<timestamp>`, a new database is created, the legacy files are imported again, the error is logged and a dialog tells the user |
| Any other open error, a schema newer than the app, or a failed import | Dialog with the reason and path, then exit; nothing on disk changes |

## 6.3 `meow.json` reference

The complete configuration of the native agent. Missing keys are filled by `mergeDefaults`, so a
partially hand-written file is valid. The UI (Settings) reads it through `configToSettings` and
writes it through `settingsToConfig`.

```jsonc
{
  // ── Providers ────────────────────────────────────────────────────────────
  "provider": {
    "anthropic": {
      "keyRef": "provider:anthropic",     // preferred: reference into the vault
      "apiKey": "",                       // plaintext fallback when safeStorage is unavailable
      "apiKeyEnv": "ANTHROPIC_API_KEY",   // env fallback when neither is set
      "baseUrl": "https://api.anthropic.com",
      "models": ["claude-sonnet-4-5"],
      "providerType": "deepseek",         // optional: forces provider-specific API handling
      "imageModels": { "my-model": true } // optional: whether a model reads images, over the catalog
    }
  },
  "model": "anthropic",                   // the DEFAULT PROVIDER id (historical key name)

  // ── Agents ───────────────────────────────────────────────────────────────
  "agents": {
    "meow": {
      "provider": "anthropic",            // optional per-agent provider override
      "model": "anthropic/claude-sonnet-4-5",  // "provider/model", or a bare provider id (legacy)
      "accountId": "codex-…",             // for account-scoped providers
      "systemPrompt": "You are Meow, a coding agent…"
    }
  },

  // ── Permissions ──────────────────────────────────────────────────────────
  "permission": {                          // merged over DEFAULT_MEOW_CONFIG.permission
    "read": "allow", "write": "allow", "edit": "allow", "glob": "allow", "grep": "allow",
    "apply-patch": "allow", "todowrite": "allow", "task": "allow", "revert": "allow",
    "skill": "allow", "question": "allow", "browser_*": "allow",
    "bash": "ask", "office": "ask"
  },

  // ── MCP servers ──────────────────────────────────────────────────────────
  "mcp": {
    "playwright": { "command": "npx", "args": ["-y", "@playwright/mcp@latest"], "env": {} },
    "remote-thing": { "url": "https://mcp.example.com/sse", "headers": { "Authorization": "Bearer token" } }
  },

  // ── Budgets ──────────────────────────────────────────────────────────────
  "maxContextTokens": 200000,   // optional override; otherwise resolved (learned/live/catalog/128k)
  "maxOutputTokens": 32000,     // optional override; absent = min(known model limit, 32000) is sent
  "maxSteps": 0,                // steps per uninterrupted run; 0 = unlimited (DEFAULT_MAX_STEPS)
  "subagentMaxSteps": 0,        // subagent step cap; 0 = unlimited (DEFAULT_SUBAGENT_MAX_STEPS)

  // ── Compaction ───────────────────────────────────────────────────────────
  "compaction": {
    "auto": true,               // enable automatic compaction
    "tailTurns": 2,             // turns kept verbatim during compaction
    "buffer": null,             // undefined/absent = auto (15% of context, floor 10000)
    "keepTokens": null,         // undefined = auto (6%, floor 4000, clamped to half usable)
    "toolOutputMaxChars": null  // undefined = auto (1.5%, floor 1500); caps tool results only in the text compaction summarizes
  },

  // ── Tool output ──────────────────────────────────────────────────────────
  "toolOutput": { "maxBytes": 51200, "maxLines": 2000 },
  "mcpOutput":  { "maxTokens": 25000 },     // absent = DEFAULT_MCP_OUTPUT_TOKENS
  "sampling": { "glm-*": { "temperature": 0.7 } }, // optional per-model override of the built-in presets (temperature/topP/frequencyPenalty/presencePenalty); OpenAI-compatible providers only

  // ── Integrations ─────────────────────────────────────────────────────────
  "lsp": { "enabled": true, "diagnosticsTimeoutMs": 3000 },
  "notifications": { "needsInput": true, "onDone": true },
  "language": "en",                          // interface + agent reply language: "en" | "vi"
  "computer": { "enabled": false, "deniedApps": [], "showPointer": true, "mode": "full", "hideOtherApps": true }, // computer use (Windows); deniedApps holds lower-case executable paths or Store app ids; showPointer draws a frame and pointer over the window in use in the background; mode is what the model is told to prefer (full | background); hideOtherApps minimizes unapproved apps during full control

  // ── Terminal ─────────────────────────────────────────────────────────────
  "terminal": {
    "shell": "/bin/zsh",        // optional override path/binary for session terminals
    "args": ["-l"]              // optional launch arguments (absent/invalid defaults to [])
  }
}
```

### Normalization rules worth knowing

- **`provider.<id>.models`** accepts a legacy singular `model` string and lifts it into an array.
  Empty/blank entries are dropped.
- **`ollama-cloud`** base URLs are forcibly normalized to `https://ollama.com/v1`. Ollama's docs list
  `https://ollama.com/api`, which is the *native* REST API with no `/chat/completions` — requests
  would 404. Self-hosted Ollama on another host is left alone.
- **`agents.<name>.model`** without a `/` is treated as a *provider* reference (legacy format), not a
  model id.
- **`mcp.<name>.command`** containing spaces is split into `command` + `args` when `args` is empty.
- **`subagentModels`** is no longer part of the format: an existing key is ignored on load and
  dropped on the next settings save. A subagent runs on the parent session's model unless the `task`
  call (or a custom agent's frontmatter) names one.
- **API keys must be printable ASCII.** `connectProvider` rejects anything else with an actionable
  English `[meow]` message, and the LLM stream guards it again for keys stored before that check
  existed.
- **`settingsToConfig`** sets `apiKeyEnv: "<ID>_API_KEY"` for providers that carry neither an
  `apiKey` nor a `keyRef`, so environment-variable configuration keeps working.
- **`terminal`** accepts `{ shell?: string, args?: string[] }`. A non-string `shell` or
  non-string-array `args` is ignored; absent or unconfigured falls back to platform default terminal shells.

### `resolveAgentConfig` resolution order

```
providerName = agentModel?.split('/')[0]
            ?? agents[name].model?.split('/')[0]
            ?? agents[name].provider
            ?? cfg.model                       // the default provider
modelName    = the part after '/', if any

if providerName === 'codex' && accountId:
    → resolve the loopback endpoint from ConnectionsManager (baseUrl + local credential)
else:
    → provider = cfg.provider[providerName]
      model    = modelName if listed in provider.models, else provider.models[0]
      apiKey   = provider.apiKey ?? vault.get(provider.keyRef) ?? env[provider.apiKeyEnv]
```

## 6.4 Session format

Sessions live in the `sessions`, `session_items` and `archived_items` tables of `meow.db` ([6.2a](#62a-the-database-meowdb)).
`SessionDbStore` (`agent/session-db-store.ts`) makes each change in one transaction that touches only the affected
rows, and updates its cached copy after the commit. Listing sessions, opening one and reading a transcript window do
not load the whole transcript; running a turn does.

### 6.4a Legacy layout (per-session JSONL)

Before `meow.db`, each session was its own append-only JSONL file under an encoded project directory, with a side
index for the list metadata. `db/import-sessions.ts` reads this layout once: it skips and logs a file it cannot
parse, drops malformed items, keeps the newer of two copies of one session, and checks the item counts before it
commits.

```
userData/
  projects/<encoded-projectPath>/<sessionId>.jsonl   # transcript, one per session
  sessions-index.json                                # lightweight summaries only
  sessions.json.migrated-bak                         # the legacy file, kept as backup
  .sessions-migrated-v1                              # one-time migration flag
```

- **Path encoding** (`project-encode.ts` `encodeProjectPath`): every `:`, backslash or `/` becomes `-`
  (Claude CLI scheme), so `E:\Git\GitHub\meow-coding` maps to `E--Git-GitHub-meow-coding`. The encoding
  is **not reversible** — the real `projectPath` lives in the file's `meta` record and is the source of
  truth. Distinct project paths can in theory collide onto one directory; harmless, because sessions
  are keyed by `sessionId` and carry their own `projectPath`.
- **One JSON object per line**, discriminated by `type`:

  | type | shape | semantics |
  |---|---|---|
  | `meta` | `{ type:'meta', v:1, sessionId, agentId, projectPath, title, createdAt }` | Always the first line. Carries `agentId` (the pane link) and `projectPath` (source of truth) |
  | `message` | `{ type:'message', uuid, parentUuid, ts, message }` | A transcript message. A user message may carry `context` (`ChatTurnContext`: `note` + `state`, the turn-context baseline or update sent in front of its text); it is persisted with the message, never shown in the UI, and old files without it load as is |
  | `tool` | `{ type:'tool', uuid, parentUuid, ts, tool }` | A transcript tool call |
  | `error` | `{ type:'error', uuid, parentUuid, ts, error }` | A persisted failed-turn notice (`ChatErrorItem`: `id`, `message`, `createdAt`, `retryable`). Rendered as an error card with a Retry button; dropped by `removeError` when the retry succeeds |
  | `title` | `{ type:'title', ts, title }` | Latest-wins |
  | `todos` | `{ type:'todos', ts, todos }` | Latest-wins (replaces the whole list). `parseSessionJsonl` coerces a corrupt (non-array) `todos` to `[]` so a damaged file never propagates a bad value to the renderer |
  | `usage` | `{ type:'usage', ts, usage }` | Latest-wins **running total** snapshot, not a delta |

  Each new `message`/`tool` record links to the previous one via `parentUuid` (a linear chain;
  branching is reserved for future use). The in-memory `StoredSession` shape below is unchanged, so
  the manager, IPC and renderer are unaffected; `session-records.ts` is the pure conversion layer
  (`sessionToRecords` / `serializeSessionJsonl` / `parseSessionJsonl`).
- **One-time migration** (`session-migrate.ts` `migrateSessions`): converts the legacy `sessions.json`
  array into `projects/<encoded>/<id>.jsonl` files + `sessions-index.json`, renames the old file to
  `sessions.json.migrated-bak` (never deletes it) and writes `.sessions-migrated-v1`. It is
  flag-guarded and idempotent. `importSessions` calls
  it first, *after* the v0.37 reset below, which deletes
  `sessions.json` on the launch that performs it. Migrating earlier would back that file up before the
  delete and resurrect it.
- **The v0.37 reset still runs first.** `resetToSingleSession` (`fresh-start.ts`, guarded by
  `.sessions-model-reset`) trims each project to one native session and `rmSync`s `sessions.json`.
  After the JSONL cutover that `rmSync` is a harmless no-op on an already-migrated profile (the file is
  `sessions.json.migrated-bak` then).

```ts
interface StoredSession {
  id: string                 // uuid
  agentId: string
  projectPath: string
  title: string              // 'New session' until the first user message; then its first line,
                             // whitespace-collapsed, truncated to 60 chars with an ellipsis
  items: ChatTranscriptItem[]
  todos: TodoItem[]
  usage: { input, output, cacheRead, cacheWrite, cost }
  createdAt: number
  updatedAt: number          // strictly increasing (see below)
}
```

- **`updatedAt` is guaranteed strictly increasing** (`nextUpdatedAt()` bumps by 1ms when two writes
  land in the same millisecond), so ordering by it is deterministic. Session lists sort by it
  descending; `latest(agentId)` picks the head.
- **Normalization runs once** on first load and the result is cached — normalizing on every read
  walked every transcript item of every session, and the loop reads the transcript several times per
  step.
- `truncateFromLastUser(id)` cuts from the last user message onwards (used by undo) and returns the
  removed items so redo can re-append them.
- `removeMessage(id, messageId)` removes a single message (a steered message the user deleted after
  it was injected).
- Deleting an agent (`removeAgent`) purges its sessions.
- `fork(id, agentId, { throughMessageId, mapItem })` writes a copy (live items and archive) for another agent,
  see [3.12](03-agent-runtime.md#forking-a-session).
- `ensure(id, agentId, projectPath)` returns the session with the given id, creating it if
  absent — so a delegated turn can target a concrete session that does not exist yet.
- `hasMessage(sessionId, messageId)` / `appendMessageIfMissing(sessionId, message)` support
  deterministic, idempotent transcript writes: appending an already-present message id returns
  `false` without writing (used to avoid duplicating delegation/recovery payloads).

### 6.4b Session delegation (`delegations`)

`SessionDelegationStore` (`src/main/session-delegation-store.ts`) persists session-to-session
delegation runs in the `delegations` table of `meow.db`, one JSON row per record. Each record identifies the source peer, the target peer,
their fixed session ids, the task, the lifecycle status and the durable result:

```ts
interface SessionDelegation {
  id: string
  projectPath: string
  sourceAgentId: string
  sourceSessionId: string
  targetAgentId: string
  targetSessionId: string
  targetName?: string       // target display name at creation (survives its removal)
  title?: string            // short task title the delegating session gave it (labels the task row)
  task: string
  status: 'queued' | 'running' | 'waiting_for_input'
        | 'completed' | 'failed' | 'cancelled' | 'interrupted'
  revision: number          // bumped on every transition/metadata change
  targetBusyAtCreation: boolean
  createdAt: number
  updatedAt: number
  startedAt?: number
  finishedAt?: number
  result?: string           // terminal result text (may be truncated)
  resultTruncated?: boolean // true when result was truncated at 64 KiB
  error?: string
  touchedFiles?: string[]
  deliveredAt?: number      // terminal; set once the result message is appended
  wakeAt?: number           // terminal; set once the source wake is claimed
  sourceKind?: 'session' | 'external'   // absent = 'session' (existing records stay valid)
  externalClient?: 'claude'             // set when sourceKind is 'external'
  planKey?: string                      // normalized plan path; external records only
  targetKind?: 'session' | 'cli'        // absent = 'session'; 'cli' = the Antigravity CLI (targetAgentId 'antigravity')
}
```

- `delegate_session` records target a **sub-session created for the run**: `targetAgentId` /
  `targetSessionId` / `targetName` point at a session spawned in the source's project, whose
  `AgentConfig.parentAgentId` is the source agent (the sidebar nests it under that row). The source may
  have at most five nonterminal records; the target itself is never reused, so parallel delegations run
  independently.
- `sourceKind: 'external'` records come from the [external delegation](08-integrations.md#86-external-delegation-claude-code--meow)
  API: `sourceAgentId`/`sourceSessionId` are the sentinel `external:claude`, there is no source session
  to append results to or wake, and `planKey` is how the facade finds the session to reuse for a given
  plan.
- `projectPath` is normalized (Windows: lower-cased, forward slashes) for cross-process identity.
- Every state change is **revision-checked and idempotent**: `transition` accepts only
  `expectedRevision` and only a transition present in the explicit table; `markDelivered` /
  `markWoken` are the sole post-terminal metadata mutations and are also revision-checked. Callers
  receive clones so state cannot be mutated outside a transition.
- `recoverInterrupted()` lists `running`/`waiting_for_input` records (restart recovery).
- `purgeTerminalBefore(cutoff)` drops terminal records whose `finishedAt` predates the cutoff
  (30 days; earlier when both participating sessions have been deleted).

### 6.4c Session terminals (`terminals/<agentId>/`)

`TerminalStore` (`src/main/terminal-store.ts`) and `TerminalManager` (`src/main/terminal-manager.ts`)
manage per-session embedded terminals. Each session may have up to 8 terminals (`MAX_TERMINALS_PER_SESSION = 8`),
persisted in `userData/terminals/<agentId>/`:

- **`index.json`** — array of `TerminalInfo` metadata:
  ```ts
  interface TerminalInfo {
    id: string            // 'term_' + 10 random base36 chars
    agentId: string
    title: string         // shell name until the user renames
    userTitle?: string
    cwd: string
    status: TerminalStatus // 'running' | 'exited'
    exitCode?: number
    restored?: boolean    // true when loaded from disk after an app restart
    createdAt: number
  }
  ```
- **`<termId>.log`** — UTF-8 scrollback log per terminal, capped to 512 KiB (`SCROLLBACK_BYTES`).
- **Atomic writes**: Written via `writeFileAtomic` (`src/main/atomic-write.ts`). On save, any `.log`
  files without matching terminal IDs in `index.json` are pruned.
- **Cleanup**: When all terminals in a session are removed or `save` is called with empty info, the
  `<agentId>/` folder is deleted via `removeSession(agentId)`.
- **Restoration**: On application restart, previously running terminals are loaded with `status: 'exited'`,
  `restored: true`, and scrollback seeded with the saved log plus a notice prompt (`[meow] Restored after restart — press Restart to start a new shell.`).

## 6.5 Project-level configuration (`.meow/`)

```
<project>/
  AGENTS.md            inlined into the system prompt (walked up to the git root)
  CLAUDE.md            fallback when no AGENTS.md exists anywhere along the walk-up path
  .meow/
    commands/*.md      project slash commands: frontmatter name/description, body = template
    skills/            project skills: <name>/SKILL.md or *.md with frontmatter name/description
    agents/*.md        project subagent roles
```

### Instruction discovery (`loadInstructions`)

1. The first existing **global** file: `~/.config/meow/AGENTS.md`, else `~/.claude/CLAUDE.md`.
2. Walk up from the agent cwd, stopping at the directory containing `.git` (or the home directory).
3. **Single-type priority**: if *any* `AGENTS.md` exists along that path, only `AGENTS.md` files are
   collected; otherwise the walk collects `CLAUDE.md` files. (This mirrors opencode.)
4. All collected files are inlined into the system prompt as
   `Instructions from: <path>\n<content>`.
5. Module-level instruction files *below* the root are **not** inlined — they attach on demand when
   the model reads a file near them, via `instructionFilesForFile` and `ToolContext.onFileRead`,
   deduped against both the system prompt and what was already attached this session.

### Subagent role file format

```markdown
---
name: db-migrator
description: Writes and runs database migrations
tools: read, glob, grep, edit, bash
model: anthropic/claude-sonnet-4-5
deny: git
ask: bash
---

You are a database migration subagent. …
```

`tools` is filtered against the tools that actually exist. `deny`/`ask` may only **tighten** what the
user's own rules already grant — **there is no `allow` key**.

### Project command file format

```markdown
---
name: deploy
description: Deploy the current branch
---

Deploy branch $1 to environment $2.
Current status: !`git status --short`
Everything else: $ARGUMENTS
```

## 6.6 Renderer-side persistence (`localStorage`)

| Key | Value |
|---|---|
| `meow.theme` | one of `'dark'` (default), `'light'`, `'macos'`, `'macos-dark'`, `'bento-light'`, `'bento-dark'` |
| `meow.language` | `'en'` (default) / `'vi'` — mirror of `meow.json`'s `language` so the first paint is already translated |
| `meow.rightpanel.open` | `'1'` / `'0'` |
| `meow.rightpanel.tab` | `'tree'` / `'artifacts'` |
| `meow.rightpanel.width` | number, clamped to 240–600 |
| `meow.rightPanels.width` | number, docked right-side panel column width (320–1600px, default 420px) |
| `meow.pane.filesWidth` | number, Files sidebar width inside the pane (≥ 160px); absent = CSS default |
| `meow.sidebar.expanded` | JSON map of project path → expanded (bool) |
| `meow.activeSessionByPath` | JSON map of project path → active session id |

`src/renderer/src/theme.ts` exposes `applyTheme()` and `watchTheme()`; `main.tsx` calls both before
first paint. The same pattern applies to the font size (`font.ts`) and the language (`i18n/index.ts`,
see [9.7](09-ui-guide.md#97-localization-i18n)).

## 6.7 Environment variables

| Variable | Read by | Effect |
|---|---|---|
| `MEOW_USER_DATA` | `src/main/index.ts` | Overrides the Electron `userData` directory (used by e2e tests) |
| `MEOW_BROWSER_BRIDGE_PORT` | `src/main/index.ts` | Overrides the browser bridge port `3927`; `0` picks a free one (`playwright.config.ts` sets it so the user's Chrome extension cannot reach a test app) |
| `MEOW_E2E_MOCK_CONNECTIONS=1` | `src/main/index.ts` | Serves the connection IPC channels from `E2EConnectionFixtures` instead of the real manager |
| `MEOW_E2E_FAKE_DESKTOP=1` | `src/main/index.ts` | Replaces the computer use helper with `E2EDesktopDriver`; ignored in packaged builds |
| `MEOW_GIT_BASH_PATH` | `agent/tools/bash.ts` | Explicit Git Bash path on Windows |
| `TAVILY_API_KEY` | `agent/tools/websearch.ts` | Required for the `websearch` tool |
| `<PROVIDER>_API_KEY` | `agent/config.ts` `resolveApiKey` | Fallback API key when neither `apiKey` nor `keyRef` is set |
| `ELECTRON_RENDERER_URL` | `src/main/index.ts` | Dev-server URL; when absent the built `index.html` is loaded |
| `PORTABLE_EXECUTABLE_FILE` | `updater.ts` | Marks a Windows portable build → auto-update disabled |
| `APPIMAGE` | `updater.ts` | Marks a Linux AppImage → auto-update disabled |
| `OFFICECLI_SKIP_UPDATE` | `agent/tools/office.ts` | Always set to `1` when spawning OfficeCLI |
| `CLIPROXY_PLATFORM` | `electron-builder.ts`, `scripts/build-cliproxy.mjs` | Platform of the sidecar to build and package |
| `CLIPROXY_ARCH` | `scripts/build-cliproxy.mjs` | Arch of the sidecar to build; packaging uses the arch being packaged |

## 6.8 Network endpoints and ports

| Endpoint | Direction | Purpose |
|---|---|---|
| `127.0.0.1:3927` (HTTP + WS) | app listens | Browser bridge. `GET /api/status` returns `{port, status}`; the WS endpoint speaks the hello/command protocol |
| `127.0.0.1:<ephemeral base + i>` | app listens (via sidecar) | One OpenAI-compatible proxy port per Codex account |
| `localhost:1455` / `localhost:1457`, path `/auth/callback` | app listens temporarily | Codex OAuth redirect — these exact ports are registered with `auth.openai.com`; a random port is rejected |
| `1305` | dev only | electron-vite renderer dev server (`strictPort: true`) |

Everything the app itself listens on binds **loopback only**.
