import type {
  AgentConfig, AppTheme, AgentState, ArtifactEntry, CatalogProviderSummary, ProviderTestResult, ProviderUsageResult, ChatEvent, ChatMessage, Command, ComputerAppList, ComputerState,
  BackgroundProcInfo, ConnectionAccount, ContextChangedEvent, ContextInfo, DirEntry, FileContentResult, FileOpenResult, FileSuggestion, FileViewerPayload, ImageContentResult, MonitorInfo,
  GitActionResult, GitBlameLine, GitBranch, GitCommit, GitDiffResult, GitStatus, GitStatusDetail,
  ImageAttachment, LogLevel, McpServerStatus, MeowSettings, ModelRef, NewAgentInput, PendingPromptInfo, ProjectSearchHit, PromptResponse,
  StatsSummary, TaskHistoryRow, TerminalCreateOptions, TerminalInfo, TodoItem, TranscriptWindow, TranscriptWindowOpts,
  UpdaterStatusEvent, WorkspaceRuntime, WorkspaceSummary,
  CliCheckResult, CliTestResult
} from './types'
import type { SubagentMeta, SubagentOverlayItem } from './subagent'
import type { BrowserStatusInfo, BrowserTabInfo, TrustedExtension } from './browser-types'
import type { ExternalApiStatus } from './external-api-types'
import type { RemoteSessionInfo, RemoteStatus } from './remote-types'

