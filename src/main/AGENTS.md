# AGENTS.md — src/main

Electron main process. The only place allowed to spawn/kill processes. Owns PTY, stores, services, IPC
handlers and the app lifecycle.

## Key files

- `index.ts` — `MainApp` coordinates everything: setState, forwards `agent:state`/`git:status` events
  to the renderer; `registerIpcHandlers`; window lifecycle; `before-quit` → `terminals.flush()`,
  `Promise.allSettled([terminals.stopAll(), pty.stopAll(), antigravity.cancelAll()])`.
  `MainApp.removeAgent(projectPath, agentId)` deletes a session together with every delegated
  sub-session (`workspace-store.descendantIds`), cleaning the agent runtime, terminals, browser tabs,
  delegation records and state for each.
  Composes `TerminalManager` (`userData/terminals`, dedicated `PtyManager`, `resolveTerminalShell` via `meow.json`)
  and exposes session terminal IPC channels; cleans up terminals on `agent:remove` before workspace removal.
  Composes `AntigravityCli` (`cli-agents/`): readiness check/test IPC via `registerCliAgentsIpc`, runs delegated CLI tasks for the delegation runtime (`runCliTask`/`stopCliTask`), and terminates active runs on quit.
  Composes the delegation runtime: owns the `SessionDelegationStore` (`meow.db`) +
  `SessionDelegationService`, implements `runtime.createSubSession` (resolves the model through
  `meowAgent.resolveDelegationModel`, writes the `parentAgentId`-tagged agent, registers it with
  `ensureAgent`, and pushes `workspace:changed` so the sidebar lists it at once), passes the narrow
  `delegation` adapter (create/createCli/checkCli) into `MeowAgentManager`,
  starts the service on ready, suspends+flushes on quit, drives `notifyAgentAvailable` on each turn
  done/error and on the manager's `onAgentAvailable` (idle `/compact` end), and handles agent/project removal.
  The main window logs `render-process-gone` (reason/exitCode), `unresponsive` and `responsive` to the
  system log — a dead renderer paints the near-black window background and freezes interaction, so these
  events are the only way to capture that failure (a crashed renderer cannot log for itself).
  Owns the `ExternalApiManager` (`external-api/`): starts it after the delegation service, stops it on
  quit, forwards external delegation changes to its long-poll waiters, and pushes `workspace:changed`
  when the facade adds a project or session. After the API and the delegation service have started it
  calls `externalFacade.resumeQueued()` so queued external tasks from a previous run start.
  Owns the `RemoteManager` (`remote/`): every chat event also goes to it, whether or not a window exists; session
  rename/model/mode changes, removals, undo and redo notify it. Started last on ready, reconnected on resume, closed
  first on quit.
  Every best-effort step in the app-ready chain is guarded (`delegations.load()`, `ensureExtensionInstalled`,
  the v0.37 reset, `migrateUnlimitedSteps`): a locked/read-only `userData` must not reject the ready chain,
  which would skip `registerIpcHandlers`/`createWindow` and launch to a windowless app. `delegations.load()`
  needs `try/catch` rather than `.catch()` — it reads the file synchronously, so a bad path throws before a
  promise exists.
