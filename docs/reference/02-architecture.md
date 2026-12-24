# 02 — Architecture

## 2.1 Process topology

Meow Coding is three Electron processes plus two optional companions that connect over WebSocket.

```
┌────────────────────────────────────────────────────────────────────────────┐
│ Electron app                                                               │
│                                                                            │
│  ┌──────────────┐   contextBridge    ┌──────────────┐   ipcMain.handle     │
│  │  renderer    │ ─────window.api──▶ │   preload    │ ─────invoke──────▶   │
│  │  (React 19)  │ ◀── callbacks ──── │ (AgentApi)   │ ◀── webContents ──   │
│  └──────────────┘                    └──────────────┘        .send         │
│         ▲                                                        │         │
│         │                                            ┌───────────▼───────┐ │
│         │                                            │       main        │ │
│         │                                            │  MainApp          │ │
│         │                                            │  ├ PtyManager     │ │
│         │                                            │  ├ MeowAgentMgr   │ │
│         │                                            │  ├ stores/services│ │
│         │                                            │  ├ BrowserBridge  │ │
│         │                                            │  ├ EmbeddedBrowser│ │
│         │                                            │  ├ ComputerService│ │
│         │                                            │  ├ ConnectionsMgr │ │
│         │                                            └───────────────────┘ │
└─────────┼──────────────────────────────────────────────────┬───────┬───────┘
          │                                                    │       │
                                                    ws://127.0.0.1
                                                             │
                                          ┌──────────────────▼──┐
                                          │ Chrome MV3 extension│
                                          │ (real user profile) │
                                          └─────────────────────┘
```

Security posture of the main window (`src/main/index.ts` `createWindow`):

```ts
webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: false }
```

`ipcRenderer` is **never** exposed to the window. The renderer only ever sees the exact method set
declared by `AgentApi`. External URLs (`http`, `https`, `mailto`) are opened in the OS browser and
in-window navigation to them is prevented.

## 2.2 Layer responsibilities

| Layer | Directory | Owns | Must not |
|---|---|---|---|
| Main | `src/main` | Process spawning/killing, all disk I/O, all network to providers, all stores, IPC handlers, app lifecycle | — |
| Preload | `src/preload` | `contextBridge.exposeInMainWorld('api', …)`; one method per `AgentApi` entry; `subscribe` helper returning an unsubscribe fn | Import Node libs other than `electron`; expose `ipcRenderer` |
| Renderer | `src/renderer` | React UI, local UI state, mounted session panes (one per session, active one shown) | Import `electron` or `node:*`; touch the filesystem |
| Shared | `src/shared` | Pure JSON-serializable types, `Channels`, `AgentApi`, pure helpers | Import Node/Electron; pull in external dependencies (it is compiled into all three builds *and* the tests) |

The alias `@shared` → `src/shared` is configured in `electron.vite.config.ts`, `vitest.config.ts`
and the tsconfigs.

## 2.3 Main-process module map

### Coordination

| File | Role |
|---|---|
| `index.ts` | `MainApp` — the composition root. Constructs every store/service, wires PTY and chat events to the renderer, registers all IPC handlers, manages the window/tray/quit lifecycle. |
| `meow-agent-manager.ts` | `MeowAgentManager` — orchestrates the native agent: registration, sessions, turns, the message queue, permissions prompts, subagent wiring, MCP/user tools, settings, stats. **The only place that orchestrates the native agent.** |
| `cli-agents/` | Antigravity CLI (`agy`) as a headless delegation worker: binary check, policy + parser, run manager, and the `delegate_cli` target. No accounts or sessions. See its AGENTS.md. |
| `computer/` | Computer use on Windows: `ComputerService` (app approvals, tiers, window locks, order of checks) in front of `HelperDriver`, which runs the helper process `meow-desktop.exe`. Used by the `computer_*` tools; off by default (`computer.enabled` in `meow.json`). See its AGENTS.md. |


### Process & terminal