export const Channels = {
  WorkspaceList: 'workspace:list',
  WorkspaceAdd: 'workspace:add',
  WorkspaceRemove: 'workspace:remove',
  WorkspaceReorder: 'workspace:reorder',
  WorkspaceOpen: 'workspace:open',
  WorkspaceActivate: 'workspace:activate',
  ProjectOpenFolder: 'project:open-folder',
  ProjectOpenInEditor: 'project:open-in-editor',
  FileOpen: 'file:open',
  FileViewerGetContent: 'file-viewer:get-content',
  FileSaveContent: 'file:save-content',
  FileViewerOpenInEditor: 'file-viewer:open-in-editor',
  FileViewerShowInFolder: 'file-viewer:show-in-folder',
  GitGetBranches: 'git:get-branches',
  GitCreateBranch: 'git:create-branch',
  GitCheckout: 'git:checkout',
  GitStash: 'git:stash',
  GitStashPop: 'git:stash-pop',
  GitDiscard: 'git:discard',
  GitStatusDetail: 'git:status-detail',
  GitGetDiff: 'git:get-diff',
  GitGetCommits: 'git:get-commits',
  GitGetCommitDiff: 'git:get-commit-diff',
  GitCompareCommits: 'git:compare-commits',
  GitGetBlame: 'git:get-blame',
  GitGetFileHistory: 'git:get-file-history',
  AgentAdd: 'agent:add',
  AgentRemove: 'agent:remove',
  AgentRename: 'agent:rename',
  AgentFork: 'agent:fork',
  AgentSetMode: 'agent:set-mode',
  AgentSetVariant: 'agent:set-variant',
  AgentGetVariants: 'agent:get-variants',
  AgentSetModel: 'agent:set-model',
  AgentGetModel: 'agent:get-model',
  AgentGetContext: 'agent:get-context',
  ProviderModels: 'provider:models',
  ProviderFetchModels: 'provider:fetch-models',
  ProviderTest: 'provider:test',
  ProviderUsage: 'provider:usage',
  ProviderCatalog: 'provider:catalog',
  ProviderConnect: 'provider:connect',
  ProviderDisconnect: 'provider:disconnect',
  ConnectionList: 'connections:list',
  ConnectionConnectCodex: 'connections:connect-codex',
  ConnectionDisconnect: 'connections:disconnect',
  ConnectionSetActive: 'connections:set-active',
  ConnectionGetModels: 'connections:get-models',
  PickFolder: 'dialog:pick-folder',
  ScratchFolder: 'workspace:scratch-folder',
  PtyStart: 'pty:start',
  PtyStop: 'pty:stop',
  PtyRestart: 'pty:restart',
  PtyInject: 'pty:inject',
  LogOpen: 'log:open',
  LogPath: 'log:path',
  SystemLog: 'system-log:write',
  AppQuit: 'app:quit',
  AppVersion: 'app:version',
  UpdaterCheck: 'updater:check',
  UpdaterInstall: 'updater:install',
  UpdaterCancelInstall: 'updater:cancel-install',
  UpdaterGetStatus: 'updater:get-status',
  EventUpdaterStatus: 'updater:status',
  ChatSend: 'chat:send',
  ChatSaveAttachment: 'chat:save-attachment',
  ChatStop: 'chat:stop',
  ChatRunCommand: 'chat:run-command',
  ChatUndo: 'chat:undo',
  ChatRedo: 'chat:redo',
  ChatRetry: 'chat:retry',
  ChatListMessages: 'chat:list-messages',
  ChatListTranscript: 'chat:list-transcript',
  ChatGetTodos: 'chat:get-todos',
  ChatIsRunning: 'chat:is-running',
  ChatGetPendingPrompt: 'chat:get-pending-prompt',
  ChatRespondPrompt: 'chat:respond-prompt',
  PromptStatesList: 'prompt:states-list',
  EventPromptState: 'prompt:state-changed',
  EventActivateAgent: 'agent:activate',
  ChatQueueRemove: 'chat:queue-remove',
  ChatQueueEdit: 'chat:queue-edit',
  ChatQueueSendNow: 'chat:queue-send-now',
  SettingsGet: 'settings:get',
  SettingsSave: 'settings:save',
  CommandList: 'commands:list',
  CommandSave: 'commands:save',
  CommandRemove: 'commands:remove',
  StatsGet: 'stats:get',
  McpStatus: 'mcp:status',
  McpReconnect: 'mcp:reconnect',
  WindowMinimize: 'window:minimize',
  WindowToggleMaximize: 'window:toggle-maximize',
  WindowClose: 'window:close',
  WindowIsMaximized: 'window:is-maximized',
  WindowSetTheme: 'window:set-theme',
  WindowSetTitleBarHeight: 'window:set-title-bar-height',
  EventWindowMaximizedChange: 'window:maximized-change',
  SystemTerminalOpen: 'system-terminal:open',
  EventAgentState: 'agent:state',
  EventGitStatus: 'git:status',
  EventContextChanged: 'context:changed',
  EventChat: 'chat:event',
  FilesSuggest: 'files:suggest',
  AgentSetBackground: 'agent:set-background',
  EventAgentBackground: 'agent:background',
  BackgroundProcsList: 'procs:list',
  TasksHistory: 'procs:history',
  ComputerStatus: 'computer:status',
  ComputerAppsList: 'computer:apps',
  ComputerStop: 'computer:stop',
  EventComputerState: 'computer:state',
  MonitorsList: 'procs:monitors',
  MonitorsCancel: 'procs:monitors-cancel',
  SubagentCancel: 'agent:subagent-cancel',
  SubagentMessage: 'agent:subagent-message',
  SubagentQueueRemove: 'agent:subagent-queue-remove',
  SubagentList: 'agent:subagent-list',
  SubagentTranscript: 'agent:subagent-transcript',
  EventMonitorsChanged: 'procs:monitors-changed',
  BackgroundProcKill: 'procs:kill',
  BackgroundProcSubscribe: 'procs:subscribe',
  BackgroundProcUnsubscribe: 'procs:unsubscribe',
  EventBackgroundProcData: 'procs:data',
  EventBackgroundProcExit: 'procs:exit',
  EventAgentConfig: 'agent:config-changed',
  BrowserGetStatus: 'browser:get-status',
  BrowserApproveExtension: 'browser:approve-extension',
  BrowserDenyExtension: 'browser:deny-extension',
  BrowserRevokeExtension: 'browser:revoke-extension',
  BrowserGetTrustedExtensions: 'browser:get-trusted-extensions',
  BrowserOpenInstallGuide: 'browser:open-install-guide',
  BrowserOpenExtensionFolder: 'browser:open-extension-folder',
  BrowserOpenChromeExtensions: 'browser:open-chrome-extensions',
  BrowserGetConsoleLogs: 'browser:get-console-logs',
  BrowserGetNetworkLogs: 'browser:get-network-logs',
  EventBrowserStatus: 'browser:status',
  BrowserTabsList: 'browser-tab:list',
  BrowserTabCreate: 'browser-tab:create',
  BrowserTabClose: 'browser-tab:close',
  BrowserTabActivate: 'browser-tab:activate',
  BrowserTabNavigate: 'browser-tab:navigate',
  BrowserTabHistory: 'browser-tab:history',
  BrowserTabLogs: 'browser-tab:logs',
  BrowserTakeOver: 'browser-tab:take-over',
  BrowserHandBack: 'browser-tab:hand-back',
  BrowserPanelAttach: 'browser-panel:attach',
  BrowserPanelDetach: 'browser-panel:detach',
  BrowserPanelSetBounds: 'browser-panel:set-bounds',
  BrowserPanelFreeze: 'browser-panel:freeze',
  BrowserPanelHideFrozen: 'browser-panel:hide-frozen',
  BrowserPanelHide: 'browser-panel:hide',
  BrowserPanelUnfreeze: 'browser-panel:unfreeze',
  BrowserClearData: 'browser-panel:clear-data',
  BrowserOpenExternal: 'browser-panel:open-external',
  EventBrowserTabsChanged: 'browser-tab:changed',
  EventBrowserPanelRequest: 'browser-panel:request',
  EventBrowserShortcut: 'browser-panel:shortcut',
  ExternalApiGetStatus: 'external-api:get-status',
  ExternalApiSetEnabled: 'external-api:set-enabled',
  ExternalApiRegenerateToken: 'external-api:regenerate-token',
  ExternalApiInstallClaudeSkill: 'external-api:install-claude-skill',
  ExternalApiCopyToken: 'external-api:copy-token',
  EventExternalApiStatus: 'external-api:status',
  RemoteGetStatus: 'remote:get-status',
  RemoteLinkStart: 'remote:link-start',
  RemoteLinkConfirm: 'remote:link-confirm',
  RemoteLinkCancel: 'remote:link-cancel',
  RemoteUnlink: 'remote:unlink',
  RemoteReconnect: 'remote:reconnect',
  RemoteSetSession: 'remote:set-session',
  RemoteStopAll: 'remote:stop-all',
  RemoteSessionInfo: 'remote:session-info',
  EventRemoteStatus: 'remote:status',
  EventWorkspaceChanged: 'workspace:changed',
  EventBrowserOpenInstallGuide: 'browser:install-guide',
  DirList: 'dir:list',
  FilesListDir: 'files:list-dir',
  FilesSearch: 'files:search',
  FilesImage: 'files:image',
  FilesOpenSystem: 'files:open-system',
  ArtifactsList: 'artifacts:list',
  ArtifactsClear: 'artifacts:clear',
  EventArtifactsChanged: 'artifacts:changed',
  TerminalList: 'terminal:list',
  TerminalCreate: 'terminal:create',
  TerminalAttach: 'terminal:attach',
  TerminalDetach: 'terminal:detach',
  TerminalWrite: 'terminal:write',
  TerminalResize: 'terminal:resize',
  TerminalRename: 'terminal:rename',
  TerminalRestart: 'terminal:restart',
  TerminalKill: 'terminal:kill',
  EventTerminalData: 'terminal:data',
  EventTerminalsChanged: 'terminal:changed',
  CliCheck: 'cli:check',
  CliTest: 'cli:test'
} as const