- `meow-agent-manager.ts` — `MeowAgentManager`: orchestrates the agent chat loop, sessions, commands,
  permissions, subagents, MCP/user tools, stats, settings. The only place that orchestrates the native agent.
  The runner and `createTaskTool` both receive `affinity: () => sessionAffinity(this.activeSessionId(agent.id))`,
  so every step, both compaction requests and a subagent share the active session's stable provider-facing
  cache id (subagents resolve it when they start).
  Tracks draft session model preferences (`DRAFT_SESSION_ID`) and resolves default models for unmaterialized sessions (`defaultSessionModel()`: last used model, else the default provider — also used for sessions created by external delegation);
  `suggestFiles` for a draft session (`DRAFT_SESSION_ID`) falls back to the active project path, so `@`-file
  completion works before the session exists.
  `notifyInputNeeded(agentId, reason?)` raises the same "input needed" notification a pending prompt uses
  (browser handoff reuses it).
  `cancelBackgroundSubagent(agentId, taskId)` (the `agent:subagent-cancel` IPC) aborts one background
  sub-agent through the handle `onBackgroundStart` stored; a foreground sub-agent belongs to the parent's
  turn and returns `false`, so only the turn's Stop ends it.
  `subagentMessage(agentId, taskId, text)` (the `agent:subagent-message` IPC) is the sub-agent pane's
  composer: it enqueues a steer on the agent's latest `TaskTool` while that task runs (the runner takes
  it at its next step boundary) or resumes a finished session through `task_id`; `removeSubagentQueued`
  (`agent:subagent-queue-remove`) drops a queued steer. The manager keeps the latest `task` tool per
  agent (`taskTools`) because the session map and the steer queue live on the tool.
  Persists every sub-agent feed: `setOnEvent` folds each `subagent-event` (the shared
  `foldSubagentEvent`) into a per-task record and writes it to `SubagentTranscriptStore` — structural
  events immediately, streamed deltas coalesced to one write per second (flushed on stop/removal) —
  starting from the stored record on a resume, so a follow-up extends the earlier turns instead of
  replacing them. `listSubagents(agentId)` / `getSubagent(agentId, taskId)` back the
  `agent:subagent-list` / `agent:subagent-transcript` IPC. The history is purged on agent removal and,
  for records past 30 days, at startup (`purgeStaleSubagents`).
  Mirrors the session's live background work into `TaskHistoryStore` (`onTasksChanged`, called from the
  shell/monitor `start`/`exit`/`resolve`/`cancel` paths, which also fire `onMonitorsChanged`) and exposes
  `listTasksHistory(agentId)` (`procs:history`) — that is what lets the Tasks pane list a shell or watch
  after a restart; `purgeStaleTaskHistory` drops rows past 30 days at startup.
  Failed turns are persisted: `emitError(agentId, message, retryable)` appends an `error` transcript item
  and emits the `error` `ChatEvent` with `errorId`/`retryable`; `retryTurn(agentId, errorId)` (the
  `chat:retry` IPC) removes that item, emits `error-removed`, and starts a new turn with
  `RETRY_TURN_PROMPT` (a hidden `<system-reminder>` continuation instruction).
  `compactSession(agentId, focus)` backs `/compact`: mid-turn it calls `runner.requestCompact`; idle it
  claims `running` + `compacting` and a controller (so sends queue and `stop()` aborts), runs
  `runner.compactNow`, then drains the queue. It refuses a `/compact` while one is already in flight
  (including the idle auto-compactor, which sets `compacting`), emitting a `notice`
  `[meow] Compaction already in progress.` and returning; its `finally` releases `running`/the
  controller only when the controller is still its own (so a `stop()` followed by a new turn is not
  clobbered). `sendQueuedNow(agentId, id)` (the composer's send-now) promotes that message to the head
  of the queue, re-emits `queue-updated`, then reuses `stopAndDrain` when a turn is running (else
  `drainQueue`) — routing it through the abort path is what lets the aborted turn's tool results
  settle before the new turn appends its user message. When it ends with the slot free it calls the `onAgentAvailable` dep (wired in `index.ts`
  to `delegationService.notifyAgentAvailable`), since an idle compaction emits no `done`/`error`.
  Bridges background shells to the renderer for the Tasks panel: owns a `procSubscriptions` set and, on
  construction, forwards a shell's `data`/`exit` only while it is subscribed (`backgroundProcsList(agentId)`,
  `monitorsList(agentId)`, `killBackgroundProc(id)`, `subscribeBackgroundProc(id)` returning backlog+status,
  `unsubscribeBackgroundProc(id)`), via the `onBackgroundProcData`/`onBackgroundProcExit` deps; cleared on dispose.
  A shell starting or exiting also fires `onMonitorsChanged` (the `procs:monitors-changed` push), so the chat's
  background tasks card and the Tasks pane refetch without polling.
  In-flight permission/question prompts are stored (with their content) so a remounted chat panel can restore
  them via `getPendingPrompt` instead of leaving the agent waiting forever. Emits `onPromptStateChange`
  (agent started/stopped waiting on input) and exposes `listPendingPrompts()` for the sidebar "needs input"
  badges; notification clicks call `onActivateAgent(agentId)` so the renderer can jump to the agent's
  project + session. Registers the `delegate_session`, `delegate_result` and `delegate_cli` tools per runner (bound to a narrow `deps.delegation`
  adapter), registers a delegation monitor under the delegation id at creation (`watchDelegation`, so `monitor({ id, wait: true })`
  works), tracks a fixed `AgentRunContext` + correlated output per in-flight turn (`activeRuns`;
  `runSessionId(agentId)` routes transcript/usage/todos/artifacts to the fixed run session even if the UI
  switches session mid-run), delivers delegation results as data (the transcript note keeps the body for the user,
  `toLlmMessages` reduces it to a `delegate_result` pointer, the wake is a fixed instruction on the pinned source
  session and only while idle (a wake landing mid-turn is parked and drained when the turn settles) — nothing is queued
  on the user queue or persisted as a user turn), exposes the delegation runtime
  (`resolveDelegationAgent`/`isBusy`/`runDelegatedTurn`/`appendDelegationResult`/`wakeDelegationSource`;
  a delegated run persists its incoming message deterministically and re-emits it as a `user-message`
  event (only when the store actually wrote it, so recovery cannot duplicate the bubble); `onUserMessage`
  is not called, so delegation does not drive the sidebar auto-name hook (the store's first-message
  session-title derivation still applies)),
  and resolves the sub-session's model for `delegate_session` (`resolveDelegationModel(sourceAgentId,
  query?)`: the source's model by default, else a user-requested model matched against the configured
  providers/accounts; an ambiguous/unknown value errors with the candidates). The query half is shared as
  `resolveRequestedModel(query)`.
  `ensureAgent(agent)` awaits registration of a native session (used by external delegation for
  projects that were never opened, and by `delegate_session` to register a sub-session without touching
  the draft-session model preference).
- `pty-manager.ts` — node-pty wrapper, emits `data`/`exit` events. `buildSpawnCommand` wraps non-`.exe`
  commands through `cmd.exe` on Windows (ConPTY cannot spawn `.cmd` shims directly). `startTerminal` spawns
  session terminals directly without shim wrapping; `writeRaw` sends raw terminal input without
  newline rewriting. Uses `tree-kill` to kill the entire process tree on stop.
- `terminal-shell.ts` — `resolveTerminalShell`: resolves shell executable, launch arguments, and tab display name for session terminals (configured shell if exists, then Windows Git Bash/PowerShell, or POSIX `SHELL`/bash).
- `terminal-buffer.ts` — `ScrollbackBuffer`: in-memory scrollback buffer with byte cap and UTF-16 surrogate safety; `OutputBatcher`: coalesces terminal output chunks within a time window or flushes synchronously on size threshold.
- `terminal-store.ts` — `TerminalStore`: persists session terminal metadata (`userData/terminals/<agentId>/index.json`) and scrollback logs (`<termId>.log`) via `writeFileAtomic`, prunes stale log files on save, and tolerates missing or corrupt index files.
- `terminal-manager.ts` — `TerminalManager`: orchestrates session terminal lifecycles (`create`, `list`, `attach`, `detach`, `write`, `resize`, `rename`, `restart`, `kill`, `removeSession`, `flush`, `stopAll`) with max 8 terminals per session cap, dedicated `PtyManager` instance, scrollback buffering (512 KiB cap), output batching (16ms / 64 KiB), periodic running-session persistence (30s), and generational tracking to guard against late exit events.
- `workspace-store.ts` — CRUD on `JsonStore<T>` (`userData/workspaces.json`); `list()` returns session summaries newest-first, with each delegated sub-session (`AgentConfig.parentAgentId`) placed directly under its parent (`SessionMeta.parentAgentId` marks the nesting; an orphaned child is listed as a root). `descendantIds(projectPath, agentId)` feeds the cascade delete in `MainApp.removeAgent`.
- `session-delegation-store.ts` — durable `SessionDelegation[]` store for session-to-session delegation
  (the `delegations` table of `meow.db`, one row written per change): revision-checked/idempotent transitions, post-terminal `deliveredAt`/`wakeAt`
  metadata, `recoverInterrupted()` for restart recovery, and `purgeTerminalBefore()` retention. Project paths
  are normalized (Windows lower-cased + forward slashes). See `docs/reference/06-data-and-storage.md#64b`.
