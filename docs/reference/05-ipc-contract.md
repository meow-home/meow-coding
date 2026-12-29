# 05 — IPC Contract

The single contract between main, preload and renderer lives in `src/shared/ipc.ts`
(`Channels` + `AgentApi` + event payload interfaces) and `src/shared/types.ts` (data models).

## 5.1 Rules

1. **Never hardcode a channel string.** Import `Channels` from `@shared/ipc`.
2. Changing the contract requires updating **four** places in sync:
   - `src/shared/ipc.ts` — the channel and the `AgentApi` signature
   - `src/main/index.ts` — the `ipcMain.handle(...)` in `registerIpcHandlers()`
   - `src/preload/index.ts` — the `ipcRenderer.invoke(...)` implementation
   - `tests/unit/ipc-contract.test.ts` — the guard test that asserts every method exists and every
     channel string matches
3. The renderer's `window.api` type comes from the same `AgentApi` (declared in
   `src/renderer/src/env.d.ts`), so it stays in sync automatically.
4. Push events use the `subscribe` helper in preload, which returns an **unsubscribe function** the
   renderer must call on teardown:

```ts
function subscribe<T>(channel: string, cb: (e: T) => void): () => void {
  const listener = (_event: unknown, payload: T) => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}
```

5. Payloads must be JSON-serializable — no classes, no functions, no Node/Electron objects.

## 5.2 Request/response channels

`Channels.<Key>` → `'<channel string>'` → `AgentApi` method.

### Workspaces & projects

| Key | Channel | Method |
|---|---|---|
| `WorkspaceList` | `workspace:list` | `listWorkspaces(): WorkspaceSummary[]` — lists project sessions newest-first |
| `WorkspaceAdd` | `workspace:add` | `addWorkspace(projectPath, name): WorkspaceRuntime \| null` — registers the project only; no session is created (the UI shows a draft session, materialized by `AgentAdd` on the first prompt) |
| `WorkspaceRemove` | `workspace:remove` | `removeWorkspace(projectPath)` — removes agents, kills PTYs, clears state/alerts/logs |
| `WorkspaceOpen` | `workspace:open` | `openWorkspace(projectPath): WorkspaceRuntime` |
| `ProjectOpenInEditor` | `project:open-in-editor` | `openInEditor(projectPath)` — launches `code <path>` |
| `ProjectOpenFolder` | `project:open-folder` | `openFolder(projectPath)` — `shell.openPath` |
| `PickFolder` | `dialog:pick-folder` | `pickFolder(): string \| null` |
| `ScratchFolder` | `workspace:scratch-folder` | `getScratchFolder(): string` — creates `userData/scratch` if missing and returns it (the "Start from scratch" no-folder chat directory) |

### Files & directories