export interface AgentStateEvent { agentId: string; state: AgentState }
export interface GitStatusEvent { projectPath: string; git: GitStatus | null }
export interface AgentConfigEvent { agentId: string; config: AgentConfig }
export interface TerminalDataEvent { id: string; data: string }
export interface TerminalsChangedEvent { agentId: string; terminals: TerminalInfo[] }
export interface WindowMaximizedChangeEvent { maximized: boolean }
export type BrowserStatusEvent = BrowserStatusInfo

export interface BrowserInstallGuideEvent {
  extensionDir: string
  /** A `browser_start` is waiting for Chrome; the user did not ask for the guide. */
  byAgent?: boolean
}

export interface BrowserPanelBounds {
  x: number
  y: number
  width: number
  height: number
  radius?: number
}

export interface BrowserPanelFreezeResult {
  generation: number
  image: string | null
}

export interface BrowserTabsChangedEvent {
  agentId: string
  tabs: BrowserTabInfo[]
  activeTabId: number | null
}

export interface BrowserPanelRequestEvent {
  agentId: string
}

export interface BrowserShortcutEvent {
  action: 'toggle-terminal' | 'toggle-browser' | 'focus-url'
}

export interface ArtifactsChangedEvent {
  projectPath: string
  artifacts: ArtifactEntry[]
}