- `session-delegation-service.ts` — `SessionDelegationService`: orchestrates delegation lifecycle by
  pumping a per-target scheduler (`start`/`notifyAgentAvailable`/`flush`/`suspend`). `create({ sourceRun,
  task, title?, model? })` is async: it validates (user-origin run, ≤32 KiB task, ≤5 nonterminal per
  source), asks `runtime.createSubSession` for a **new** session in the source's project (so no target id
  is ever passed) and queues the task on it, storing `targetName` for result labels. `createCli` is
  unchanged. It runs queued
  FIFO via a `DelegationRuntime`, persists terminal results, marks `deliveredAt`/`wakeAt`, truncates
  UTF-8 results to 64 KiB, stores the turn's `endReason` (`max-steps`/`stuck`/`length`/`refusal`, from
  `AgentTurnResult.endReason`, which the manager captures from the run's `done` event; a cut turn with no assistant text is still
  `completed` — only an abort is `cancelled`), recovers on restart (interrupt in-flight, resume queued, redeliver once), and
  handles agent/project removal. `createCli({ sourceRun, task })` targets
  the Antigravity CLI (`targetKind: 'cli'`, fixed target id `antigravity` so runs are serial, runs via `runtime.runCliTask` in the source project folder, cancels
  via `runtime.stopCliTask(delegationId)`, delivers result and wakes the source Meow session). `createExternal` (source-less
  `sourceKind: 'external'` records: no source checks, no result append/wake, only `markDelivered`) and `cancel(id)`
  (queued → cancelled; running → `runtime.stopRun` or `runtime.stopCliTask`, then waits up to 5 s for the terminal status
  and returns the latest record). `validateTaskText` (trim, non-empty, ≤ 32 KiB) is exported for the external facade.