| File | Role |
|---|---|
| `pty-manager.ts` | node-pty wrapper. Emits `data` / `exit`. `buildSpawnCommand` wraps non-`.exe` commands through `cmd.exe` on Windows. `stop()` uses `tree-kill` with a 3s force-kill fallback. |
| `terminal-manager.ts` | `TerminalManager` — orchestrates session terminal tabs; owns its own dedicated `PtyManager` instance, `TerminalStore`, ring buffer (scrollback) per terminal, exit handling, process limit enforcement, and IPC forwarding. |
| `terminal-shell.ts` | Platform shell resolution: user `terminal.shell` from `meow.json`, or Git Bash / PowerShell on Windows, login shell on POSIX. |
| `terminal-buffer.ts` | Fixed-size ring buffer for per-terminal scrollback (512 KiB cap) and chunk batcher (16ms / 64KiB) for IPC data emission. |
| `log-manager.ts` | Appends PTY output to `userData/logs/<agentId>.log`. |
| `alert-service.ts` | Idle timer (default 5 min) → `idle` event; `onExit` → `exit` event. |
| `notification-service.ts` | Native `Notification`, only fired while the window is unfocused. |
| `i18n.ts` | Main-process `t()` + `setMainLanguage()` for chrome outside the renderer (the tray menu), fed from `meow.json`'s `language`; `[meow]` notices stay English. |
| `tray-manager.ts` | System tray icon, show/hide window, Exit (labels through `i18n.ts`, rebuilt when the language changes). |

### Stores

