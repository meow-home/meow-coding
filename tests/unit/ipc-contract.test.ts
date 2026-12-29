import { describe, expect, it } from 'vitest'
import { Channels } from '../../src/shared/ipc'
import type { AgentApi, BrowserStatusEvent, AgentStateEvent, GitStatusEvent, ChatEvent, TerminalDataEvent, TerminalsChangedEvent } from '../../src/shared/ipc'
import type { BrowserStatusInfo } from '../../src/shared/browser-types'
import type { AgentConfig, ChatMessage, MeowSettings, TerminalInfo } from '../../src/shared/types'

describe('IPC contract', () => {
  it('defines all channels used by the preload api', () => {
    const required: (keyof AgentApi)[] = [
      'listWorkspaces', 'addWorkspace', 'removeWorkspace', 'reorderWorkspaces', 'openWorkspace', 'activateWorkspace', 'openInEditor',
      'openFolder', 'openSystemTerminal',
      'gitGetBranches', 'gitCreateBranch', 'gitCheckout', 'gitStash', 'gitStashPop',
      'gitGetStatusDetail', 'gitGetDiff', 'gitGetCommits', 'gitGetCommitDiff', 'gitCompareCommits', 'gitGetBlame', 'gitGetFileHistory', 'gitDiscard',
      'addAgent', 'removeAgent', 'renameAgent', 'setAgentMode', 'setAgentVariant', 'getAgentVariants', 'setAgentModel', 'getAgentModel', 'getContextInfo', 'getProviderModels', 'fetchProviderModels', 'testProvider', 'getProviderUsage',
      'listProviderCatalog', 'connectProvider', 'disconnectProvider',
      'listConnections', 'connectCodex', 'disconnectConnection', 'setActiveConnection', 'getConnectionModels',
      'pickFolder', 'getScratchFolder', 'startAgent', 'stopAgent', 'restartAgent',
      'injectPrompt', 'openLog', 'getLogPath', 'writeSystemLog', 'quit', 'getAppVersion',
      'checkForUpdates', 'installUpdate', 'cancelUpdateInstall', 'getUpdaterStatus', 'onUpdaterStatus',
      'onAgentState', 'onAgentConfig', 'onGitStatus',
      'sendChat', 'stopChat', 'runCommand', 'undoChat', 'redoChat', 'retryChat', 'forkSession', 'listChatMessages', 'listChatTranscript', 'respondPrompt', 'removeQueued', 'editQueued',
      'onChatEvent', 'getSettings', 'saveSettings', 'getMcpStatus', 'listCommands', 'saveCommand', 'removeCommand', 'getStats', 'onContextChanged',
      'suggestFiles', 'setAgentBackground', 'onAgentBackground',
      'getComputerStatus', 'listComputerApps', 'stopComputer', 'onComputerState',
      'backgroundProcsList', 'monitorsList', 'backgroundProcKill', 'backgroundProcSubscribe', 'backgroundProcUnsubscribe', 'onBackgroundProcData', 'onBackgroundProcExit',
      'filesListDir', 'filesSearch',
      'getFileImage', 'openFileWithSystem',
      'getChatTodos',
      'isChatRunning',
      'getPendingPrompt',
      'listPromptStates', 'onPromptState', 'onActivateAgent',
      'minimizeWindow', 'toggleMaximizeWindow', 'closeWindow', 'isWindowMaximized', 'setTitleBarTheme', 'onWindowMaximizedChange',
      'getBrowserStatus',
      'approveBrowserExtension', 'denyBrowserExtension', 'revokeBrowserExtension', 'getBrowserTrustedExtensions',
      'openBrowserInstallGuide', 'openBrowserExtensionFolder', 'openBrowserChromeExtensions',
      'getBrowserConsoleLogs', 'getBrowserNetworkLogs', 'onBrowserStatus', 'onBrowserOpenInstallGuide',
      'browserTabsList', 'browserTabCreate', 'browserTabClose', 'browserTabActivate', 'browserTabNavigate',
      'browserTabHistory', 'browserTabLogs', 'browserTakeOver', 'browserHandBack',
      'browserPanelAttach', 'browserPanelDetach', 'browserPanelSetBounds', 'browserPanelFreeze',
      'browserPanelHideFrozen', 'browserPanelUnfreeze', 'browserClearData', 'browserOpenExternal',
      'onBrowserTabsChanged', 'onBrowserPanelRequest', 'onBrowserShortcut',
      'getExternalApiStatus', 'setExternalApiEnabled', 'regenerateExternalApiToken', 'installClaudeSkill', 'copyExternalApiToken', 'onExternalApiStatus',
      'getRemoteStatus', 'startRemoteLink', 'confirmRemoteLink', 'cancelRemoteLink', 'unlinkRemote', 'reconnectRemote',
      'setRemoteSession', 'stopAllRemote', 'getRemoteSessionInfo', 'onRemoteStatus',
      'terminalList', 'terminalCreate', 'terminalAttach', 'terminalDetach', 'terminalWrite', 'terminalResize', 'terminalRename', 'terminalRestart', 'terminalKill', 'onTerminalData', 'onTerminalsChanged',
      'onWorkspaceChanged',
      'checkCli', 'testCli'
    ]
    const api: AgentApi = {
      listWorkspaces: async () => [],
      addWorkspace: async () => null,
      removeWorkspace: async () => {},
      reorderWorkspaces: async () => [],
      openWorkspace: async () => ({ workspace: { projectPath: '', name: '', agents: [] }, agents: [], git: null }),
      activateWorkspace: async () => ({ workspace: { projectPath: '', name: '', agents: [] }, agents: [], git: null }),
      openInEditor: async () => {},
      openFolder: async () => {},
      gitGetBranches: async () => [],
      gitCreateBranch: async () => ({ ok: true }),
      gitCheckout: async () => ({ ok: true }),
      gitStash: async () => ({ ok: true }),
      gitStashPop: async () => ({ ok: true }),
      gitDiscard: async () => ({ ok: true }),
      gitGetStatusDetail: async () => null,
      gitGetDiff: async () => '',
      gitGetCommits: async () => [],
      gitGetCommitDiff: async () => ({ files: [] }),
      gitCompareCommits: async () => ({ files: [] }),
      gitGetBlame: async () => [],
      gitGetFileHistory: async () => [],
      openSystemTerminal: async () => {},
      addAgent: async () => ({ workspace: { projectPath: '', name: '', agents: [] }, agents: [], git: null }),
      removeAgent: async () => {},
      renameAgent: async () => {},
      setAgentMode: async () => {},
      setAgentVariant: async () => {},
      getAgentVariants: async () => [],
      setAgentModel: async () => {},
      getAgentModel: async () => null,
      getContextInfo: async () => ({ limit: null, compactThreshold: null, sessionCost: 0 }),
      getProviderModels: async () => [],
      fetchProviderModels: async () => [],
      testProvider: async () => ({ status: 'ok', models: 0 }),
      getProviderUsage: async () => ({ status: 'unsupported' }),
      listProviderCatalog: async () => [],
      connectProvider: async () => ({ providers: [], defaultProvider: '' }),
      disconnectProvider: async () => ({ providers: [], defaultProvider: '' }),
      listConnections: async () => [],
      connectCodex: async () => ({ id: '', provider: 'codex', displayName: '', active: false, createdAt: '', status: 'ready' }),
      disconnectConnection: async () => [],
      setActiveConnection: async () => [],
      getConnectionModels: async () => [],
      pickFolder: async () => null,
      getScratchFolder: async () => '',
      startAgent: async () => {},
      stopAgent: async () => {},
      restartAgent: async () => {},
      injectPrompt: async () => {},
      openLog: async () => {},
      getLogPath: async () => '',
      writeSystemLog: async () => {},
      quit: async () => {},
      getAppVersion: async () => '0.0.0',
      checkForUpdates: async () => {},
      installUpdate: async () => {},
      cancelUpdateInstall: async () => {},
      getUpdaterStatus: async () => null,
      onUpdaterStatus: () => () => {},
      onAgentState: () => () => {},
      onAgentConfig: () => () => {},
      onGitStatus: () => () => {},
      sendChat: async () => {},
      stopChat: async () => {},
      runCommand: async () => {},
      undoChat: async () => true,
      redoChat: async () => true,
      retryChat: async () => {},
      forkSession: async () => ({ runtime: { workspace: { projectPath: '', name: '', agents: [] }, agents: [], git: null }, agentId: '' }),
      listChatMessages: async () => [],
      listChatTranscript: async () => ({ items: [], hasMore: false }),
      getChatTodos: async () => [],
      isChatRunning: async () => false,
      getPendingPrompt: async () => null,
      respondPrompt: async () => {},
      listPromptStates: async () => [],
      onPromptState: () => () => {},
      onActivateAgent: () => () => {},
      removeQueued: async () => {},
      editQueued: async () => {},
      onChatEvent: () => () => {},
      getSettings: async () => ({ providers: [], defaultProvider: '', agents: [], permission: {}, mcp: {}, maxContextTokens: 200000, maxOutputTokens: 32000, maxSteps: Infinity, compaction: { auto: true, buffer: 20000, keepTokens: 8000, tailTurns: 2, toolOutputMaxChars: 2000 }, toolOutput: { maxBytes: 51200, maxLines: 2000 }, lsp: { enabled: true, diagnosticsTimeoutMs: 3000 } }),
      saveSettings: async (s) => s,
      getMcpStatus: async () => [],
      getBrowserStatus: async () => ({ status: 'idle', port: 0, paired: false }),
      approveBrowserExtension: async () => ({ status: 'paired', port: 0, paired: true }),
      denyBrowserExtension: async () => ({ status: 'listening', port: 0, paired: false }),
      revokeBrowserExtension: async () => ({ status: 'listening', port: 0, paired: false }),
      getBrowserTrustedExtensions: async () => [],
      openBrowserInstallGuide: async () => {},
      openBrowserExtensionFolder: async () => {},
      openBrowserChromeExtensions: async () => {},
      getBrowserConsoleLogs: async () => [],
      getBrowserNetworkLogs: async () => [],
      onBrowserStatus: () => () => {},
      onBrowserOpenInstallGuide: () => () => {},
      browserTabsList: async () => [],
      browserTabCreate: async () => ({
        id: 1, agentId: 'a', url: '', title: '', loading: false, canGoBack: false, canGoForward: false,
        crashed: false, control: 'idle'
      }),
      browserTabClose: async () => {},
      browserTabActivate: async () => {},
      browserTabNavigate: async () => {},
      browserTabHistory: async () => {},
      browserTabLogs: async () => [],
      browserTakeOver: async () => {},
      browserHandBack: async () => {},
      browserPanelAttach: async () => {},
      browserPanelDetach: async () => {},
      browserPanelSetBounds: async () => {},
      browserPanelFreeze: async () => null,
      browserPanelHideFrozen: async () => {},
      browserPanelUnfreeze: async () => {},
      browserClearData: async () => {},
      browserOpenExternal: async () => {},
      onBrowserTabsChanged: () => () => {},
      onBrowserPanelRequest: () => () => {},
      onBrowserShortcut: () => () => {},
      getExternalApiStatus: async () => ({ enabled: false, listening: false, port: null, cliPath: null, configPath: '' }),
      setExternalApiEnabled: async () => ({ enabled: false, listening: false, port: null, cliPath: null, configPath: '' }),
      regenerateExternalApiToken: async () => ({ enabled: false, listening: false, port: null, cliPath: null, configPath: '' }),
      installClaudeSkill: async () => '',
      copyExternalApiToken: async () => {},
      onExternalApiStatus: () => () => {},
      getRemoteStatus: async () => ({ state: 'unlinked', sessions: [], watching: {} }),
      startRemoteLink: async () => ({ state: 'unlinked', sessions: [], watching: {} }),
      confirmRemoteLink: async () => ({ state: 'unlinked', sessions: [], watching: {} }),
      cancelRemoteLink: async () => ({ state: 'unlinked', sessions: [], watching: {} }),
      unlinkRemote: async () => ({ state: 'unlinked', sessions: [], watching: {} }),
      reconnectRemote: async () => ({ state: 'unlinked', sessions: [], watching: {} }),
      setRemoteSession: async () => ({ state: 'unlinked', sessions: [], watching: {} }),
      stopAllRemote: async () => ({ state: 'unlinked', sessions: [], watching: {} }),
      getRemoteSessionInfo: async () => ({ link: null, bashAllowed: false }),
      onRemoteStatus: () => () => {},
      terminalList: async () => [],
      terminalCreate: async () => ({ id: 'term_1', agentId: 'a1', title: 'term', shell: 'bash', cwd: '/p', cols: 80, rows: 24, status: 'running', exitCode: null }),
      terminalAttach: async () => ({ scrollback: '' }),
      terminalDetach: async () => {},
      terminalWrite: async () => {},
      terminalResize: async () => {},
      terminalRename: async () => {},
      terminalRestart: async () => ({ id: 'term_1', agentId: 'a1', title: 'term', shell: 'bash', cwd: '/p', cols: 80, rows: 24, status: 'running', exitCode: null }),
      terminalKill: async () => {},
      onTerminalData: () => () => {},
      onTerminalsChanged: () => () => {},
      onWorkspaceChanged: () => () => {},
      platform: 'win32',
      minimizeWindow: async () => {},
      toggleMaximizeWindow: async () => {},
      closeWindow: async () => {},
      isWindowMaximized: async () => false,
      setTitleBarTheme: async () => {},
      onWindowMaximizedChange: () => () => {},
      listCommands: async () => [],
      saveCommand: async (c) => c,
      removeCommand: async () => {},
      getStats: async () => ({ totalCost: 0, totalTokens: 0, perModel: {}, perSession: [] }),
      onContextChanged: () => () => {},
      suggestFiles: async () => [],
      filesListDir: async () => [],
      filesSearch: async () => [],
      getFileImage: async () => ({ path: '', ext: '', mime: '', dataUrl: '', sizeBytes: 0 }),
      openFileWithSystem: async () => {},
      setAgentBackground: async () => {},
      onAgentBackground: () => () => {},
      backgroundProcsList: async () => [],
      getComputerStatus: async () => ({ apps: [] }),
      listComputerApps: async () => ({ apps: [] }),
      stopComputer: async () => {},
      onComputerState: () => () => {},
      monitorsList: async () => [],
      backgroundProcKill: async () => {},
      backgroundProcSubscribe: async () => null,
      backgroundProcUnsubscribe: async () => {},
      onBackgroundProcData: () => () => {},
      onBackgroundProcExit: () => () => {},
      checkCli: async () => ({
        installed: false,
        binaryPath: null,
        version: null,
        minVersion: '1.5.0',
        ready: false,
        install: { command: 'bash', args: [] }
      }),
      testCli: async () => ({ ok: false, text: '', durationMs: 0 })
    }
    for (const key of required) {
      expect(typeof api[key]).toBe('function')
    }
  })

  it('maps event channel names to the AgentApi method names', () => {
    expect(Channels.WorkspaceActivate).toBe('workspace:activate')
    expect(Channels.WorkspaceReorder).toBe('workspace:reorder')
    expect(Channels.EventAgentState).toBe('agent:state')
    expect(Channels.EventGitStatus).toBe('git:status')
    expect(Channels.ChatSend).toBe('chat:send')
    expect(Channels.ChatStop).toBe('chat:stop')
    expect(Channels.ChatListMessages).toBe('chat:list-messages')
    expect(Channels.ChatListTranscript).toBe('chat:list-transcript')
    expect(Channels.ChatIsRunning).toBe('chat:is-running')
    expect(Channels.ChatGetPendingPrompt).toBe('chat:get-pending-prompt')
    expect(Channels.ChatRespondPrompt).toBe('chat:respond-prompt')
    expect(Channels.PromptStatesList).toBe('prompt:states-list')
    expect(Channels.EventPromptState).toBe('prompt:state-changed')
    expect(Channels.EventActivateAgent).toBe('agent:activate')
    expect(Channels.ChatQueueRemove).toBe('chat:queue-remove')
    expect(Channels.ChatQueueEdit).toBe('chat:queue-edit')
    expect(Channels.EventChat).toBe('chat:event')
    expect(Channels.FilesSuggest).toBe('files:suggest')
    expect(Channels.FilesListDir).toBe('files:list-dir')
    expect(Channels.FilesSearch).toBe('files:search')
    expect(Channels.AgentSetBackground).toBe('agent:set-background')
    expect(Channels.EventAgentBackground).toBe('agent:background')
    expect(Channels.BackgroundProcsList).toBe('procs:list')
    expect(Channels.MonitorsList).toBe('procs:monitors')
    expect(Channels.BackgroundProcKill).toBe('procs:kill')
    expect(Channels.BackgroundProcSubscribe).toBe('procs:subscribe')
    expect(Channels.BackgroundProcUnsubscribe).toBe('procs:unsubscribe')
    expect(Channels.EventBackgroundProcData).toBe('procs:data')
    expect(Channels.EventBackgroundProcExit).toBe('procs:exit')
    expect(Channels.AppVersion).toBe('app:version')
    expect(Channels.SettingsGet).toBe('settings:get')
    expect(Channels.SettingsSave).toBe('settings:save')
    expect(Channels.CommandList).toBe('commands:list')
    expect(Channels.CommandSave).toBe('commands:save')
    expect(Channels.CommandRemove).toBe('commands:remove')
    expect(Channels.StatsGet).toBe('stats:get')
    expect(Channels.EventContextChanged).toBe('context:changed')
    expect(Channels.ChatRunCommand).toBe('chat:run-command')
    expect(Channels.AgentSetMode).toBe('agent:set-mode')
    expect(Channels.AgentSetVariant).toBe('agent:set-variant')
    expect(Channels.AgentGetVariants).toBe('agent:get-variants')
    expect(Channels.AgentSetModel).toBe('agent:set-model')
    expect(Channels.AgentGetModel).toBe('agent:get-model')
    expect(Channels.AgentGetContext).toBe('agent:get-context')
    expect(Channels.ProviderModels).toBe('provider:models')
    expect(Channels.ProviderFetchModels).toBe('provider:fetch-models')
    expect(Channels.ProviderTest).toBe('provider:test')
    expect(Channels.ProviderUsage).toBe('provider:usage')
    expect(Channels.ProviderCatalog).toBe('provider:catalog')
    expect(Channels.ProviderConnect).toBe('provider:connect')
    expect(Channels.ProviderDisconnect).toBe('provider:disconnect')
    expect(Channels.ConnectionList).toBe('connections:list')
    expect(Channels.ConnectionConnectCodex).toBe('connections:connect-codex')
    expect(Channels.ConnectionDisconnect).toBe('connections:disconnect')
    expect(Channels.ConnectionSetActive).toBe('connections:set-active')
    expect(Channels.ConnectionGetModels).toBe('connections:get-models')
    expect(Channels.McpStatus).toBe('mcp:status')
    expect(Channels.WindowMinimize).toBe('window:minimize')
    expect(Channels.WindowToggleMaximize).toBe('window:toggle-maximize')
    expect(Channels.WindowClose).toBe('window:close')
    expect(Channels.WindowIsMaximized).toBe('window:is-maximized')
    expect(Channels.WindowSetTheme).toBe('window:set-theme')
    expect(Channels.EventWindowMaximizedChange).toBe('window:maximized-change')
    expect(Channels.BrowserGetStatus).toBe('browser:get-status')
    expect(Channels.BrowserApproveExtension).toBe('browser:approve-extension')
    expect(Channels.BrowserDenyExtension).toBe('browser:deny-extension')
    expect(Channels.BrowserRevokeExtension).toBe('browser:revoke-extension')
    expect(Channels.BrowserGetTrustedExtensions).toBe('browser:get-trusted-extensions')
    expect(Channels.BrowserOpenInstallGuide).toBe('browser:open-install-guide')
    expect(Channels.BrowserOpenExtensionFolder).toBe('browser:open-extension-folder')
    expect(Channels.BrowserOpenChromeExtensions).toBe('browser:open-chrome-extensions')
    expect(Channels.BrowserGetConsoleLogs).toBe('browser:get-console-logs')
    expect(Channels.BrowserGetNetworkLogs).toBe('browser:get-network-logs')
    expect(Channels.EventBrowserStatus).toBe('browser:status')
    expect(Channels.EventBrowserOpenInstallGuide).toBe('browser:install-guide')
    expect(Channels.ProjectOpenFolder).toBe('project:open-folder')
    expect(Channels.SystemTerminalOpen).toBe('system-terminal:open')
    expect(Channels.GitGetBranches).toBe('git:get-branches')
    expect(Channels.GitCreateBranch).toBe('git:create-branch')
    expect(Channels.GitCheckout).toBe('git:checkout')
    expect(Channels.GitStash).toBe('git:stash')
    expect(Channels.GitStashPop).toBe('git:stash-pop')
    expect(Channels.GitDiscard).toBe('git:discard')
    expect(Channels.GitStatusDetail).toBe('git:status-detail')
    expect(Channels.GitGetDiff).toBe('git:get-diff')
    expect(Channels.GitGetCommits).toBe('git:get-commits')
    expect(Channels.GitGetCommitDiff).toBe('git:get-commit-diff')
    expect(Channels.GitCompareCommits).toBe('git:compare-commits')
    expect(Channels.GitGetBlame).toBe('git:get-blame')
    expect(Channels.GitGetFileHistory).toBe('git:get-file-history')
    expect(Channels.TerminalList).toBe('terminal:list')
    expect(Channels.TerminalCreate).toBe('terminal:create')
    expect(Channels.TerminalAttach).toBe('terminal:attach')
    expect(Channels.TerminalDetach).toBe('terminal:detach')
    expect(Channels.TerminalWrite).toBe('terminal:write')
    expect(Channels.TerminalResize).toBe('terminal:resize')
    expect(Channels.TerminalRename).toBe('terminal:rename')
    expect(Channels.TerminalRestart).toBe('terminal:restart')
    expect(Channels.TerminalKill).toBe('terminal:kill')
    expect(Channels.EventTerminalData).toBe('terminal:data')
    expect(Channels.EventTerminalsChanged).toBe('terminal:changed')
    expect(Channels.CliCheck).toBe('cli:check')
    expect(Channels.CliTest).toBe('cli:test')
  })

  it('types event payloads without runtime error', () => {
    const s: AgentStateEvent = { agentId: 'a1', state: {} as never }
    const gNull: GitStatusEvent = { projectPath: '/p', git: null }
    const g: GitStatusEvent = {
      projectPath: '/p',
      git: { branch: 'main', dirtyCount: 0, upstream: 'origin/main', ahead: 1, behind: 0 }
    }
    const tData: TerminalDataEvent = { id: 'term_1', data: 'hello' }
    const tChanged: TerminalsChangedEvent = { agentId: 'a1', terminals: [] }
    expect(s.agentId).toBe('a1')
    expect(g.git.branch).toBe('main')
    expect(gNull.git).toBeNull()
    expect(tData.id).toBe('term_1')
    expect(tChanged.agentId).toBe('a1')
  })

  it('onBrowserStatus delivers the raw BrowserStatusInfo, not a wrapper', () => {
    const info: BrowserStatusInfo = { status: 'paired', port: 3927, paired: true }
    const evt: BrowserStatusEvent = info
    expect(evt).toEqual(info)
    const cb: Parameters<AgentApi['onBrowserStatus']>[0] = (i) => i
    expect(cb(evt)).toEqual({ status: 'paired', port: 3927, paired: true })
  })

  it('types chat payloads without runtime error', () => {
    const msg: ChatMessage = { id: 'm1', role: 'user', text: 'hi', createdAt: 1 }
    const cfg: AgentConfig = { id: 'a1', name: 'meow', templateId: 'meow', cwd: '/p', kind: 'native' }
    const evt: ChatEvent = { type: 'text-delta', agentId: 'a1', delta: 'x' }
    const promptEvt: ChatEvent = {
      type: 'prompt-request', agentId: 'a1', promptId: 'p1',
      kind: 'permission', call: { id: 'c1', tool: 'bash', input: {}, permission: 'pending' }
    }
    expect(msg.role).toBe('user')
    expect(cfg.kind).toBe('native')
    expect(evt.type).toBe('text-delta')
    expect(promptEvt.type === 'prompt-request' && promptEvt.call?.tool).toBe('bash')
  })

  it('types settings payloads without runtime error', () => {
    const s: MeowSettings = {
      providers: [{ id: 'deepseek', apiKey: 'k', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' }],
      defaultProvider: 'deepseek'
    }
    expect(s.providers[0].id).toBe('deepseek')
    expect(s.defaultProvider).toBe('deepseek')
  })
})