- `session-db-store.ts` (in `agent/`) — session storage in `meow.db`; `db/import-sessions.ts` imports the older per-session JSONL files once.
- `db/app-database.ts` — `AppDatabase`: the only importer of `node:sqlite`. Opens `userData/meow.db` (WAL), runs
  `db/migrations.ts` (append-only list, `user_version`), cached `prepare`, synchronous `transaction` (nested calls
  join), `getMeta`/`setMeta`, `AppDatabase.memory()` for tests. A corrupt file is parked as `*.corrupt-<ts>` and
  replaced; any other open error, or a newer schema, throws and `openStorage()` in `index.ts` shows a dialog and
  exits. `openStorage()` runs first in the app-ready chain, right after the v0.37 reset, and
  also runs the one-time legacy imports (`db/import-*.ts` through `importOnce` in `db/legacy-import.ts`).
- `fresh-start.ts` — one-time **destructive** v0.37 model switch: `resetToSingleSession` replaces every
  project's agents with a single fresh native session and deletes `userData/sessions.json`. Runs once,
  guarded by the flag file `userData/.sessions-model-reset` (written only after the reset succeeds). The
  boot call in `index.ts` is wrapped in `try/catch`, so a locked/read-only `userData` skips the migration
  for that launch and retries on the next one instead of rejecting the ready chain.
- `atomic-write.ts` — `writeFileAtomic(filePath, data)`: atomic write via temp file + rename, retrying transient Windows rename locks (EPERM/EACCES/EBUSY) with backoff before falling back to an in-place write; creates parent dirs. Shared by `json-store.ts` and `session-migrate.ts`.
- `json-store.ts` — `JsonStore<T>` interface + `createJsonStore` (in-memory cache, atomic temp+rename write via `writeFileAtomic`, retries the rename on transient Windows locks then falls back to an in-place write, optional `debounceMs` batching with `flush()`, parse error → `[]` after parking the file as `.corrupt`).
- `log-manager.ts` — appends each agent's output to `userData/logs/<agentId>.log`.
- `system-logger.ts` — appends app-wide logs (main/render/agent, INFO/WARN/ERROR) to `userData/logs/<YYYY-MM-DD>-log.txt`, prunes files older than 7 days on startup.
- `git-status-service.ts` — `git status --porcelain=v2 -b --untracked-files=all` (5s timeout), parses branch,
  dirty count, the upstream (`# branch.upstream`) and the ahead/behind counts (`# branch.ab +N -M`).
  `--untracked-files=all` counts each file inside a new directory instead of collapsing it into one entry.
- `alert-service.ts` — emits `idle` after a threshold (default 5 minutes) and `exit` (based on exit code).
- `i18n.ts` — `setMainLanguage(language)` + `t(key, params?)` for what main produces that the user reads: the
  tray menu, the OS notifications and the `[meow]` notices/errors in the chat feed. Fed from `meow.json`'s
  `language` at boot and on every settings save; the `[meow]` marker stays, its text is translated. Logs,
  agent-facing text and technical diagnostics (provider/API errors) stay English.
- `notification-service.ts` — native Electron `Notification` for events that need input/done. Throttles
  per (agent × `kind`) — a fresh "needs input" is never suppressed by a recent "done" for the same agent.
  The "Input needed" notification click is wired in `index.ts` (`onActivateAgent`) to focus the window and
  send `Channels.EventActivateAgent` so the renderer navigates to the waiting agent's project + session.