| File | Backing file | Notes |
|---|---|---|
| `json-store.ts` | — | `createJsonStore<T>()`: in-memory cache is authoritative, atomic temp+rename write with retry on Windows lock errors then in-place fallback, optional `debounceMs` batching with `flush()`, corrupt files parked as `*.corrupt`. |
| `db/app-database.ts` + `db/migrations.ts` | `meow.db` | `AppDatabase`: the SQLite database behind a single `node:sqlite` wrapper, with versioned migrations. See [06 — Data & Storage](06-data-and-storage.md#62a-the-database-meowdb). |
| `workspace-store.ts` | `workspaces.json` | Workspaces + their agents. |
| `agent/session.ts` + `agent/session-db-store.ts` | `meow.db` | `SessionStore` over `SessionDbStore`: one row per session and one per transcript item; loaded sessions are cached. |
| `agent/session-records.ts` + `agent/session-migrate.ts` + `db/import-sessions.ts` | `projects/`, `sessions-index.json`, `sessions.json` | Reading the two older session formats for the one-time import. |
| `agent/snapshot.ts` | `meow.db` | Per-turn before/after file contents for undo/redo, capped at 50 turns per agent. |
| `agent/saved-permissions.ts` | `permissions.json` | "Always allow" decisions per (project, tool). |
| `agent/learned-limits.ts` | `learned-limits.json` (debounce 500ms) | Provider-verified context/output caps keyed `baseUrl\|model`; only ever tighten. |
| `agent/truncation.ts` | `truncation/` | Full text of truncated tool outputs, so a preview can point at a file. Cleaned up after 7 days. |
| `agent/commands.ts` `CommandStore` | `commands.json` | User slash commands (built-ins are in code). |
| `connections/connection-store.ts` | `connections/index.json` | Metadata-only account index (never secrets). |
| `vault.ts` | `connections/vault.json` | `safeStorage`-encrypted secrets keyed by ref. |
| `models-catalog.ts` | `models.json` + bundled `models-snapshot.json` | models.dev catalog cache with offline fallback. |
| `artifact-store.ts` | in-memory only | Per-project artifact list, one entry per (path, agentId), newest first. |
| `terminal-store.ts` | `terminals/<agentId>/index.json` | Session terminal tab metadata (id, title, userTitle, cwd, status, exitCode, restored, createdAt) plus scrollback log files (`<termId>.log`). |

### Git and files

| File | Role |
|---|---|
| `git-status-service.ts` | `git status --porcelain=v2 -b --untracked-files=all` with a 5s timeout → `{ branch, dirtyCount, upstream, ahead, behind }`. Polled every 5s for the active project; `dirtyCount` counts files, so an untracked directory contributes one entry per file. |
| `git-service.ts` | The richer git surface: branches, create/checkout, stash/pop, discard, status detail (branch, upstream, ahead/behind, files — `--untracked-files=all`, so a new directory is listed file by file — plus per-side `--numstat` counts keyed `work:<path>` / `staged:<path>`), diff (an untracked file renders as an addition through `git diff --no-index -- /dev/null <file>`), commits (marked `unpushed` against `@{upstream}`), commit diff, compare, blame, file history. |
| `file-viewer.ts` | Text/binary detection, content read, classify a path for the Preview panel (`viewer`) or hand it to the system app. |
| `dir-lister.ts` | `listDir`, `shouldIgnore`, `isPathInside` (path-escape guard used by the `dir:list` handler). |
| `file-suggest.ts` | `@`-mention completion: deep basename search, or path drill-down when the prefix contains `/`. Max 20 results. |
| `file-watcher.ts` | Recursive `fs.watch` on the project, text extensions only, 500ms debounce, plus an `(mtime, size)` baseline so attribute-only touches are not reported as edits. |

### Windowing

| File | Role |
|---|---|
| `window-chrome.ts` | `getWindowChromeOptions(platform)` (frameless/hidden title bar on Windows & Linux) and `applyTitleBarTheme` to recolor the Windows overlay live. |
| `updater.ts` | electron-updater wrapper emitting `UpdaterStatusEvent`; background download + silent install on quit; a deferred install (`install()` while downloading restarts the moment the download finishes, `cancelInstall()` drops it); keeps the last status for `getUpdaterStatus`; refuses to run for portable/AppImage/unpackaged builds. |

## 2.4 The native agent package (`src/main/agent`)

| File | Responsibility |
|---|---|
| `loop.ts` | `SessionRunner` — the turn loop. See [03](03-agent-runtime.md). |
| `llm.ts` | `LlmClient` + `createLlm(provider, apiKey, baseUrl, retry)`; retry classification, `withRetry`, `abortableSleep`, `reduceBudgetForMaxTokensError`, Anthropic cache breakpoints, DeepSeek usage conversion. |
| `message.ts` | `toLlmMessages` — turns transcript items into AI-SDK `ModelMessage[]`, applying tool-output caps except on the recent tail; `toToolDefinition`; `normalizeToolInput`. |
| `config.ts` | `meow.json` load/normalize/write, `MeowConfig` ↔ `MeowSettings` conversion, `resolveAgentConfig`, `resolveApiKey`, `resolveOutputTokens`, and every default constant. |
| `limits.ts` | `LimitsService.resolveLimits` (override → learned → live `/models` → catalog → 128k), `classifyContextOverflowError`, `parseContextLimitFromError`. |
| `learned-limits.ts` | Persisted, monotonically tightening caps learned from provider rejections. |
| `compact.ts` | `usableContextTokens`, `resolveCompactionSettings`, `selectHeadTail`, `planCompaction`, `splitWithinTurn`, `buildCompactionPrompt`, `buildInlineCompactionPrompt`, `compactWithPrefix` (cached summary: repeats the last request with the instructions appended), `PROMPT_CACHE_TTL_MS`, `SUMMARY_MIN_OUTPUT_TOKENS`, `compactTranscript`, `fitHeadToBudget`, `hardTruncate`. |
| `token.ts` | `estimateTokens`, `estimateUsage`, `charsForTokens` (inline image data URLs charged a flat cost). |
| `usage.ts` | `calcCost`, `EMPTY_USAGE`, `ModelPrice`. |
| `permission.ts` | `decide` / `decidePermission`, `PLAN_RULES`, `isWriteBashCommand`, `matchPattern`, `deriveSubagentContext`. |
| `subagent-roles.ts` | `BUILTIN_ROLES` (one general-purpose `subagent` with `allTools`) + discovery of custom agents in `.meow/agents/*.md` and `userData/agents/*.md`. |
| `commands.ts` | Built-in commands, `CommandStore`, `projectCommands`, `resolveCommandTemplate`, `resolveShell` (backtick interpolation, 10s timeout). |
| `references.ts` | `referenceHints` — resolves `@path` mentions against cwd walking up to the git root. |
| `instructions.ts` | `loadInstructions`, `globalInstructionFiles`, `instructionFilesForFile`, `instructionsText`. |
| `skill.ts` | `parseFrontmatter`, `loadSkills`, `collectSkills`, `skillListText`. |
| `plugin.ts` | `loadUserTools` — dynamic `import()` of `*.js`/`*.cjs` from `userData/tools`, each default-exporting `{ name, description, schema, run }`. |
| `apply-patch.ts` | Unified-diff parser and applier. |
| `session.ts` / `snapshot.ts` / `truncation.ts` / `saved-permissions.ts` | Stores listed above. |
| `tools/` | Tool implementations + `registry.ts`. See [04](04-tool-catalog.md). |
| `mcp/manager.ts` | MCP client manager. See [08](08-integrations.md). |
| `lsp/` | `manager.ts`, `client.ts`, `servers.ts`. See [08](08-integrations.md). |

## 2.5 Data flow: a PTY agent

The PTY runtime is **parked**: `pty-manager.ts`, the `Pty*` channels and `@lydell/node-pty` still
ship, but the UI no longer creates `pty` agents (removing it is a separate, deferred plan), so the
flow below is reachable only from the legacy IPC surface.

```
renderer: injectPrompt(agentId, text)
   → window.api.injectPrompt(agentId, text)        [Channels.PtyInject]
   → PtyManager.write()  (CRLF normalized on Windows)
   → child process stdin

child process stdout
   → PtyManager 'data'
   → MainApp: LogManager.append + AlertService.onOutput + setState({status:'running'})
```

Exit path: `PtyManager 'exit'` → if exit code ≠ 0 and no log exists, an English `[meow]` hint is
appended to the agent log → `AlertService.onExit` → `setState` to `exited` or `error`.

## 2.6 Data flow: a native agent chat turn

```
renderer: ChatPanel send
   → window.api.sendChat(agentId, text, images)     [Channels.ChatSend]
   → MeowAgentManager.send()
        │ turn already running? → enqueueMessage() (max 5) and return
        └ else runTurn()
             ├ await the previous turn's promise (a killed tool may still be settling)
             ├ append the user message to the active session
             ├ emit 'user-message'
             ├ ensure a SessionRunner is registered for the agent
             ├ new AbortController; emit 'turn-started'; snapshots.beginTurn()
             ├ SessionRunner.run(signal)  ── streams ChatEvents ──▶
             └ finally: snapshots.commitTurn(), clear running/controller, resolve pending prompts
   → MeowAgentManager.emit → MainApp.setOnEvent callback
        ├ maps 'turn-started'/'done'/'error' onto AgentState
        └ win.webContents.send(Channels.EventChat, event)
   → renderer: ChatPanel.onChatEvent → rAF-batched feed update
```

Every user-visible agent behavior is expressed as a `ChatEvent` (see
[05 — IPC contract](05-ipc-contract.md#54-chatevent)). The renderer never computes agent state; it
renders events.

## 2.7b Data flow: session terminals

```
renderer: pane terminal tab (TerminalTabBody) / TerminalView
   → window.api.terminalCreate(agentId, opts)       [Channels.TerminalCreate]
   → TerminalManager.create()
        ├ checks 8 terminals/session cap
        ├ resolves shell (meow.json terminal.shell or platform default)
        ├ PtyManager.startTerminal()  ── spawns shell without cmd.exe shim wrapping ──▶
        └ creates ring buffer + output batcher (16ms / 64KiB)
   → PtyManager 'data'
        ├ buffer.append(data) (512 KiB cap)
        └ if attached: batcher.push(data) → emitData → win.webContents.send(Channels.EventTerminalData)
   → renderer: TerminalView receives 'terminal:data' → xterm.write()
   → keystrokes: xterm.onData → window.api.terminalWrite(id, data) [Channels.TerminalWrite]
        → PtyManager.writeRaw(id, data) (raw stdin, no CRLF normalization)
```

## 2.8 Data flow: settings

```
renderer SettingsDialog
   → window.api.getSettings()                 [Channels.SettingsGet]
   → MeowAgentManager.getSettings() = configToSettings(loadMeowConfig(userData/meow.json))
   … user edits a draft via patch() …
   → window.api.saveSettings(draft)           [Channels.SettingsSave]
   → writeSettings(): settingsToConfig(draft, current) → writeMeowConfig()
   → reload(): stop all runners, syncTools() (MCP reconnect + user tools), refreshModelLimits(),
               re-register every agent
   → returns the normalized settings back to the UI
```

Provider connect/disconnect uses `writeSettingsAndReload`, which writes synchronously but does
**not** await `reload()` — MCP reconnection can take up to 60s per server and would otherwise block
the modal from closing.

## 2.9 Startup sequence (`app.whenReady`)

1. Bail out if this is a secondary instance (single-instance lock).
2. Storage comes before everything else in the ready chain, because starting the delegation service already
   reads sessions. First the one-time **destructive** v0.37 model switch (`fresh-start.ts`): every project is
   reset to exactly one fresh native session in `workspaces.json`, `userData/sessions.json` is deleted, and the
   flag file `userData/.sessions-model-reset` is written (`try/catch`; the flag is written only on success, so a
   failure is retried on the next launch). Then `openStorage()`: open `meow.db`, run its migrations and the
   one-time legacy imports. If that fails the app shows a dialog and exits — see
   [6.2a](06-data-and-storage.md#62a-the-database-meowdb).
3. `truncationCleanup()` — drop truncation files older than 7 days. Start the `BrowserBridge` on `127.0.0.1:3927` and subscribe status → renderer; harden the built-in
   browser partition (`hardenBrowserPartition`: permissions, navigation, downloads).
4. `ConnectionsManager.init()` — if Codex accounts exist, start the cliproxy sidecar and refresh tokens.
5. `ensureExtensionInstalled()` — copy the built Chrome extension into `userData/browser-extension`.
6. One-time unlimited-steps switch (`migrateUnlimitedSteps`):
   `maxSteps: 100` / `subagentMaxSteps: 30` in `meow.json` (the old defaults, written on every settings
   save) become `0`, then `userData/.max-steps-unlimited` is written. Same flag-after-success `try/catch`.
7. `registerIpcHandlers()`, `createWindow()`, `TrayManager.create()`.
8. `startUpdatePolling()`: an automatic update check 1.5s after launch, then every 4 hours and 5s after a
   `powerMonitor` resume (packaged builds only). A failed background check retries once after 5 minutes
   (capped at 2 per session) instead of waiting for the next poll.

## 2.10 Shutdown sequence (`before-quit`)

The first `before-quit` is **preventDefault**ed and a cleanup chain runs, then `app.exit(0)`:

```
TerminalManager.flush()
 → stopGitPoll()
 → SessionDelegationService.suspend() + flush()
 → MeowAgentManager.dispose()   (stop idle-compact timer, abort all turns + background subagents,
                                 close MCP, dispose LSP)
 → ComputerService.dispose()   (end the desktop helper; apps it started keep running)
 → ConnectionsManager.dispose() (stop the cliproxy sidecar, remove its runtime dir)
 → BrowserBridge.close()
 → EmbeddedBrowser.closeAll()   (detach the debugger, drop the view, close every tab's webContents)
 → TrayManager.dispose()
 → Promise.allSettled([TerminalManager.stopAll(), PtyManager.stopAll()]) (tree-kill every process tree)
 → AppDatabase.close()
 → app.exit(0)
```

Closing the window does **not** quit while a tray exists — it hides to tray so agents keep running.

## 2.11 Invariants

1. **Only main spawns or kills processes.** The renderer has no path to `child_process`.
2. **Channel strings are never hardcoded** outside `src/shared/ipc.ts`; use `Channels`.
3. **`src/shared` stays dependency-free and Node-free.**
4. **Agent state changes only via `MainApp.setState`,** and the renderer is notified only when a
   *visible* field changed (`status`, `exitCode`, `alert`) to avoid event storms.
5. **No orphan processes.** Every stop path goes through `tree-kill`; the PTY stop has a 3s
   force-kill fallback that synthesizes an exit event so callers never hang.
6. **Transcript items are the single source of truth** for what the LLM sees; prompts are rebuilt
   from them on every step (`message.ts`), never accumulated separately.
7. **Secrets live only in the vault.** Settings, indexes and IPC payloads carry `keyRef`s or masked
   values.