/** One agent in a project currently waiting on a permission/question prompt. */
export interface PromptStateSummary {
  projectPath: string
  agentIds: string[]
}

/** Fired when an agent starts (pending=true) or stops (pending=false) waiting on user input. */
export interface PromptStateEvent {
  projectPath: string
  agentId: string
  pending: boolean
}

/** Fired when the user clicks an OS notification for an agent needing input; navigates to it. */
export interface ActivateAgentEvent {
  projectPath: string
  agentId: string
}

export interface ForkSessionResult {
  runtime: WorkspaceRuntime
  /** The new session. */
  agentId: string
}

export interface AgentApi {
  listWorkspaces(): Promise<WorkspaceSummary[]>
  addWorkspace(projectPath: string, name: string): Promise<WorkspaceRuntime | null>
  removeWorkspace(projectPath: string): Promise<void>
  reorderWorkspaces(projectPaths: string[]): Promise<WorkspaceSummary[]>
  openWorkspace(projectPath: string): Promise<WorkspaceRuntime>
  // Lightweight re-activation of an already-open workspace: repoints main's
  // activeProject + git/file pollers, but does NOT re-register agents or
  // re-run workspace preparation.
  activateWorkspace(projectPath: string): Promise<WorkspaceRuntime>
  openInEditor(projectPath: string): Promise<void>
  openFolder(projectPath: string): Promise<void>
  openFile(payload: FileViewerPayload): Promise<FileOpenResult>
  getFileContent(path: string): Promise<FileContentResult>
  saveFileContent(path: string, content: string): Promise<{ ok: boolean; error?: string }>
  openFileInEditor(path: string): Promise<void>
  showFileInFolder(path: string): Promise<void>
  gitGetBranches(projectPath: string): Promise<GitBranch[]>
  gitCreateBranch(projectPath: string, name: string, base: string): Promise<GitActionResult>
  gitCheckout(projectPath: string, branch: string): Promise<GitActionResult>
  gitStash(projectPath: string): Promise<GitActionResult>
  gitStashPop(projectPath: string): Promise<GitActionResult>
  gitDiscard(projectPath: string): Promise<GitActionResult>
  gitGetStatusDetail(projectPath: string): Promise<GitStatusDetail | null>
  gitGetDiff(projectPath: string, file?: string, staged?: boolean): Promise<string>
  gitGetCommits(projectPath: string, file?: string, count?: number): Promise<GitCommit[]>
  gitGetCommitDiff(projectPath: string, sha: string): Promise<GitDiffResult>
  gitCompareCommits(projectPath: string, a: string, b: string): Promise<GitDiffResult>
  gitGetBlame(projectPath: string, file: string): Promise<GitBlameLine[]>
  gitGetFileHistory(projectPath: string, file: string): Promise<GitCommit[]>
  listDir(absPath: string): Promise<DirEntry[]>
  filesListDir(projectPath: string, absPath: string): Promise<DirEntry[]>
  filesSearch(projectPath: string, query: string): Promise<ProjectSearchHit[]>
  getFileImage(path: string): Promise<ImageContentResult>
  openFileWithSystem(path: string): Promise<void>
  listArtifacts(projectPath: string): Promise<ArtifactEntry[]>
  clearArtifacts(projectPath: string): Promise<void>
  onArtifactsChanged(cb: (e: ArtifactsChangedEvent) => void): () => void
  openSystemTerminal(cwd: string): Promise<void>
  addAgent(projectPath: string, input: NewAgentInput): Promise<WorkspaceRuntime>
  removeAgent(projectPath: string, agentId: string): Promise<void>
  renameAgent(projectPath: string, agentId: string, name: string): Promise<void>
  /** Copies a session into a new one, whole or up to and including `throughMessageId`. */
  forkSession(agentId: string, throughMessageId?: string): Promise<ForkSessionResult>
  setAgentMode(agentId: string, mode: 'build' | 'plan'): Promise<void>
  setAgentVariant(agentId: string, variant: string | null): Promise<void>
  getAgentVariants(agentId: string): Promise<string[]>
  setAgentModel(agentId: string, model: ModelRef): Promise<void>
  getAgentModel(agentId: string): Promise<ModelRef | null>
  getContextInfo(agentId: string): Promise<ContextInfo>
  getProviderModels(): Promise<ModelRef[]>
  fetchProviderModels(providerId: string): Promise<string[]>
  /** Blank `apiKey` tests the stored key, blank `baseUrl` the provider's default address. */
  testProvider(providerId: string, apiKey: string, baseUrl: string): Promise<ProviderTestResult>
  /** Answers are cached for a minute; `force` asks the provider again. */
  getProviderUsage(providerId: string, force?: boolean): Promise<ProviderUsageResult>
  listProviderCatalog(): Promise<CatalogProviderSummary[]>
  connectProvider(providerId: string, apiKey: string, baseUrl?: string, models?: string[], providerType?: string): Promise<MeowSettings>
  disconnectProvider(providerId: string): Promise<MeowSettings>
  listConnections(): Promise<ConnectionAccount[]>
  connectCodex(): Promise<ConnectionAccount>
  disconnectConnection(accountId: string): Promise<ConnectionAccount[]>
  setActiveConnection(accountId: string): Promise<ConnectionAccount[]>
  getConnectionModels(): Promise<ModelRef[]>
  pickFolder(): Promise<string | null>
  /** Ensures the shared no-folder chat directory (`userData/scratch`) exists and returns it. */
  getScratchFolder(): Promise<string>
  startAgent(agentId: string): Promise<void>
  stopAgent(agentId: string): Promise<void>
  restartAgent(agentId: string): Promise<void>
  injectPrompt(agentId: string, text: string): Promise<void>
  openLog(agentId: string): Promise<void>
  getLogPath(agentId: string): Promise<string>
  writeSystemLog(level: LogLevel, message: string): Promise<void>
  quit(): Promise<void>
  getAppVersion(): Promise<string>
  checkForUpdates(): Promise<void>
  installUpdate(): Promise<void>
  cancelUpdateInstall(): Promise<void>
  getUpdaterStatus(): Promise<UpdaterStatusEvent | null>
  sendChat(agentId: string, text: string, images?: ImageAttachment[]): Promise<void>
  /** Absolute path of a picked/dropped File; '' when it has none (e.g. pasted). */
  getPathForFile(file: File): string
  /** Writes a pathless attachment under userData/attachments and returns its path. */
  saveAttachment(name: string, data: Uint8Array): Promise<string>
  stopChat(agentId: string): Promise<void>
  suggestFiles(agentId: string, prefix: string): Promise<FileSuggestion[]>
  setAgentBackground(agentId: string, background: boolean): Promise<void>
  onAgentBackground(cb: (e: { agentId: string; background: boolean }) => void): () => void
  backgroundProcsList(agentId: string): Promise<BackgroundProcInfo[]>
  /** Stored shells and watches of the session, so its task history survives a restart. */
  tasksHistory(agentId: string): Promise<TaskHistoryRow[]>
  /** Desktop apps the session is using right now. */
  getComputerStatus(agentId: string): Promise<ComputerState>
  /** Reads the installed apps through the helper, so it also shows whether the helper works. */
  listComputerApps(): Promise<ComputerAppList>
  /** Stops the turn and gives the session's windows back. */
  stopComputer(agentId: string): Promise<void>
  onComputerState(cb: (e: ComputerState & { agentId: string }) => void): () => void
  monitorsList(agentId: string): Promise<MonitorInfo[]>
  /** Stops a watching monitor, or dismisses a resolved one from the task list. */
  monitorsCancel(id: string): Promise<void>
  /** Stops one background sub-agent; false when it is part of the parent's turn. */
  subagentCancel(agentId: string, taskId: string): Promise<boolean>
  /**
   * Sends a message from the sub-agent pane: queued as a steer while the
   * sub-agent runs (injected at its next step boundary) or resumes a finished
   * session with the follow-up. Both stream back as `subagent-event`s.
   */
  subagentMessage(agentId: string, taskId: string, text: string): Promise<void>
  /** Drops a message still waiting in a running sub-agent's steer queue. */
  subagentQueueRemove(agentId: string, taskId: string, id: string): Promise<void>
  /** Stored sub-agent rows of one session (title, state, times) — history included. */
  listSubagents(agentId: string): Promise<SubagentMeta[]>
  /** One stored sub-agent feed, for a pane opened after a restart. */
  getSubagentTranscript(agentId: string, taskId: string): Promise<SubagentOverlayItem | null>
  onMonitorsChanged(cb: (e: { agentId: string }) => void): () => void
  backgroundProcKill(id: string): Promise<void>
  backgroundProcSubscribe(id: string): Promise<{ backlog: string; status: 'running' | 'exited'; exitCode: number | null } | null>
  backgroundProcUnsubscribe(id: string): Promise<void>
  onBackgroundProcData(cb: (e: { id: string; chunk: string }) => void): () => void
  onBackgroundProcExit(cb: (e: { id: string; exitCode: number | null }) => void): () => void
  runCommand(agentId: string, name: string, args: string, images?: ImageAttachment[]): Promise<void>
  undoChat(agentId: string): Promise<boolean>
  redoChat(agentId: string): Promise<boolean>
  retryChat(agentId: string, errorId: string): Promise<void>
  listChatMessages(agentId: string): Promise<ChatMessage[]>
  listChatTranscript(agentId: string, opts?: TranscriptWindowOpts): Promise<TranscriptWindow>
  getChatTodos(agentId: string): Promise<TodoItem[]>
  isChatRunning(agentId: string): Promise<boolean>
  getPendingPrompt(agentId: string): Promise<PendingPromptInfo | null>
  respondPrompt(agentId: string, promptId: string, resp: PromptResponse): Promise<void>
  listPromptStates(): Promise<PromptStateSummary[]>
  onPromptState(cb: (e: PromptStateEvent) => void): () => void
  onActivateAgent(cb: (e: ActivateAgentEvent) => void): () => void
  removeQueued(agentId: string, id: string): Promise<void>
  editQueued(agentId: string, id: string, text: string): Promise<void>
  sendQueuedNow(agentId: string, id: string): Promise<void>
  getSettings(): Promise<MeowSettings>
  saveSettings(settings: MeowSettings): Promise<MeowSettings>
  listCommands(projectPath: string): Promise<Command[]>
  saveCommand(command: Command): Promise<Command>
  removeCommand(name: string): Promise<void>
  getStats(): Promise<StatsSummary>
  getMcpStatus(): Promise<McpServerStatus[]>
  reconnectMcp(): Promise<McpServerStatus[]>
  platform: string
  minimizeWindow(): Promise<void>
  toggleMaximizeWindow(): Promise<void>
  closeWindow(): Promise<void>
  isWindowMaximized(): Promise<boolean>
  setTitleBarTheme(theme: AppTheme): Promise<void>
  /** Windows: size the OS caption-button strip to the title bar's rendered height (CSS px). */
  setTitleBarHeight(height: number): Promise<void>
  onWindowMaximizedChange(cb: (e: WindowMaximizedChangeEvent) => void): () => void
  onUpdaterStatus(cb: (e: UpdaterStatusEvent) => void): () => void
  onAgentState(cb: (e: AgentStateEvent) => void): () => void
  onAgentConfig(cb: (e: AgentConfigEvent) => void): () => void
  onGitStatus(cb: (e: GitStatusEvent) => void): () => void
  onContextChanged(cb: (e: ContextChangedEvent) => void): () => void
  onChatEvent(cb: (e: ChatEvent) => void): () => void
  getBrowserStatus(): Promise<BrowserStatusInfo>
  approveBrowserExtension(extensionId: string): Promise<BrowserStatusInfo>
  denyBrowserExtension(extensionId: string): Promise<BrowserStatusInfo>
  revokeBrowserExtension(extensionId: string): Promise<BrowserStatusInfo>
  getBrowserTrustedExtensions(): Promise<TrustedExtension[]>
  openBrowserInstallGuide(): Promise<void>
  openBrowserExtensionFolder(): Promise<void>
  openBrowserChromeExtensions(): Promise<void>
  getBrowserConsoleLogs(limit?: number): Promise<unknown[]>
  getBrowserNetworkLogs(limit?: number): Promise<unknown[]>
  onBrowserStatus(cb: (info: BrowserStatusInfo) => void): () => void
  browserTabsList(agentId: string): Promise<BrowserTabInfo[]>
  browserTabCreate(agentId: string, url?: string): Promise<BrowserTabInfo>
  browserTabClose(tabId: number): Promise<void>
  browserTabActivate(agentId: string, tabId: number): Promise<void>
  browserTabNavigate(tabId: number, url: string): Promise<void>
  browserTabHistory(tabId: number, action: 'back' | 'forward' | 'reload' | 'stop'): Promise<void>
  browserTabLogs(tabId: number, kind: 'console' | 'network', limit?: number): Promise<unknown[]>
  browserTakeOver(tabId: number): Promise<void>
  browserHandBack(tabId: number): Promise<void>
  browserPanelAttach(agentId: string, bounds: BrowserPanelBounds, startHidden?: boolean): Promise<void>
  browserPanelDetach(): Promise<void>
  browserPanelSetBounds(bounds: BrowserPanelBounds): Promise<void>
  browserPanelFreeze(): Promise<BrowserPanelFreezeResult | null>
  browserPanelHideFrozen(generation: number): Promise<void>
  browserPanelHide(): Promise<void>
  browserPanelUnfreeze(): Promise<void>
  browserClearData(): Promise<void>
  browserOpenExternal(url: string): Promise<void>
  onBrowserTabsChanged(cb: (e: BrowserTabsChangedEvent) => void): () => void
  onBrowserPanelRequest(cb: (e: BrowserPanelRequestEvent) => void): () => void
  onBrowserShortcut(cb: (e: BrowserShortcutEvent) => void): () => void
  getExternalApiStatus(): Promise<ExternalApiStatus>
  setExternalApiEnabled(enabled: boolean): Promise<ExternalApiStatus>
  regenerateExternalApiToken(): Promise<ExternalApiStatus>
  installClaudeSkill(): Promise<string>
  copyExternalApiToken(): Promise<void>
  onExternalApiStatus(cb: (s: ExternalApiStatus) => void): () => void
  getRemoteStatus(): Promise<RemoteStatus>
  /** Opens the browser to approve this computer. A failure is in `status.error`. */
  startRemoteLink(server: string): Promise<RemoteStatus>
  confirmRemoteLink(accept: boolean): Promise<RemoteStatus>
  cancelRemoteLink(): Promise<RemoteStatus>
  unlinkRemote(): Promise<RemoteStatus>
  reconnectRemote(): Promise<RemoteStatus>
  setRemoteSession(agentId: string, on: boolean): Promise<RemoteStatus>
  stopAllRemote(): Promise<RemoteStatus>
  getRemoteSessionInfo(agentId: string): Promise<RemoteSessionInfo>
  onRemoteStatus(cb: (s: RemoteStatus) => void): () => void
  onWorkspaceChanged(cb: (e: WorkspaceChangedEvent) => void): () => void
  onBrowserOpenInstallGuide(cb: (e: BrowserInstallGuideEvent) => void): () => void
  terminalList(agentId: string): Promise<TerminalInfo[]>
  terminalCreate(agentId: string, opts?: TerminalCreateOptions): Promise<TerminalInfo>
  terminalAttach(id: string): Promise<{ scrollback: string }>
  terminalDetach(id: string): Promise<void>
  terminalWrite(id: string, data: string): Promise<void>
  terminalResize(id: string, cols: number, rows: number): Promise<void>
  terminalRename(id: string, userTitle: string | null): Promise<void>
  terminalRestart(id: string): Promise<TerminalInfo>
  terminalKill(id: string): Promise<void>
  onTerminalData(cb: (e: TerminalDataEvent) => void): () => void
  onTerminalsChanged(cb: (e: TerminalsChangedEvent) => void): () => void
  checkCli(): Promise<CliCheckResult>
  testCli(): Promise<CliTestResult>
}

export interface WorkspaceChangedEvent {
  runtime: WorkspaceRuntime
}