| Key | Channel | Method |
|---|---|---|
| `FileOpen` | `file:open` | `openFile(payload: FileViewerPayload): FileOpenResult` — resolves the path and answers `{ kind: 'viewer', path, root }` (the renderer docks its Preview panel), `{ kind: 'system' }` (binary/unknown-binary opened with the OS app) or `{ kind: 'missing' }` (notification shown) |
| `FileViewerGetContent` | `file-viewer:get-content` | `getFileContent(path): FileContentResult` |
| `FileViewerOpenInEditor` | `file-viewer:open-in-editor` | `openFileInEditor(path)` |
| `FileViewerShowInFolder` | `file-viewer:show-in-folder` | `showFileInFolder(path)` |
| `DirList` | `dir:list` | `listDir(absPath): DirEntry[]` — **rejects paths outside the active project** |
| `FilesListDir` | `files:list-dir` | `filesListDir(projectPath, absPath): DirEntry[]` — directory listing for the Files overlay; lists dotfiles and `node_modules`, rejected unless `absPath` is inside `projectPath` |
| `FilesSearch` | `files:search` | `filesSearch(projectPath, query): ProjectSearchHit[]` — content search for the Files overlay; returns `[]` for an empty query, an unknown project or an invalid pattern |
| `FilesImage` | `files:image` | `getFileImage(path): ImageContentResult` — reads raster image files (max 10MB) as base64 data URLs for image preview |
| `FilesOpenSystem` | `files:open-system` | `openFileWithSystem(path)` — opens a file with the OS default application; rejected unless `path` is inside a registered project |
| `FilesSuggest` | `files:suggest` | `suggestFiles(agentId, prefix): FileSuggestion[]` — cwd comes from the session's agent; for a draft session (`DRAFT_SESSION_ID`, no backend agent yet) it falls back to the active project path |
| `TasksHistory` | `procs:history` | `tasksHistory(agentId)` — the session's stored background shells and watches (`TaskHistoryRow[]`, oldest first), so the Tasks pane lists what ran before a restart |
| `BackgroundProcsList` | `procs:list` | `backgroundProcsList(agentId): BackgroundProcInfo[]` — running + exited background shells for the agent, for the Tasks panel. Each carries `id`, `command`, `cwd`, `startedAt` (drives the row's elapsed time), `endedAt` (set once it exits, so the clock stops), `status` and `exitCode` |
| `ComputerStatus` | `computer:status` | `getComputerStatus(agentId): ComputerState` — names of the desktop apps whose windows the session holds and whether it has full control, for the control bar of a remounted chat |
| `ComputerAppsList` | `computer:apps` | `listComputerApps(): ComputerAppList` — installed apps the user can deny, read through the helper; `error` says why the helper does not work |
| `ComputerStop` | `computer:stop` | `stopComputer(agentId)` — stops the turn like `ChatStop` and gives the session's windows and the screen back |
| `MonitorsList` | `procs:monitors` | `monitorsList(agentId): MonitorInfo[]` — the task-card snapshot: watching monitors first (oldest first), then the last 20 resolved ones (newest first). Each carries `kind` (`shell`/`poll`/`delegation`), `label`, `targetId`, `until` (a human summary, e.g. `/READY/ or exit or 30s`), `status`, `reason`/`detail` once resolved, `startedAt`/`resolvedAt` and `sessionId`; a delegation watch run by a CLI agent also carries `cliAgentId` (`antigravity`), which is what the Tasks panel badges with the Antigravity logo |
| `MonitorsCancel` | `procs:monitors-cancel` | `monitorsCancel(id)` — stops a watching monitor (the target keeps running) or dismisses a resolved one from the task-card history |
| `SubagentCancel` | `agent:subagent-cancel` | `subagentCancel(agentId, taskId): boolean` — stops one **background** sub-agent from the Tasks list. A foreground sub-agent belongs to the parent's turn and returns `false` (only Stop ends it) |
| `SubagentMessage` | `agent:subagent-message` | `subagentMessage(agentId, taskId, text)` — a message from the sub-agent pane: queued as a steer while the sub-agent runs (injected at its next step boundary; events `queue` → `user`) or resumes a finished session through `task_id`. Progress comes back as `subagent-event`s |
| `SubagentQueueRemove` | `agent:subagent-queue-remove` | `subagentQueueRemove(agentId, taskId, id)` — drops a message still waiting in a running sub-agent's steer queue (emits `queue`) |
| `SubagentList` | `agent:subagent-list` | `listSubagents(agentId)` — the session's stored sub-agent rows (`SubagentMeta`: title, type, model, state, times, tools), history included. The chat hydrates its registry with them on mount, so a card, tab and task row still read as themselves after a restart |
| `SubagentTranscript` | `agent:subagent-transcript` | `getSubagentTranscript(agentId, taskId)` — one stored sub-agent feed (`SubagentOverlayItem` with `parts`), read once by a pane opened on a history row |
| `BackgroundProcKill` | `procs:kill` | `backgroundProcKill(id)` — kills a background shell |
| `BackgroundProcSubscribe` | `procs:subscribe` | `backgroundProcSubscribe(id): { backlog, status, exitCode } \| null` — returns the shell's current buffer and starts forwarding its `data`/`exit` events to the renderer |
| `BackgroundProcUnsubscribe` | `procs:unsubscribe` | `backgroundProcUnsubscribe(id)` — stops forwarding events for the shell |
| `ArtifactsList` | `artifacts:list` | `listArtifacts(projectPath): ArtifactEntry[]` |
| `ArtifactsClear` | `artifacts:clear` | `clearArtifacts(projectPath)` |

### Git

| Key | Channel | Method |
|---|---|---|
| `GitGetBranches` | `git:get-branches` | `gitGetBranches(projectPath): GitBranch[]` |
| `GitCreateBranch` | `git:create-branch` | `gitCreateBranch(projectPath, name, base): GitActionResult` |
| `GitCheckout` | `git:checkout` | `gitCheckout(projectPath, branch): GitActionResult` |
| `GitStash` / `GitStashPop` | `git:stash` / `git:stash-pop` | `gitStash` / `gitStashPop` |
| `GitDiscard` | `git:discard` | `gitDiscard(projectPath): GitActionResult` |
| `GitStatusDetail` | `git:status-detail` | `gitGetStatusDetail(projectPath): GitStatusDetail \| null` |
| `GitGetDiff` | `git:get-diff` | `gitGetDiff(projectPath, file?, staged?): string` |
| `GitGetCommits` | `git:get-commits` | `gitGetCommits(projectPath, file?, count?): GitCommit[]` |
| `GitGetCommitDiff` | `git:get-commit-diff` | `gitGetCommitDiff(projectPath, sha): GitDiffResult` |
| `GitCompareCommits` | `git:compare-commits` | `gitCompareCommits(projectPath, a, b): GitDiffResult` |
| `GitGetBlame` | `git:get-blame` | `gitGetBlame(projectPath, file): GitBlameLine[]` |
| `GitGetFileHistory` | `git:get-file-history` | `gitGetFileHistory(projectPath, file): GitCommit[]` |

### Agents & PTY

| Key | Channel | Method |
|---|---|---|
| `AgentAdd` | `agent:add` | `addAgent(projectPath, input: NewAgentInput): WorkspaceRuntime` |
| `AgentRemove` | `agent:remove` | `removeAgent(projectPath, agentId)` |
| `AgentRename` | `agent:rename` | `renameAgent(projectPath, agentId, name)` — renames the session (the UI term for the agent) |
| `AgentFork` | `agent:fork` | `forkSession(agentId, throughMessageId?): ForkSessionResult` — copies the session into a new one (`{ runtime, agentId }`), whole or up to and including that message; rejects when the message is gone |
| `AgentSetMode` | `agent:set-mode` | `setAgentMode(agentId, 'build' \| 'plan')` |
| `AgentSetVariant` | `agent:set-variant` | `setAgentVariant(agentId, variant \| null)` |
| `AgentGetVariants` | `agent:get-variants` | `getAgentVariants(agentId): string[]` |
| `AgentSetModel` | `agent:set-model` | `setAgentModel(agentId, model: ModelRef)` |
| `AgentGetModel` | `agent:get-model` | `getAgentModel(agentId): ModelRef \| null` |
| `AgentGetContext` | `agent:get-context` | `getContextInfo(agentId): ContextInfo` |
| `AgentSetBackground` | `agent:set-background` | `setAgentBackground(agentId, background)` |
| `PtyStart` / `PtyStop` / `PtyRestart` | `pty:start` / `pty:stop` / `pty:restart` | `startAgent` / `stopAgent` / `restartAgent` |

### Session terminals

| Key | Channel | Method |
|---|---|---|
| `TerminalList` | `terminal:list` | `terminalList(agentId): TerminalInfo[]` |
| `TerminalCreate` | `terminal:create` | `terminalCreate(agentId, opts?): TerminalInfo` |
| `TerminalAttach` | `terminal:attach` | `terminalAttach(id): { scrollback: string }` |
| `TerminalDetach` | `terminal:detach` | `terminalDetach(id)` |
| `TerminalWrite` | `terminal:write` | `terminalWrite(id, data)` |
| `TerminalResize` | `terminal:resize` | `terminalResize(id, cols, rows)` |
| `TerminalRename` | `terminal:rename` | `terminalRename(id, userTitle: string \| null)` |
| `TerminalRestart` | `terminal:restart` | `terminalRestart(id): TerminalInfo` |
| `TerminalKill` | `terminal:kill` | `terminalKill(id)` |
| `PtyInject` | `pty:inject` | `injectPrompt(agentId, text)` — writes `text + '\n'` |
| `LogPath` / `LogOpen` | `log:path` / `log:open` | `getLogPath` / `openLog` |
| `SystemLog` | `system-log:write` | `writeSystemLog(level: LogLevel, message)` — the renderer sends the log to main, which writes it to the per-day file |
| `SystemTerminalOpen` | `system-terminal:open` | `openSystemTerminal(cwd)` — opens a real OS terminal window (cmd on Windows) rooted at `cwd`, not a tab inside Meow Coding |

### Chat & sessions

| Key | Channel | Method |
|---|---|---|
| `ChatSend` | `chat:send` | `sendChat(agentId, text, images?)` |
| `ChatSaveAttachment` | `chat:save-attachment` | `saveAttachment(name, data: Uint8Array): string` — writes a pathless (pasted) attachment to `userData/attachments/<uuid>/<name>` and returns the path. `getPathForFile(file)` (preload only, `webUtils.getPathForFile`) resolves a picked/dropped file's path |
| `ChatStop` | `chat:stop` | `stopChat(agentId)` → `stopAndDrain` (aborts the turn, keeps the queue, starts the next queued message) |
| `ChatRunCommand` | `chat:run-command` | `runCommand(agentId, name, args)` |
| `ChatUndo` / `ChatRedo` | `chat:undo` / `chat:redo` | `undoChat` / `redoChat` → `boolean` |
| `ChatRetry` | `chat:retry` | `retryChat(agentId, errorId)` — drops the persisted error item and resumes the turn with a continuation instruction |
| `ChatListMessages` | `chat:list-messages` | `listChatMessages(agentId): ChatMessage[]` |
| `ChatListTranscript` | `chat:list-transcript` | `listChatTranscript(agentId): ChatTranscriptItem[]` |
| `ChatGetTodos` | `chat:get-todos` | `getChatTodos(agentId): TodoItem[]` |
| `ChatIsRunning` | `chat:is-running` | `isChatRunning(agentId): boolean` |
| `ChatGetPendingPrompt` | `chat:get-pending-prompt` | `getPendingPrompt(agentId): PendingPromptInfo \| null` — returns the in-flight permission/question/app access prompt so a remounted chat panel can restore it |
| `ChatRespondPrompt` | `chat:respond-prompt` | `respondPrompt(agentId, promptId, resp: PromptResponse)` |
| `PromptStatesList` | `prompt:states-list` | `listPromptStates(): PromptStateSummary[]` — `{ projectPath, agentIds }` per project with agents currently waiting on a permission/question prompt (seeds the sidebar badges on startup) |
| `ChatQueueRemove` / `ChatQueueEdit` | `chat:queue-remove` / `chat:queue-edit` | `removeQueued` / `editQueued` |
| `ChatQueueSendNow` | `chat:queue-send-now` | `sendQueuedNow(agentId, id)` — promotes the message to the head of the queue and runs `stopAndDrain`, so it starts now instead of steering into the current turn |

### Providers, connections, settings

| Key | Channel | Method |
|---|---|---|
| `ProviderModels` | `provider:models` | `getProviderModels(): ModelRef[]` |
| `ProviderFetchModels` | `provider:fetch-models` | `fetchProviderModels(providerId): string[]` |
| `ProviderTest` | `provider:test` | `testProvider(providerId, apiKey, baseUrl): ProviderTestResult` (blank key tests the stored one, blank URL the provider's default address) |
| `ProviderUsage` | `provider:usage` | `getProviderUsage(providerId, force?): ProviderUsageResult` (plan limits and balance; `unsupported` for every provider except OpenCode Go and Zen, cached for 60s unless `force`) |
| `ProviderCatalog` | `provider:catalog` | `listProviderCatalog(): CatalogProviderSummary[]` |
| `ProviderConnect` | `provider:connect` | `connectProvider(providerId, apiKey, baseUrl?, models?, providerType?): MeowSettings` |
| `ProviderDisconnect` | `provider:disconnect` | `disconnectProvider(providerId): MeowSettings` |
| `ConnectionList` | `connections:list` | `listConnections(): ConnectionAccount[]` |
| `ConnectionConnectCodex` | `connections:connect-codex` | `connectCodex(): ConnectionAccount` |
| `ConnectionDisconnect` | `connections:disconnect` | `disconnectConnection(accountId): ConnectionAccount[]` |
| `ConnectionSetActive` | `connections:set-active` | `setActiveConnection(accountId): ConnectionAccount[]` |
| `ConnectionGetModels` | `connections:get-models` | `getConnectionModels(): ModelRef[]` |
| `SettingsGet` / `SettingsSave` | `settings:get` / `settings:save` | `getSettings()` / `saveSettings(settings)` |
| `CommandList` / `CommandSave` / `CommandRemove` | `commands:*` | `listCommands(projectPath)` / `saveCommand(command)` / `removeCommand(name)` |
| `StatsGet` | `stats:get` | `getStats(): StatsSummary` |
| `McpStatus` / `McpReconnect` | `mcp:status` / `mcp:reconnect` | `getMcpStatus()` / `reconnectMcp()` |

> The connection channels are served by `connectionBackend`, which is
> `E2EConnectionFixtures` when `MEOW_E2E_MOCK_CONNECTIONS=1`, otherwise the real
> `ConnectionsManager`. `disconnect` and `setActive` validate that `accountId` is a non-empty string.

### Browser bridge

| Key | Channel | Method |
|---|---|---|
| `BrowserGetStatus` | `browser:get-status` | `getBrowserStatus(): BrowserStatusInfo` |
| `BrowserApproveExtension` | `browser:approve-extension` | `approveBrowserExtension(extensionId): BrowserStatusInfo` |
| `BrowserDenyExtension` | `browser:deny-extension` | `denyBrowserExtension(extensionId): BrowserStatusInfo` |
| `BrowserRevokeExtension` | `browser:revoke-extension` | `revokeBrowserExtension(extensionId): BrowserStatusInfo` |
| `BrowserGetTrustedExtensions` | `browser:get-trusted-extensions` | `getBrowserTrustedExtensions(): TrustedExtension[]` |
| `BrowserOpenInstallGuide` | `browser:open-install-guide` | `openBrowserInstallGuide()` |
| `BrowserOpenExtensionFolder` | `browser:open-extension-folder` | `openBrowserExtensionFolder()` |
| `BrowserOpenChromeExtensions` | `browser:open-chrome-extensions` | `openBrowserChromeExtensions()` |
| `BrowserGetConsoleLogs` / `BrowserGetNetworkLogs` | `browser:get-*-logs` | `getBrowserConsoleLogs(limit?)` / `getBrowserNetworkLogs(limit?)` |
| `ExternalApiGetStatus` | `external-api:get-status` | `getExternalApiStatus(): ExternalApiStatus` |
| `ExternalApiSetEnabled` | `external-api:set-enabled` | `setExternalApiEnabled(enabled): ExternalApiStatus` |
| `ExternalApiRegenerateToken` | `external-api:regenerate-token` | `regenerateExternalApiToken(): ExternalApiStatus` |
| `ExternalApiInstallClaudeSkill` | `external-api:install-claude-skill` | `installClaudeSkill(): string` — writes `~/.claude/skills/meow-delegate/SKILL.md`, returns the written path |
| `ExternalApiCopyToken` | `external-api:copy-token` | `copyExternalApiToken(): void` — main writes the token to the system clipboard; the token never crosses IPC |
| `RemoteGetStatus` | `remote:get-status` | `getRemoteStatus(): RemoteStatus` — the device token never crosses IPC |
| `RemoteLinkStart` | `remote:link-start` | `startRemoteLink(server): RemoteStatus` — opens the browser; failures are in `error` |
| `RemoteLinkConfirm` | `remote:link-confirm` | `confirmRemoteLink(accept): RemoteStatus` — the account that approved is (not) the user's |
| `RemoteLinkCancel` | `remote:link-cancel` | `cancelRemoteLink(): RemoteStatus` |
| `RemoteUnlink` | `remote:unlink` | `unlinkRemote(): RemoteStatus` — also switches every session off |
| `RemoteReconnect` | `remote:reconnect` | `reconnectRemote(): RemoteStatus` |
| `RemoteSetSession` | `remote:set-session` | `setRemoteSession(agentId, on): RemoteStatus` — also fires `agent:config-changed` |
| `RemoteStopAll` | `remote:stop-all` | `stopAllRemote(): RemoteStatus` |
| `RemoteSessionInfo` | `remote:session-info` | `getRemoteSessionInfo(agentId): { link, bashAllowed }` |

### Browser tabs & panel (built-in)

| Key | Channel | Method |
|---|---|---|
| `BrowserTabsList` | `browser-tab:list` | `browserTabsList(agentId): BrowserTabInfo[]` |
| `BrowserTabCreate` | `browser-tab:create` | `browserTabCreate(agentId, url?): BrowserTabInfo` — a user tab (`agentCreated: false`), same 8/8 caps |
| `BrowserTabClose` | `browser-tab:close` | `browserTabClose(tabId)` — always works; in-flight commands settle as `tab closed` |
| `BrowserTabActivate` | `browser-tab:activate` | `browserTabActivate(agentId, tabId)` — shows the tab in the panel, never changes the agent's working tab |
| `BrowserTabNavigate` | `browser-tab:navigate` | `browserTabNavigate(tabId, url)` — http(s) only; rejects with `Meow is using this tab: take over first` in `agent`/`approval` |
| `BrowserTabHistory` | `browser-tab:history` | `browserTabHistory(tabId, 'back'\|'forward'\|'reload'\|'stop')` — same guard |
| `BrowserTabLogs` | `browser-tab:logs` | `browserTabLogs(tabId, 'console'\|'network', limit?)` — the drawer path (includes entries captured during a hold); unknown tab → `[]` |
| `BrowserTakeOver` / `BrowserHandBack` | `browser-tab:take-over` / `browser-tab:hand-back` | `browserTakeOver(tabId)` / `browserHandBack(tabId)` — no-ops for an unknown or just-closed id |
| `BrowserPanelAttach` / `BrowserPanelDetach` | `browser-panel:attach` / `browser-panel:detach` | `browserPanelAttach(agentId, bounds)` / `browserPanelDetach()` — one on-screen tab per app; the newest placement wins over one still in flight |
| `BrowserPanelSetBounds` | `browser-panel:set-bounds` | `browserPanelSetBounds(bounds)` — CSS px plus an optional corner `radius`, scaled by the window zoom factor |
| `BrowserPanelFreeze` / `BrowserPanelHideFrozen` / `BrowserPanelUnfreeze` | `browser-panel:freeze` / `browser-panel:hide-frozen` / `browser-panel:unfreeze` | `browserPanelFreeze(): { generation, image: string \| null } \| null`, `browserPanelHideFrozen(generation)`, `browserPanelUnfreeze()` — the generation guard makes a stale hide a no-op |
| `BrowserClearData` | `browser-panel:clear-data` | `browserClearData()` — clears the `persist:meow-browser` storage and cache |

### App & window

| Key | Channel | Method |
|---|---|---|
| `AppQuit` / `AppVersion` | `app:quit` / `app:version` | `quit()` / `getAppVersion()` |
| `UpdaterCheck` / `UpdaterInstall` / `UpdaterCancelInstall` | `updater:check` / `updater:install` / `updater:cancel-install` | `checkForUpdates()` / `installUpdate()` / `cancelUpdateInstall()` |
| `UpdaterGetStatus` | `updater:get-status` | `getUpdaterStatus(): Promise<UpdaterStatusEvent \| null>` — replays the last status so a renderer that mounts or reloads after the check ran still shows it |
| `WindowMinimize` / `WindowToggleMaximize` / `WindowClose` / `WindowIsMaximized` | `window:*` | `minimizeWindow` / `toggleMaximizeWindow` / `closeWindow` / `isWindowMaximized` |
| `WindowSetTheme` | `window:set-theme` | `setTitleBarTheme(AppTheme)` |
| `WindowSetTitleBarHeight` | `window:set-title-bar-height` | `setTitleBarHeight(height)` — Windows: sizes the OS caption-button strip to the title bar's rendered height (CSS px, clamped 24–96; kept across theme changes). The renderer passes `floor(barHeight - hairline) - 1` so the strip never paints over the hairline under the buttons |

### Antigravity CLI

| Key | Channel | Method |
|---|---|---|
| `CliCheck` | `cli:check` | `checkCli(): CliCheckResult` — is `agy` installed and new enough (no model run) |
| `CliTest` | `cli:test` | `testCli(): CliTestResult` — runs one short read-only prompt end to end |

Window handlers resolve their target via `BrowserWindow.fromWebContents(e.sender)`, so they act on
the window that sent the call.

`AgentApi` also carries one non-function property: **`platform: string`** (`process.platform`,
captured in preload).

## 5.3 Push events (main → renderer)

| Key | Channel | Payload | Subscribe method |
|---|---|---|---|
| `EventAgentState` | `agent:state` | `AgentStateEvent { agentId, state }` | `onAgentState` |
| `EventAgentConfig` | `agent:config-changed` | `AgentConfigEvent { agentId, config }` | `onAgentConfig` |
| `EventAgentBackground` | `agent:background` | `{ agentId, background }` | `onAgentBackground` |
| `EventBackgroundProcData` | `procs:data` | `{ id, chunk }` — forwarded only for subscribed shells | `onBackgroundProcData` |
| `EventBackgroundProcExit` | `procs:exit` | `{ id, exitCode }` — forwarded only for subscribed shells | `onBackgroundProcExit` |
| `EventComputerState` | `computer:state` | `{ agentId, apps, fullControl }` — what a session uses has changed; empty and `false` when it is done | `onComputerState` |
| `EventMonitorsChanged` | `procs:monitors-changed` | `{ agentId }` — a watch started, resolved or was cancelled; the background tasks card refetches on it | `onMonitorsChanged` |
| `EventGitStatus` | `git:status` | `GitStatusEvent { projectPath, git }` | `onGitStatus` |
| `EventContextChanged` | `context:changed` | `ContextChangedEvent { projectPath, files }` | `onContextChanged` |
| `EventChat` | `chat:event` | `ChatEvent` | `onChatEvent` |
| `EventArtifactsChanged` | `artifacts:changed` | `ArtifactsChangedEvent { projectPath, artifacts }` | `onArtifactsChanged` |
| `EventTerminalData` | `terminal:data` | `TerminalDataEvent { id, data }` | `onTerminalData` |
| `EventTerminalsChanged` | `terminal:changed` | `TerminalsChangedEvent { agentId, terminals }` | `onTerminalsChanged` |
| `EventBrowserStatus` | `browser:status` | `BrowserStatusInfo` | `onBrowserStatus` |
| `EventBrowserOpenInstallGuide` | `browser:install-guide` | `BrowserInstallGuideEvent { extensionDir, byAgent? }` | `onBrowserOpenInstallGuide` |
| `EventBrowserTabsChanged` | `browser-tab:changed` | `BrowserTabsChangedEvent { agentId, tabs, activeTabId }`; the pane follows `activeTabId` only when it changed since the last event | `onBrowserTabsChanged` |
| `EventBrowserPanelRequest` | `browser-panel:request` | `BrowserPanelRequestEvent { agentId }` | `onBrowserPanelRequest` |
| `EventBrowserShortcut` | `browser-panel:shortcut` | `BrowserShortcutEvent { action }` | `onBrowserShortcut` |
| `EventPromptState` | `prompt:state-changed` | `PromptStateEvent { projectPath, agentId, pending }` — fires when an agent starts (`pending: true`) or stops (`pending: false`) waiting on user input | `onPromptState` |
| `EventActivateAgent` | `agent:activate` | `ActivateAgentEvent { projectPath, agentId }` — sent when the user clicks an OS notification; the renderer opens that workspace and activates the agent's session | `onActivateAgent` |
| `EventUpdaterStatus` | `updater:status` | `UpdaterStatusEvent` | `onUpdaterStatus` |
| `EventWindowMaximizedChange` | `window:maximized-change` | `{ maximized }` | `onWindowMaximizedChange` |
| `EventExternalApiStatus` | `external-api:status` | `ExternalApiStatus { enabled, listening, port, error?, cliPath, configPath }` | `onExternalApiStatus` |
| `EventRemoteStatus` | `remote:status` | `RemoteStatus { state, host?, account?, error?, sessions, watching, pairing? }` | `onRemoteStatus` |
| `EventWorkspaceChanged` | `workspace:changed` | `WorkspaceChangedEvent { runtime: WorkspaceRuntime }` — fires when external delegation auto-adds a project or session from main, so the renderer can refresh without a manual reload | `onWorkspaceChanged` |

`EventAgentState` is emitted only when `status`, `exitCode`, or `alert` actually changed —
`lastOutputAt` alone never triggers a send (it changes on every byte of PTY output).

## 5.4 `ChatEvent`

The full agent-behavior stream. Every variant carries `agentId`.

| `type` | Payload | Meaning |
|---|---|---|
| `turn-started` | — | A turn began; the UI clears transient state and shows the stop button |
| `user-message` | `message: ChatMessage` | A user message was appended (direct send, steered, or a `question` tool answer echoed by the loop) |
| `message-appended` | `message: ChatMessage` | An assistant-side message was appended outside the turn — a background shell's exit notice (`notice.kind === 'background-shell'`), pushed so the feed shows its row without a reload |
| `text-delta` | `delta: string` | Streamed assistant text |
| `reasoning-delta` | `delta: string` | Streamed reasoning text |
| `step-start` | `step: number` | A model request is about to start (display-only; the UI opens a new bubble for the step) |
| `step-discarded` | `reason: 'repetition'; recovery?: { level: 1\|2\|3; of: 3 }` | The step's streamed output was dropped by the repetition guard and the step is re-run; `recovery` is present for automatic levels 1-3 (display-only) |
| `step-discarded` | `reason: 'interrupted'; retry: { attempt, of }; toolCallIds?: string[]` | The stream broke midway with a retryable error; its output and the announced calls in `toolCallIds` (none of which ran) are dropped and the step is re-run after a backoff |
| `tool-start` | `call: ToolCallData` | A tool call was requested (`permission: 'pending'`) |
| `tool-result` | `call: ToolCallData` | The tool finished; `output` / `error` / final `permission` are set |
| `prompt-request` | `promptId`, `kind: 'permission' \| 'question' \| 'computer-access'`, `call?`, `access?` (`ComputerAccessRequest`, for `computer-access`), `question?`, `options?`, `multiple?`, `custom?`, `submitLabel?`, `skipLabel?`, `customLabel?`, `taskId?`, `subagentType?` | The agent is blocked awaiting the user; answer with `respondPrompt` |
| `prompt-resolved` | `promptId` | The prompt was answered, or dropped by a stop or abort. Every screen showing it closes its card |
| `usage` | `tokens: MessageTokens`, `sessionCost`, `sessionTokens { input, output }` | Per-step usage. `sessionTokens.input` includes cache read/write to match provider dashboards |
| `todo-updated` | `todos: TodoItem[]` | The todo list changed |
| `queue-updated` | `queue: QueuedMessage[]` | The pending-message queue changed |
| `assistant-stored` | `messageId` | The running step's assistant message was saved; the feed attaches the id to its streamed bubble so the chat can be forked there. Not sent to the web |
| `message-removed` | `messageId` | A queued/injected message was deleted |
| `compaction-start` | — | Compaction began (transient UI line only) |
| `compacted` | `summary: string` | Compaction succeeded; the transcript was replaced |
| `compaction-failed` | — | The summarization call failed; hard truncation was used |
| `notice` | `text: string` | Feed-only notice (e.g. `/compact` had nothing to do); never persisted |
| `retry` | `attempt`, `maxAttempts`, `delayMs` | An LLM request will be retried (transient UI line only) |
| `subagent-event` | `taskId`, `parentTaskId?`, `sub: 'start' | 'delta' | 'tool' | 'tool-end' | 'done' | 'user' | 'queue'`, `subagentType?`, `description?`, `prompt?`, `model?`, `text?`, `tool?`, `toolId?`, `toolDetail?`, `toolInput?`, `toolOutput?`, `toolError?`, `toolPermission?`, `reasoning?`, `background?`, `result?`, `queue?`, `state?` | Subagent progress — the loop's `emitSubagent` bridge spreads the whole tool event. `start` opens a run (`description` = the title, `prompt` = the first user message: the task prompt or a follow-up resume) and flips the pane back to running; a `tool` event opens a step with its `toolId`, one-line `toolDetail` and the call's `toolInput` (`toolPermission`/`toolError` when already denied), `tool-end` closes it with `toolOutput`, `toolError` and `toolPermission` so the pane can draw the chat's own tool cards; `user` is a steered message the runner injected (a user bubble in the transcript); `queue` carries the pending steers (`QueuedMessage[]`) |
| `session-created` | — | A new session was created (e.g. by `/new`) |
| `done` | `reason: string`, `tokens?`, `cost?` | Turn finished. `reason` ∈ `complete` \| `stopped` \| `max-steps` \| `length` \| `refusal` \| `stuck`; `stuck` carries `stuckCategory` (`stream` \| `tool`), `stuckTool?`, `recoveryCount?` — reported only once the recovery ladder is exhausted and the user chose Stop or dismissed the prompt (or for a subagent, which does not pause) |
| `error` | `message: string`, `errorId?`, `retryable?` | Turn aborted with an error. The error is persisted as an `error` transcript item; `errorId` identifies it and `retryable` gates the Retry button |
| `error-removed` | `errorId` | A persisted error item was dropped (its retry started) |

**Transient events** (`compaction-start`, `compaction-failed`, `retry`) exist only in renderer feed
state — they are never written to the transcript, so they disappear on reload. That is intentional.
An `error` event is the exception: it is persisted (see `06-data-and-storage.md`), so its card
survives a reload.

## 5.5 Key data types

Full definitions in `src/shared/types.ts`. The ones most often needed:

```ts
type AgentStatus = 'spawning' | 'running' | 'idle' | 'exited' | 'stopped' | 'error'
type AgentKind   = 'pty' | 'native'
type AgentMode   = 'build' | 'plan'
type AlertLevel  = 'normal' | 'attention' | 'error'

interface AgentConfig { id; name; templateId; cwd; kind?; mode?; variant?; model?; accountId?; background? }
interface AgentState  { agentId; status: AgentStatus; exitCode: number|null; lastOutputAt: number|null; alert: AlertLevel }
interface Workspace   { projectPath; name; agents: AgentConfig[] }
interface WorkspaceRuntime { workspace: Workspace; agents: AgentState[]; git: GitStatus|null }

interface ChatTurnContext { note; state: Record<string, string> }
interface ChatMessage { id; role: 'user'|'assistant'; text; displayText?; reasoning?; tokens?; images?; context?: ChatTurnContext; via?: 'remote'; createdAt }
interface ToolCallData { id; tool; input; output?; error?; permission: 'pending'|'allowed'|'denied' }
type ChatTranscriptItem = { kind:'message'; message: ChatMessage } | { kind:'tool'; tool: ToolCallData }
                        | { kind:'error'; error: ChatErrorItem }
interface ChatErrorItem { id; message; createdAt; retryable }

interface MessageTokens { input; output; total; reasoning?; cacheRead?; cacheWrite? }
interface ContextInfo   { limit: number|null; compactThreshold: number|null; sessionCost: number;
                          sections?: ContextSection[]; estimatedTotal?: number|null }
type ContextSectionKind = 'system'|'tools'|'mcp'|'messages'
interface ContextSection { kind: ContextSectionKind; label: string; tokens: number }
interface PromptResponse{ allow: boolean; text?: string; always?: boolean }

interface ModelRef { provider; model; accountId?; accountLabel?; variants?: string[] }
interface ConnectionAccount { id; provider: 'codex'; email?; displayName; active; createdAt;
                              lastUsedAt?; status: 'ready'|'refreshing'|'expired'|'error'; error? }

interface ArtifactEntry { id; path; absPath; kind: 'create'|'edit'; agentId; agentName; ts }
```

`MeowSettings` — the whole settings surface — is documented in
[06 — meow.json reference](06-data-and-storage.md#63-meowjson-reference).

## 5.6 Adding a new IPC call — worked example

Adding `getFooStats(projectPath: string): Promise<FooStats>`:

```ts
// 1. src/shared/types.ts
export interface FooStats { total: number }

// 2. src/shared/ipc.ts
export const Channels = { /* … */ FooStats: 'foo:stats' } as const
export interface AgentApi { /* … */ getFooStats(projectPath: string): Promise<FooStats> }

// 3. src/main/index.ts — inside registerIpcHandlers()
ipcMain.handle(Channels.FooStats, (_e, projectPath: string) => mainApp.foo.stats(projectPath))

// 4. src/preload/index.ts — inside the api object
getFooStats: (projectPath: string) => ipcRenderer.invoke(Channels.FooStats, projectPath),

// 5. tests/unit/ipc-contract.test.ts — add 'getFooStats' and 'foo:stats' to the assertions
```

For a **push event** instead: add an `Event*` channel, a payload interface, an `on*` subscribe
method in `AgentApi`, the `subscribe(...)` line in preload, and a
`win?.webContents.send(Channels.EventFoo, payload)` in main.