- `file-suggest.ts` — file suggestions for `@`-mentions (deep search across the entire project tree, ignores
  node_modules/.git/out/dist).
- `file-watcher.ts` — recursively watches the project, filters text files, batches changes (debounce 500ms).
- `project-encode.ts` — `encodeProjectPath(projectPath)`: encodes a project path into a single
  directory-name segment (Claude CLI scheme: every `:`, `\`, `/` → `-`). Not reversible; the true
  projectPath lives in each session file's meta record.
- `project-search.ts` — project-wide content search (`searchProject`, plus `searchProjectDetailed` returning
  hits, `incomplete: 'results' | 'files' | 'time'` and `scannedFiles`), shared by the agent's `grep` tool and
  the renderer Files overlay (`files:search`). A plain search runs in ripgrep (`ripgrep.ts`); with `include`,
  `files` or `maxCandidates`, or when ripgrep cannot answer, the JavaScript engine runs instead (`engine: 'js'`
  forces it in tests). Its candidates come from `git ls-files -co --exclude-standard`
  (falling back to a glob when there is no repository or nothing is listed for the directory), read in
  parallel batches, capped at `SEARCH_MAX_CANDIDATES` (20 000) with a `SEARCH_TIME_BUDGET_MS` (20 s) budget,
  a leading `(?i)` accepted; `dir-lister.ts` additionally exposes `listProjectDir` for the overlay's
  non-ignoring, project-scoped tree.
- `ripgrep.ts` — `ripgrepPath` (bundled `@vscode/ripgrep-<platform>-<arch>` binary, from `app.asar.unpacked` when
  packaged) and `searchWithRipgrep` (`rg --json`, sorted before it is cut to the result cap; `null` when there is
  no binary, the pattern is not supported or nothing was searched).
- `tool-images.ts` — `ToolImageStore`: images returned by tools, one folder per session under `userData/tool-images` (`save`, `load` as base64 with a 24-entry cache, `copyTo` for a forked session, `removeSession`, `purgeOlderThan`). `normalize-image.ts` (Electron `nativeImage`) shrinks and re-encodes, using the limits in `image-fit.ts`.
- `media-protocol.ts` — registers the privileged `meow-media:` scheme (`registerMediaScheme`, called before the app is ready) and its handler (`registerMediaProtocol`, on ready): streams local image/video files for chat media with `Cache-Control: no-store` and 206 range responses so `<video>` can seek; rejects non-media extensions and missing files.
- `file-viewer.ts` — file content reading (`readFileContent`, `isTextPath`, `looksLikeBinaryContent`, `MAX_VIEWER_BYTES`), image content reading (`readImageDataUrl`, `isImagePath`, `MAX_IMAGE_BYTES`), and opening files with the system app (`openWithSystemApp`). The `file:open` handler classifies a path (`viewer` for the renderer's Preview panel, `system` for the OS app, `missing` for the notification); it never creates a window.
- `model-select.ts` — `resolveModelQuery(query, refs)` matches a free-form model request (exact `provider/model`, exact model id, or words like "claude sonnet") against the configured models and returns a unique match or the tied candidates; `formatModelCandidates` renders them for tool errors. Used by `MeowAgentManager.resolveRequestedModel`.
- `provider-usage.ts` — plan limits of OpenCode Go (`/inference/go/v1/usage`) and the workspace balance for Go and Zen (`/console/api/billing/status`), cached 60s per key; `providerUsageKind` decides which providers report what and never sends a key to another host. Read through `meow-agent-manager.getProviderUsage`.
- `models-catalog.ts` / `model-variants.ts` — model provider catalog + variants (reasoning, pricing) + which models read images (`CatalogProvider.images`; the manager's `modelAcceptsImages` puts the user's `imageModels` setting first and treats unknown as no); `fetchLiveModelsInfo` syncs any OpenAI-compatible `/models` endpoint (used when connecting a provider or clicking "Sync models"). `meow-agent-manager.connectProvider` accepts a hand-typed `models[]` (the way to add an arbitrary OpenAI-compatible baseUrl + key), falling back to live `/models` → catalog → stored list.
- `updater.ts` — electron-updater wrapper, emits `UpdaterStatusEvent`. Background updates:
  `autoDownload` + `autoInstallOnAppQuit` are on, and `install()` uses `quitAndInstall(true, true)`
  so the NSIS installer runs silently and relaunches the app. `install()` while a download is in
  flight does not call `downloadUpdate()` again (it returns the running promise and would do nothing):
  it sets `restartWhenReady`, reports it on `download-progress`, and restarts on `update-downloaded`;
  `cancelInstall()` drops it. `getStatus()` replays the last event for `updater:get-status`, and a
  manual check on an already-downloaded version re-emits `downloaded` instead of returning silently.
  `MainApp.startUpdatePolling()` checks at startup, every 4 hours and after `powerMonitor` resume, and
  a failed background check retries once after 5 minutes (max 2 per session). The `downloaded` OS
  notification is skipped while the window is focused (the renderer shows its own toast).
- `window-chrome.ts` — `getWindowChromeOptions`: hides the title-bar on Windows/Linux; `applyTitleBarTheme` re-colors the Windows overlay (min/max/close) live when the app theme toggles dark/light. `createWindow` in `index.ts` sets `minWidth: 480, minHeight: 520` — the renderer's `small` layout tier floor (`src/renderer/src/layout.ts`). The OS draws those buttons, so `TITLE_BAR_COLORS` is their only color source and must equal the renderer's title bar surface (`.title-bar-right` → `var(--bg-chat)`, the chat surface); `tests/unit/window-chrome.test.ts` parses `styles.css` and fails if the two drift apart.
- `vault.ts` — encrypted secret store (safeStorage) for provider API keys.
- `cli-agents/` — Antigravity CLI as a headless delegation worker (binary check, run manager, stream parser); see its AGENTS.md.
- `browser/` — backend contract, per-session router (built-in default; `targetFor` feeds the turn reminder's browser block via `MeowAgentManagerDeps.browserState`), built-in backend (`embedded-browser.ts`) with the Electron host (`electron-tab-host.ts`: page + shield views; `viewport-metrics.ts` holds metrics-override changes back while a navigation is uncommitted), Chrome backend (BrowserBridge + Chrome launcher; `ownerId`/`overlayLabels` on bridge commands, per-session working tab reuse/cap in the extension, localized control overlay), Electron-free tab/command core (`browser-tab.ts` with the control state, lease, site approval and handoff, `cdp-commands.ts` with the sensitive-field refusal, `site-approval.ts`; `isLoopback` lives in `src/shared/loopback.ts`; a tool-level `allow` the user chose (not the default `browser_*: allow`), carried as `ToolContext.preapproved`, skips both in-page prompts; the `browser_evaluate` prompt's `Always allow` answer saves that always-allow through `BrowserCall.allowAlways` → `ToolContext.saveAlwaysAllow` → `SavedPermissions`), the panel/IPC surface in `embedded-browser.ts` (one on-screen tab, newest placement wins, freeze generation guard, user tab actions), trusted-extension store, snapshot format and snapshot file output.
- `external-api/` — loopback API + CLI for delegation from Claude Code; see its AGENTS.md.
- `remote/` — remote control of single sessions from meow-chatui (outgoing WebSocket); see its AGENTS.md.

## Conventions

- Pure services (PtyManager, stores/services) do not import Electron UI — testable with Vitest.
- Agent state only changes via `MainApp.setState`; the renderer is only notified when a "visible" field
  changes (status/exitCode/alert).
- Events pushed to the renderer via `win.webContents.send(Channels.Event*)`; the payload must match the contract
  in `src/shared/ipc.ts`.
- Adding IPC: add a channel to `Channels` + a method to `AgentApi` (`src/shared/ipc.ts`), a handler in
  `registerIpcHandlers`, and the corresponding implementation in preload. Do not hardcode channel strings.
- On agent exit: insert an English hint with the `[meow]` prefix if it exits with an error (code ≠ 0) and has no output.
- Avoid orphan processes: every stop path goes through `tree-kill`; verify after changing stop logic.

## Testing

- Unit: `tests/unit/` — one test file per module: pty-spawn-command,
  window-chrome, updater, models-catalog, model-variants, notification-service, file-suggest,
  file-watcher, git-status-service, alert-service, atomic-write, json-store, project-encode, log-manager,
  workspace-store, meow-agent-manager, ipc-contract, terminal-shell, terminal-buffer, terminal-store,
  terminal-manager, cli-binary-manager, cli-agents-manager, ...
- Integration: `tests/integration/pty-manager.test.ts` (real spawn via ConPTY, uses fixture CLI),
  `tests/integration/terminal-manager.test.ts` (session terminal lifecycle via dedicated PTY),
  `agent-stream-overlap.test.ts`, `browser/bridge-flow.test.ts`.
- Run: `npm run typecheck`, `npm test`.