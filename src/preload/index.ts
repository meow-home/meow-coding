import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { Channels } from '../shared/ipc'

ipcRenderer.setMaxListeners(100)
import type { ArtifactsChangedEvent } from '../shared/ipc'
import type { AppTheme, ChatEvent, Command, ComputerState, ContextChangedEvent, FileViewerPayload, ImageAttachment, LogLevel, MeowSettings, ModelRef, NewAgentInput, PromptResponse, TerminalCreateOptions, TranscriptWindowOpts, UpdaterStatusEvent } from '../shared/types'
import type { ActivateAgentEvent, AgentApi, AgentConfigEvent, AgentStateEvent, BrowserInstallGuideEvent, BrowserPanelBounds, BrowserPanelFreezeResult, BrowserPanelRequestEvent, BrowserShortcutEvent, BrowserTabsChangedEvent, GitStatusEvent, PromptStateEvent, TerminalDataEvent, TerminalsChangedEvent, WindowMaximizedChangeEvent, WorkspaceChangedEvent } from '../shared/ipc'
import type { BrowserStatusInfo, BrowserTabInfo } from '../shared/browser-types'
import type { ExternalApiStatus } from '../shared/external-api-types'
import type { RemoteStatus } from '../shared/remote-types'

function subscribe<T>(channel: string, cb: (e: T) => void): () => void {
  const listener = (_event: unknown, payload: T) => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: AgentApi = {
  listWorkspaces: () => ipcRenderer.invoke(Channels.WorkspaceList),
  addWorkspace: (projectPath: string, name: string) =>
    ipcRenderer.invoke(Channels.WorkspaceAdd, projectPath, name),
  removeWorkspace: (projectPath: string) =>
    ipcRenderer.invoke(Channels.WorkspaceRemove, projectPath),
  reorderWorkspaces: (projectPaths: string[]) =>
    ipcRenderer.invoke(Channels.WorkspaceReorder, projectPaths),
  openWorkspace: (projectPath: string) =>
    ipcRenderer.invoke(Channels.WorkspaceOpen, projectPath),
  activateWorkspace: (projectPath: string) =>
    ipcRenderer.invoke(Channels.WorkspaceActivate, projectPath),
  openInEditor: (projectPath: string) =>
    ipcRenderer.invoke(Channels.ProjectOpenInEditor, projectPath),
  openFolder: (projectPath: string) =>
    ipcRenderer.invoke(Channels.ProjectOpenFolder, projectPath),
  openFile: (payload: FileViewerPayload) =>
    ipcRenderer.invoke(Channels.FileOpen, payload),
  getFileContent: (path: string) =>
    ipcRenderer.invoke(Channels.FileViewerGetContent, path),
  saveFileContent: (path: string, content: string) =>
    ipcRenderer.invoke(Channels.FileSaveContent, path, content),
  openFileInEditor: (path: string) =>
    ipcRenderer.invoke(Channels.FileViewerOpenInEditor, path),
  showFileInFolder: (path: string) =>
    ipcRenderer.invoke(Channels.FileViewerShowInFolder, path),
  gitGetBranches: (projectPath: string) =>
    ipcRenderer.invoke(Channels.GitGetBranches, projectPath),
  gitCreateBranch: (projectPath: string, name: string, base: string) =>
    ipcRenderer.invoke(Channels.GitCreateBranch, projectPath, name, base),
  gitCheckout: (projectPath: string, branch: string) =>
    ipcRenderer.invoke(Channels.GitCheckout, projectPath, branch),
  gitStash: (projectPath: string) =>
    ipcRenderer.invoke(Channels.GitStash, projectPath),
  gitStashPop: (projectPath: string) =>
    ipcRenderer.invoke(Channels.GitStashPop, projectPath),
  gitDiscard: (projectPath: string) =>
    ipcRenderer.invoke(Channels.GitDiscard, projectPath),
  gitGetStatusDetail: (projectPath: string) =>
    ipcRenderer.invoke(Channels.GitStatusDetail, projectPath),
  gitGetDiff: (projectPath: string, file?: string, staged?: boolean) =>
    ipcRenderer.invoke(Channels.GitGetDiff, projectPath, file, staged),
  gitGetCommits: (projectPath: string, file?: string, count?: number) =>
    ipcRenderer.invoke(Channels.GitGetCommits, projectPath, file, count),
  gitGetCommitDiff: (projectPath: string, sha: string) =>
    ipcRenderer.invoke(Channels.GitGetCommitDiff, projectPath, sha),
  gitCompareCommits: (projectPath: string, a: string, b: string) =>
    ipcRenderer.invoke(Channels.GitCompareCommits, projectPath, a, b),
  gitGetBlame: (projectPath: string, file: string) =>
    ipcRenderer.invoke(Channels.GitGetBlame, projectPath, file),
  gitGetFileHistory: (projectPath: string, file: string) =>
    ipcRenderer.invoke(Channels.GitGetFileHistory, projectPath, file),
  listDir: (absPath: string) =>
    ipcRenderer.invoke(Channels.DirList, absPath),
  filesListDir: (projectPath: string, absPath: string) =>
    ipcRenderer.invoke(Channels.FilesListDir, projectPath, absPath),
  filesSearch: (projectPath: string, query: string) =>
    ipcRenderer.invoke(Channels.FilesSearch, projectPath, query),
  getFileImage: (path: string) =>
    ipcRenderer.invoke(Channels.FilesImage, path),
  openFileWithSystem: (path: string) =>
    ipcRenderer.invoke(Channels.FilesOpenSystem, path),
  listArtifacts: (projectPath: string) =>
    ipcRenderer.invoke(Channels.ArtifactsList, projectPath),
  clearArtifacts: (projectPath: string) =>
    ipcRenderer.invoke(Channels.ArtifactsClear, projectPath),
  onArtifactsChanged: (cb: (e: ArtifactsChangedEvent) => void) =>
    subscribe(Channels.EventArtifactsChanged, cb),
  openSystemTerminal: (cwd: string) =>
    ipcRenderer.invoke(Channels.SystemTerminalOpen, cwd),
  addAgent: (projectPath: string, input: NewAgentInput) =>
    ipcRenderer.invoke(Channels.AgentAdd, projectPath, input),
  removeAgent: (projectPath: string, agentId: string) =>
    ipcRenderer.invoke(Channels.AgentRemove, projectPath, agentId),
  renameAgent: (projectPath: string, agentId: string, name: string) =>
    ipcRenderer.invoke(Channels.AgentRename, projectPath, agentId, name),
  forkSession: (agentId: string, throughMessageId?: string) =>
    ipcRenderer.invoke(Channels.AgentFork, agentId, throughMessageId),
  setAgentMode: (agentId: string, mode: 'build' | 'plan') =>
    ipcRenderer.invoke(Channels.AgentSetMode, agentId, mode),
  setAgentVariant: (agentId: string, variant: string | null) =>
    ipcRenderer.invoke(Channels.AgentSetVariant, agentId, variant),
  getAgentVariants: (agentId: string) =>
    ipcRenderer.invoke(Channels.AgentGetVariants, agentId),
  setAgentModel: (agentId: string, model: ModelRef) =>
    ipcRenderer.invoke(Channels.AgentSetModel, agentId, model),
  getAgentModel: (agentId: string) => ipcRenderer.invoke(Channels.AgentGetModel, agentId),
  getContextInfo: (agentId: string) => ipcRenderer.invoke(Channels.AgentGetContext, agentId),
  getProviderModels: () => ipcRenderer.invoke(Channels.ProviderModels),
  fetchProviderModels: (providerId: string) => ipcRenderer.invoke(Channels.ProviderFetchModels, providerId),
  testProvider: (providerId: string, apiKey: string, baseUrl: string) => ipcRenderer.invoke(Channels.ProviderTest, providerId, apiKey, baseUrl),
  getProviderUsage: (providerId: string, force?: boolean) => ipcRenderer.invoke(Channels.ProviderUsage, providerId, force),
  listProviderCatalog: () => ipcRenderer.invoke(Channels.ProviderCatalog),
  connectProvider: (providerId: string, apiKey: string, baseUrl?: string, models?: string[], providerType?: string) =>
    ipcRenderer.invoke(Channels.ProviderConnect, providerId, apiKey, baseUrl, models, providerType),
  disconnectProvider: (providerId: string) => ipcRenderer.invoke(Channels.ProviderDisconnect, providerId),
  listConnections: () => ipcRenderer.invoke(Channels.ConnectionList),
  connectCodex: () => ipcRenderer.invoke(Channels.ConnectionConnectCodex),
  disconnectConnection: (accountId: string) =>
    ipcRenderer.invoke(Channels.ConnectionDisconnect, accountId),
  setActiveConnection: (accountId: string) =>
    ipcRenderer.invoke(Channels.ConnectionSetActive, accountId),
  getConnectionModels: () => ipcRenderer.invoke(Channels.ConnectionGetModels),
  pickFolder: () => ipcRenderer.invoke(Channels.PickFolder),
  getScratchFolder: () => ipcRenderer.invoke(Channels.ScratchFolder),
  startAgent: (agentId: string) => ipcRenderer.invoke(Channels.PtyStart, agentId),
  stopAgent: (agentId: string) => ipcRenderer.invoke(Channels.PtyStop, agentId),
  restartAgent: (agentId: string) => ipcRenderer.invoke(Channels.PtyRestart, agentId),
  injectPrompt: (agentId: string, text: string) =>
    ipcRenderer.invoke(Channels.PtyInject, agentId, text),
  openLog: (agentId: string) => ipcRenderer.invoke(Channels.LogOpen, agentId),
  getLogPath: (agentId: string) => ipcRenderer.invoke(Channels.LogPath, agentId),
  writeSystemLog: (level: LogLevel, message: string) =>
    ipcRenderer.invoke(Channels.SystemLog, level, message),
  quit: () => ipcRenderer.invoke(Channels.AppQuit),
  getAppVersion: () => ipcRenderer.invoke(Channels.AppVersion),
  checkForUpdates: () => ipcRenderer.invoke(Channels.UpdaterCheck),
  installUpdate: () => ipcRenderer.invoke(Channels.UpdaterInstall),
  cancelUpdateInstall: () => ipcRenderer.invoke(Channels.UpdaterCancelInstall),
  getUpdaterStatus: () => ipcRenderer.invoke(Channels.UpdaterGetStatus),
  sendChat: (agentId: string, text: string, images?: ImageAttachment[]) =>
    ipcRenderer.invoke(Channels.ChatSend, agentId, text, images),
  getPathForFile: (file: File) => {
    try { return webUtils.getPathForFile(file) } catch { return '' }
  },
  saveAttachment: (name: string, data: Uint8Array) =>
    ipcRenderer.invoke(Channels.ChatSaveAttachment, name, data),
  stopChat: (agentId: string) => ipcRenderer.invoke(Channels.ChatStop, agentId),
  runCommand: (agentId: string, name: string, args: string, images?: ImageAttachment[]) =>
    ipcRenderer.invoke(Channels.ChatRunCommand, agentId, name, args, images),
  undoChat: (agentId: string) => ipcRenderer.invoke(Channels.ChatUndo, agentId),
  redoChat: (agentId: string) => ipcRenderer.invoke(Channels.ChatRedo, agentId),
  retryChat: (agentId: string, errorId: string) => ipcRenderer.invoke(Channels.ChatRetry, agentId, errorId),
  listChatMessages: (agentId: string) => ipcRenderer.invoke(Channels.ChatListMessages, agentId),
  listChatTranscript: (agentId: string, opts?: TranscriptWindowOpts) =>
    ipcRenderer.invoke(Channels.ChatListTranscript, agentId, opts),
  getChatTodos: (agentId: string) => ipcRenderer.invoke(Channels.ChatGetTodos, agentId),
  isChatRunning: (agentId: string) => ipcRenderer.invoke(Channels.ChatIsRunning, agentId),
  getPendingPrompt: (agentId: string) => ipcRenderer.invoke(Channels.ChatGetPendingPrompt, agentId),
  respondPrompt: (agentId: string, promptId: string, resp: PromptResponse) =>
    ipcRenderer.invoke(Channels.ChatRespondPrompt, agentId, promptId, resp),
  listPromptStates: () => ipcRenderer.invoke(Channels.PromptStatesList),
  onPromptState: (cb: (e: PromptStateEvent) => void) => subscribe(Channels.EventPromptState, cb),
  onActivateAgent: (cb: (e: ActivateAgentEvent) => void) => subscribe(Channels.EventActivateAgent, cb),
  removeQueued: (agentId: string, id: string) =>
    ipcRenderer.invoke(Channels.ChatQueueRemove, agentId, id),
  editQueued: (agentId: string, id: string, text: string) =>
    ipcRenderer.invoke(Channels.ChatQueueEdit, agentId, id, text),
  sendQueuedNow: (agentId: string, id: string) =>
    ipcRenderer.invoke(Channels.ChatQueueSendNow, agentId, id),
  getSettings: () => ipcRenderer.invoke(Channels.SettingsGet),
  saveSettings: (settings: MeowSettings) => ipcRenderer.invoke(Channels.SettingsSave, settings),
  listCommands: (projectPath: string) => ipcRenderer.invoke(Channels.CommandList, projectPath),
  saveCommand: (command: Command) => ipcRenderer.invoke(Channels.CommandSave, command),
  removeCommand: (name: string) => ipcRenderer.invoke(Channels.CommandRemove, name),
  getStats: () => ipcRenderer.invoke(Channels.StatsGet),
  getMcpStatus: () => ipcRenderer.invoke(Channels.McpStatus),
  reconnectMcp: () => ipcRenderer.invoke(Channels.McpReconnect),
  platform: process.platform,
  minimizeWindow: () => ipcRenderer.invoke(Channels.WindowMinimize),
  toggleMaximizeWindow: () => ipcRenderer.invoke(Channels.WindowToggleMaximize),
  closeWindow: () => ipcRenderer.invoke(Channels.WindowClose),
  isWindowMaximized: () => ipcRenderer.invoke(Channels.WindowIsMaximized),
  setTitleBarTheme: (theme: AppTheme) => ipcRenderer.invoke(Channels.WindowSetTheme, theme),
  setTitleBarHeight: (height: number) => ipcRenderer.invoke(Channels.WindowSetTitleBarHeight, height),
  onWindowMaximizedChange: (cb: (e: WindowMaximizedChangeEvent) => void) =>
    subscribe(Channels.EventWindowMaximizedChange, cb),
  onUpdaterStatus: (cb: (e: UpdaterStatusEvent) => void) => subscribe(Channels.EventUpdaterStatus, cb),
  onAgentState: (cb: (e: AgentStateEvent) => void) => subscribe(Channels.EventAgentState, cb),
  onAgentConfig: (cb: (e: AgentConfigEvent) => void) => subscribe(Channels.EventAgentConfig, cb),
  onGitStatus: (cb: (e: GitStatusEvent) => void) => subscribe(Channels.EventGitStatus, cb),
  onContextChanged: (cb: (e: ContextChangedEvent) => void) => subscribe(Channels.EventContextChanged, cb),
  onChatEvent: (cb: (e: ChatEvent) => void) => subscribe(Channels.EventChat, cb),
  getBrowserStatus: () => ipcRenderer.invoke(Channels.BrowserGetStatus),
  approveBrowserExtension: (extensionId: string) => ipcRenderer.invoke(Channels.BrowserApproveExtension, extensionId),
  denyBrowserExtension: (extensionId: string) => ipcRenderer.invoke(Channels.BrowserDenyExtension, extensionId),
  revokeBrowserExtension: (extensionId: string) => ipcRenderer.invoke(Channels.BrowserRevokeExtension, extensionId),
  getBrowserTrustedExtensions: () => ipcRenderer.invoke(Channels.BrowserGetTrustedExtensions),
  openBrowserInstallGuide: () => ipcRenderer.invoke(Channels.BrowserOpenInstallGuide),
  openBrowserExtensionFolder: () => ipcRenderer.invoke(Channels.BrowserOpenExtensionFolder),
  openBrowserChromeExtensions: () => ipcRenderer.invoke(Channels.BrowserOpenChromeExtensions),
  getBrowserConsoleLogs: (limit?: number) => ipcRenderer.invoke(Channels.BrowserGetConsoleLogs, limit),
  getBrowserNetworkLogs: (limit?: number) => ipcRenderer.invoke(Channels.BrowserGetNetworkLogs, limit),
  onBrowserStatus: (cb: (info: BrowserStatusInfo) => void) => subscribe(Channels.EventBrowserStatus, cb),
  browserTabsList: (agentId: string) => ipcRenderer.invoke(Channels.BrowserTabsList, agentId) as Promise<BrowserTabInfo[]>,
  browserTabCreate: (agentId: string, url?: string) =>
    ipcRenderer.invoke(Channels.BrowserTabCreate, agentId, url) as Promise<BrowserTabInfo>,
  browserTabClose: (tabId: number) => ipcRenderer.invoke(Channels.BrowserTabClose, tabId),
  browserTabActivate: (agentId: string, tabId: number) =>
    ipcRenderer.invoke(Channels.BrowserTabActivate, agentId, tabId),
  browserTabNavigate: (tabId: number, url: string) =>
    ipcRenderer.invoke(Channels.BrowserTabNavigate, tabId, url),
  browserTabHistory: (tabId: number, action: 'back' | 'forward' | 'reload' | 'stop') =>
    ipcRenderer.invoke(Channels.BrowserTabHistory, tabId, action),
  browserTabLogs: (tabId: number, kind: 'console' | 'network', limit?: number) =>
    ipcRenderer.invoke(Channels.BrowserTabLogs, tabId, kind, limit),
  browserTakeOver: (tabId: number) => ipcRenderer.invoke(Channels.BrowserTakeOver, tabId),
  browserHandBack: (tabId: number) => ipcRenderer.invoke(Channels.BrowserHandBack, tabId),
  browserPanelAttach: (agentId: string, bounds: BrowserPanelBounds, startHidden?: boolean) =>
    ipcRenderer.invoke(Channels.BrowserPanelAttach, agentId, bounds, startHidden === true),
  browserPanelDetach: () => ipcRenderer.invoke(Channels.BrowserPanelDetach),
  browserPanelSetBounds: (bounds: BrowserPanelBounds) =>
    ipcRenderer.invoke(Channels.BrowserPanelSetBounds, bounds),
  browserPanelFreeze: () => ipcRenderer.invoke(Channels.BrowserPanelFreeze) as Promise<BrowserPanelFreezeResult | null>,
  browserPanelHideFrozen: (generation: number) =>
    ipcRenderer.invoke(Channels.BrowserPanelHideFrozen, generation),
  browserPanelHide: () => ipcRenderer.invoke(Channels.BrowserPanelHide),
  browserPanelUnfreeze: () => ipcRenderer.invoke(Channels.BrowserPanelUnfreeze),
  browserClearData: () => ipcRenderer.invoke(Channels.BrowserClearData),
  browserOpenExternal: (url: string) => ipcRenderer.invoke(Channels.BrowserOpenExternal, url),
  onBrowserTabsChanged: (cb: (e: BrowserTabsChangedEvent) => void) =>
    subscribe(Channels.EventBrowserTabsChanged, cb),
  onBrowserPanelRequest: (cb: (e: BrowserPanelRequestEvent) => void) =>
    subscribe(Channels.EventBrowserPanelRequest, cb),
  onBrowserShortcut: (cb: (e: BrowserShortcutEvent) => void) =>
    subscribe(Channels.EventBrowserShortcut, cb),
  getExternalApiStatus: () => ipcRenderer.invoke(Channels.ExternalApiGetStatus),
  setExternalApiEnabled: (enabled: boolean) => ipcRenderer.invoke(Channels.ExternalApiSetEnabled, enabled),
  regenerateExternalApiToken: () => ipcRenderer.invoke(Channels.ExternalApiRegenerateToken),
  installClaudeSkill: () => ipcRenderer.invoke(Channels.ExternalApiInstallClaudeSkill),
  copyExternalApiToken: () => ipcRenderer.invoke(Channels.ExternalApiCopyToken),
  onExternalApiStatus: (cb: (s: ExternalApiStatus) => void) => subscribe(Channels.EventExternalApiStatus, cb),
  getRemoteStatus: () => ipcRenderer.invoke(Channels.RemoteGetStatus),
  startRemoteLink: (server: string) => ipcRenderer.invoke(Channels.RemoteLinkStart, server),
  confirmRemoteLink: (accept: boolean) => ipcRenderer.invoke(Channels.RemoteLinkConfirm, accept),
  cancelRemoteLink: () => ipcRenderer.invoke(Channels.RemoteLinkCancel),
  unlinkRemote: () => ipcRenderer.invoke(Channels.RemoteUnlink),
  reconnectRemote: () => ipcRenderer.invoke(Channels.RemoteReconnect),
  setRemoteSession: (agentId: string, on: boolean) => ipcRenderer.invoke(Channels.RemoteSetSession, agentId, on),
  stopAllRemote: () => ipcRenderer.invoke(Channels.RemoteStopAll),
  getRemoteSessionInfo: (agentId: string) => ipcRenderer.invoke(Channels.RemoteSessionInfo, agentId),
  onRemoteStatus: (cb: (s: RemoteStatus) => void) => subscribe(Channels.EventRemoteStatus, cb),
  onWorkspaceChanged: (cb: (e: WorkspaceChangedEvent) => void) => subscribe(Channels.EventWorkspaceChanged, cb),
  onBrowserOpenInstallGuide: (cb: (e: BrowserInstallGuideEvent) => void) => subscribe(Channels.EventBrowserOpenInstallGuide, cb),
  suggestFiles: (agentId: string, prefix: string) =>
    ipcRenderer.invoke(Channels.FilesSuggest, agentId, prefix),
  setAgentBackground: (agentId: string, background: boolean) =>
    ipcRenderer.invoke(Channels.AgentSetBackground, agentId, background),
  onAgentBackground: (cb: (e: { agentId: string; background: boolean }) => void) =>
    subscribe(Channels.EventAgentBackground, cb),
  backgroundProcsList: (agentId: string) => ipcRenderer.invoke(Channels.BackgroundProcsList, agentId),
  tasksHistory: (agentId: string) => ipcRenderer.invoke(Channels.TasksHistory, agentId),
  getComputerStatus: (agentId: string) => ipcRenderer.invoke(Channels.ComputerStatus, agentId),
  listComputerApps: () => ipcRenderer.invoke(Channels.ComputerAppsList),
  stopComputer: (agentId: string) => ipcRenderer.invoke(Channels.ComputerStop, agentId),
  onComputerState: (cb: (e: ComputerState & { agentId: string }) => void) =>
    subscribe(Channels.EventComputerState, cb),
  monitorsList: (agentId: string) => ipcRenderer.invoke(Channels.MonitorsList, agentId),
  monitorsCancel: (id: string) => ipcRenderer.invoke(Channels.MonitorsCancel, id),
  subagentCancel: (agentId: string, taskId: string) =>
    ipcRenderer.invoke(Channels.SubagentCancel, agentId, taskId),
  subagentMessage: (agentId: string, taskId: string, text: string) =>
    ipcRenderer.invoke(Channels.SubagentMessage, agentId, taskId, text),
  subagentQueueRemove: (agentId: string, taskId: string, id: string) =>
    ipcRenderer.invoke(Channels.SubagentQueueRemove, agentId, taskId, id),
  listSubagents: (agentId: string) => ipcRenderer.invoke(Channels.SubagentList, agentId),
  getSubagentTranscript: (agentId: string, taskId: string) =>
    ipcRenderer.invoke(Channels.SubagentTranscript, agentId, taskId),
  onMonitorsChanged: (cb: (e: { agentId: string }) => void) =>
    subscribe(Channels.EventMonitorsChanged, cb),
  backgroundProcKill: (id: string) => ipcRenderer.invoke(Channels.BackgroundProcKill, id),
  backgroundProcSubscribe: (id: string) => ipcRenderer.invoke(Channels.BackgroundProcSubscribe, id),
  backgroundProcUnsubscribe: (id: string) => ipcRenderer.invoke(Channels.BackgroundProcUnsubscribe, id),
  onBackgroundProcData: (cb: (e: { id: string; chunk: string }) => void) =>
    subscribe(Channels.EventBackgroundProcData, cb),
  onBackgroundProcExit: (cb: (e: { id: string; exitCode: number | null }) => void) =>
    subscribe(Channels.EventBackgroundProcExit, cb),
  terminalList: (agentId: string) => ipcRenderer.invoke(Channels.TerminalList, agentId),
  terminalCreate: (agentId: string, opts?: TerminalCreateOptions) =>
    ipcRenderer.invoke(Channels.TerminalCreate, agentId, opts),
  terminalAttach: (id: string) => ipcRenderer.invoke(Channels.TerminalAttach, id),
  terminalDetach: (id: string) => ipcRenderer.invoke(Channels.TerminalDetach, id),
  terminalWrite: (id: string, data: string) => ipcRenderer.invoke(Channels.TerminalWrite, id, data),
  terminalResize: (id: string, cols: number, rows: number) =>
    ipcRenderer.invoke(Channels.TerminalResize, id, cols, rows),
  terminalRename: (id: string, userTitle: string | null) =>
    ipcRenderer.invoke(Channels.TerminalRename, id, userTitle),
  terminalRestart: (id: string) => ipcRenderer.invoke(Channels.TerminalRestart, id),
  terminalKill: (id: string) => ipcRenderer.invoke(Channels.TerminalKill, id),
  onTerminalData: (cb: (e: TerminalDataEvent) => void) =>
    subscribe(Channels.EventTerminalData, cb),
  onTerminalsChanged: (cb: (e: TerminalsChangedEvent) => void) =>
    subscribe(Channels.EventTerminalsChanged, cb),
  checkCli: () => ipcRenderer.invoke(Channels.CliCheck),
  testCli: () => ipcRenderer.invoke(Channels.CliTest)
}

contextBridge.exposeInMainWorld('api', api)
