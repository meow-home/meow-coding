import { app, BrowserWindow, clipboard, dialog, ipcMain, Notification, powerMonitor, screen, session, shell } from 'electron'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createJsonStore } from './json-store'
import { AppDatabase } from './db/app-database'
import { resetToSingleSession } from './fresh-start'
import { activeComputerSettings, loadMeowConfig, migrateUnlimitedSteps } from './agent/config'
import { WorkspaceStore } from './workspace-store'
import { PtyManager } from './pty-manager'
import { TerminalManager } from './terminal-manager'
import { TerminalStore } from './terminal-store'
import { resolveTerminalShell } from './terminal-shell'
import { gitBashPath } from './agent/tools/bash'
import { LogManager } from './log-manager'
import { SystemLogger } from './system-logger'
import { GitStatusService } from './git-status-service'
import { GitService } from './git-service'
import { AlertService } from './alert-service'
import { NotificationService } from './notification-service'
import { Updater } from './updater'
import { SessionStore, titleFrom, DEFAULT_SESSION_TITLE } from './agent/session'
import { forkName } from './agent/session-fork'
import { SessionDbStore } from './agent/session-db-store'
import { importSessions } from './db/import-sessions'
import { importDelegations } from './db/import-delegations'
import { SnapshotStore } from './agent/snapshot'
import { importSnapshots } from './db/import-snapshots'
import { TruncationStore } from './agent/truncation'
import { ToolImageStore } from './tool-images'
import { normalizeImage, shrinkToJpeg } from './normalize-image'
import { HelperDriver, desktopHelperPath } from './computer/driver'
import type { DesktopDriver } from './computer/driver-protocol'
import { E2EDesktopDriver } from './computer/e2e-driver'
import { appIcon } from './computer/icons'
import { WindowOverlay } from './computer/overlay'
import { ScreenOverlay } from './computer/control-overlay'
import { createOverlaySurface } from './computer/overlay-window'
import { ComputerService } from './computer/service'
import { createSelfCheck } from './computer/tiers'
import { LearnedLimitsStore } from './agent/learned-limits'
import type { LearnedLimitEntry } from './agent/learned-limits'
import { SavedPermissions } from './agent/saved-permissions'
import type { SavedPermission } from './agent/saved-permissions'
import { createDefaultTools } from './agent/tools/registry'
import { createComputerTools } from './agent/tools/computer'
import { isImagePath, isTextPath, openWithSystemApp, readFileContent, readImageDataUrl } from './file-viewer'
import { MeowAgentManager } from './meow-agent-manager'
import { SessionDelegationService } from './session-delegation-service'
import { RemoteManager } from './remote/manager'
import { RemoteConfigFile } from './remote/config-file'
import { SessionDelegationStore, normalizeProjectPath } from './session-delegation-store'
import { SubagentTranscriptStore } from './agent/subagent-transcript-store'
import { TaskHistoryStore } from './agent/task-history-store'
import { CommandStore } from './agent/commands'
import { FileWatcher } from './file-watcher'
import { ArtifactStore } from './artifact-store'
import { isPathInside, listDir, listProjectDir, shouldIgnore } from './dir-lister'
import { searchProject } from './project-search'
import type { DirEntry } from '../shared/types'
import { LspManager } from './agent/lsp/manager'
import { ModelsCatalog } from './models-catalog'
import { applyTitleBarHeight, applyTitleBarTheme, getWindowChromeOptions } from './window-chrome'
import { Vault } from './vault'
import { ConnectionsManager } from './connections/connections-manager'
import { CodexOAuth } from './connections/codex-oauth'
import { CodexProxyManager } from './connections/codex-proxy-manager'
import { ConnectionStore } from './connections/connection-store'
import { E2EConnectionFixtures } from './connections/e2e-fixtures'
import { TrayManager } from './tray-manager'
import { setMainLanguage, t } from './i18n'
import { BrowserBridge } from './browser/bridge'
import { createChromeLauncher, ensureExtensionInstalled } from './browser/chrome-launcher'
import { ChromeBackend } from './browser/chrome-backend'
import { BrowserRouter } from './browser/browser-router'
import { EmbeddedBrowser } from './browser/embedded-browser'
import { PARTITION, createElectronTabHost, hardenBrowserPartition, reattachBrowserTabs } from './browser/electron-tab-host'
import { TrustedExtensionStore } from './browser/trusted-store'
import type { TrustedExtension } from '../shared/browser-types'
import { ExternalApiConfigFile } from './external-api/config-file'
import { ExternalApiManager } from './external-api/manager'
import { ExternalDelegationFacade } from './external-api/facade'
import { AntigravityCli } from './cli-agents'
import { registerCliAgentsIpc } from './cli-agents/ipc'
import { registerMediaProtocol, registerMediaScheme } from './media-protocol'
import { Channels, type ForkSessionResult } from '../shared/ipc'
import { formatLogArg, safeJson } from '../shared/log-helpers'
import type { AgentState, AppTheme, Command, ComputerSettings, FileOpenResult, FileViewerPayload, ImageAttachment, LogLevel, MeowSettings, ModelRef, NewAgentInput, ProjectSearchHit, PromptResponse, SessionDelegation, TerminalCreateOptions, TranscriptWindowOpts, UpdaterStatusEvent, Workspace, WorkspaceRuntime } from '../shared/types'

let win: BrowserWindow | null = null
let isQuitting = false

// Periodic update check (a long-running app must still pick up releases) and the
// delay before a failed background check retries on its own.
const UPDATE_POLL_MS = 4 * 60 * 60 * 1000
const UPDATE_RETRY_MS = 5 * 60 * 1000

function binaryName(): string {
  return process.platform === 'win32' ? 'meow-cliproxy.exe' : 'meow-cliproxy'
}
let tray: TrayManager | null = null

if (process.env.MEOW_USER_DATA) app.setPath('userData', process.env.MEOW_USER_DATA)

// Custom scheme for chat media must be registered before the app is ready.
registerMediaScheme()

// Only one instance may run at a time. While the app is hidden to the tray,
// double-clicking the desktop icon would otherwise spawn a second process
// (duplicate browser bridge, duplicated background agents). The second
// instance quits and asks the primary one to show its existing window.
const gotTheLock = app.requestSingleInstanceLock()
if (!gotTheLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
      if (process.platform === 'darwin') app.show()
    } else {
      createWindow()
    }
  })
}

function openInEditor(projectPath: string): Promise<void> {
  return new Promise(resolve => {
    const child = process.platform === 'win32'
      ? spawn('cmd.exe', ['/d', '/s', '/c', `code "${projectPath.replace(/"/g, '""')}"`], {
          windowsHide: true, windowsVerbatimArguments: true
        })
      : spawn('code', [projectPath], { stdio: 'ignore' })
    child.on('error', () => resolve())
    child.on('close', () => resolve())
  })
}

// Open a real OS terminal window (cmd on Windows, the default shell elsewhere)
// rooted at the given directory — not a tab inside Meow Coding.
function openSystemTerminal(cwd: string): void {
  if (process.platform === 'win32') {
    spawn('cmd.exe', ['/d', '/s', '/c', 'start', 'cmd.exe', '/k', `cd /d "${cwd.replace(/"/g, '""')}"`], {
      windowsHide: true, windowsVerbatimArguments: true, detached: true, stdio: 'ignore'
    }).unref()
  } else {
    const shell = process.env.SHELL || '/bin/bash'
    spawn(shell, [], { cwd, detached: true, stdio: 'ignore' }).unref()
  }
}

/** `name` in the package.json of a folder. */
function packageName(dir: string): string | undefined {
  try {
    return JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).name
  } catch {
    return undefined
  }
}

/** Re-read on every call, so a settings save applies without a restart. */
/** Brings Meow to the front, for example when it needs an answer. */
function showMeow(): void {
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
}

function computerSettings(): ComputerSettings {
  return activeComputerSettings(loadMeowConfig(path.join(app.getPath('userData'), 'meow.json')))
}

export class MainApp {
  workspaces = new WorkspaceStore(
    createJsonStore<Workspace>(path.join(app.getPath('userData'), 'workspaces.json'))
  )
  pty = new PtyManager()
  logs = new LogManager(path.join(app.getPath('userData'), 'logs'))
  systemLogger = new SystemLogger(path.join(app.getPath('userData'), 'logs'))
  terminals = new TerminalManager({
    pty: new PtyManager(),
    store: new TerminalStore(
      path.join(app.getPath('userData'), 'terminals'),
      { warn: (msg: string) => this.systemLogger.log('WARN', 'main', msg) }
    ),
    resolveShell: () =>
      resolveTerminalShell({
        platform: process.platform,
        env: process.env,
        configured: loadMeowConfig(path.join(app.getPath('userData'), 'meow.json')).terminal,
        gitBash: gitBashPath,
        exists: existsSync
      }),
    emitData: (e) => {
      if (win && !win.isDestroyed()) {
        win.webContents.send(Channels.EventTerminalData, e)
      }
    },
    emitChanged: (e) => {
      if (win && !win.isDestroyed()) {
        win.webContents.send(Channels.EventTerminalsChanged, e)
      }
    }
  })
  git = new GitStatusService()
  gitSvc = new GitService()
  alerts = new AlertService()
  builtinSkillsDir = app.isPackaged
    ? path.join(process.resourcesPath, 'skills')
    : path.join(app.getAppPath(), 'resources', 'skills')
  browserBridge = new BrowserBridge({
    ...(process.env.MEOW_BROWSER_BRIDGE_PORT ? { preferredPort: Number(process.env.MEOW_BROWSER_BRIDGE_PORT) } : {}),
    screenshotDir: path.join(app.getPath('userData'), 'browser-screenshots'),
    snapshotDir: path.join(app.getPath('userData'), 'browser-snapshots'),
    trusted: new TrustedExtensionStore(
      createJsonStore<TrustedExtension>(path.join(app.getPath('userData'), 'browser-trusted.json'))
    ),
    // The extension has no i18n of its own: main stamps its current language on every command.
    overlayLabels: () => ({
      controlling: t('Meow is controlling this tab'),
      approval: t('Waiting for your approval in chat'),
      stop: t('Stop'),
      paused: t('Meow stopped controlling this tab'),
      resume: t('Resume')
    })
  })
  browserLauncher = createChromeLauncher({
    getWindow: () => win,
    extensionDir: path.join(app.getPath('userData'), 'browser-extension')
  })
  embeddedBrowser = new EmbeddedBrowser({
    createHost: (ownerId, callbacks) => createElectronTabHost({ getWindow: () => win, callbacks }),
    onShortcut: action => {
      if (!win || win.isDestroyed()) return
      if (action === 'focus-url') win.webContents.focus()
      win.webContents.send(Channels.EventBrowserShortcut, { action })
    },
    snapshotDir: path.join(app.getPath('userData'), 'browser-snapshots'),
    hasWindow: () => !!win && !win.isDestroyed(),
    // Re-read meow.json per call so a settings change applies without a restart.
    siteApproval: () => loadMeowConfig(path.join(app.getPath('userData'), 'meow.json')).browser?.siteApproval ?? 'ask',
    getZoomFactor: () => (win && !win.isDestroyed() ? win.webContents.getZoomFactor() : 1),
    clearData: async () => {
      const partition = session.fromPartition(PARTITION)
      for (const cookie of await partition.cookies.get({})) {
        const host = (cookie.domain ?? '').replace(/^\./, '')
        if (!host) continue
        await partition.cookies.remove(`http${cookie.secure ? 's' : ''}://${host}${cookie.path ?? '/'}`, cookie.name).catch(() => {})
      }
      await partition.clearStorageData({
        storages: ['cookies', 'localstorage', 'indexdb', 'websql', 'serviceworkers', 'cachestorage', 'shadercache', 'filesystem']
      })
      await partition.clearCache()
    }
  })
  private desktopDriver: DesktopDriver = !app.isPackaged && process.env.MEOW_E2E_FAKE_DESKTOP === '1' ? new E2EDesktopDriver() : new HelperDriver({
    file: desktopHelperPath({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, appPath: app.getAppPath() }),
    log: message => this.systemLogger.log('INFO', 'main', `computer: ${message}`)
  })
  computer = new ComputerService({
    driver: this.desktopDriver,
    overlay: new WindowOverlay({
      driver: this.desktopDriver,
      enabled: () => computerSettings().showPointer,
      createSurface: createOverlaySurface,
      log: message => this.systemLogger.log('INFO', 'main', `computer: ${message}`)
    }),
    settings: computerSettings,
    isSelf: createSelfCheck({ execPath: process.execPath, pid: process.pid, projectName: packageName }),
    ownerTitle: owner => this.findWorkspaceByAgent(owner)?.agents.find(agent => agent.id === owner)?.name,
    windowsDir: process.env.SystemRoot ?? 'C:\\Windows',
    captureDir: path.join(app.getPath('userData'), 'computer-captures'),
    log: message => this.systemLogger.log('INFO', 'main', `computer: ${message}`),
    icon: appIcon,
    onChange: (agentId, state) => { win?.webContents.send(Channels.EventComputerState, { agentId, ...state }) },
    // The e2e tests must not draw over the real screen.
    controlOverlay: this.desktopDriver instanceof E2EDesktopDriver ? undefined : new ScreenOverlay(),
    meowWindow: { hide: () => { if (win?.isVisible()) win.minimize() }, show: showMeow },
    onEscape: agentId => void this.stopComputer(agentId)
  })
  browserRouter = new BrowserRouter({
    backends: {
      builtin: this.embeddedBrowser,
      chrome: new ChromeBackend({ bridge: this.browserBridge, launcher: this.browserLauncher })
    },
    // Re-read meow.json on every resolution so a settings save applies without a restart.
    defaultBackend: () => loadMeowConfig(path.join(app.getPath('userData'), 'meow.json')).browser?.backend ?? 'builtin'
  })
  vault = new Vault(path.join(app.getPath('userData'), 'connections', 'vault.json'))
  connections = new ConnectionsManager({
    store: new ConnectionStore(path.join(app.getPath('userData'), 'connections', 'index.json')),
    vault: this.vault,
    oauth: new CodexOAuth({ openExternal: (url) => shell.openExternal(url) }),
    proxy: new CodexProxyManager({
      runtimeDir: path.join(app.getPath('userData'), 'connections', 'runtime'),
      binaryPath: app.isPackaged
        ? path.join(process.resourcesPath, 'cliproxy', binaryName())
        : path.join(app.getAppPath(), 'out', 'cliproxy', `${process.platform}-${process.arch}`, binaryName())
    })
  })
  db = new AppDatabase(path.join(app.getPath('userData'), 'meow.db'))
  meowAgent = new MeowAgentManager({
    configPath: path.join(app.getPath('userData'), 'meow.json'),
    vault: this.vault,
    store: new SessionStore(new SessionDbStore(this.db, app.getPath('userData'))),
    tools: createDefaultTools({
      getUserSkillsDir: () => path.join(app.getPath('userData'), 'skills'),
      getBuiltinSkillsDir: () => this.builtinSkillsDir,
      getUserDataDir: () => app.getPath('userData'),
      browser: { router: this.browserRouter }
    }),
    browserState: (ownerId) => {
      const { target, selected, defaultTarget } = this.browserRouter.targetFor(ownerId)
      return {
        current: target,
        selected,
        defaultTarget,
        chromePaired: this.browserBridge.getStatus().paired,
        builtinAvailable: true
      }
    },
    computer: {
      tools: () => (computerSettings().enabled ? createComputerTools(this.computer) : []),
      state: ownerId => {
        const { apps, fullControl } = this.computer.status(ownerId)
        return { apps, fullControl, mode: computerSettings().mode }
      }
    },
    userSkillsDir: path.join(app.getPath('userData'), 'skills'),
    userAgentsDir: path.join(app.getPath('userData'), 'agents'),
    userToolsDir: path.join(app.getPath('userData'), 'tools'),
    builtinSkillsDir: this.builtinSkillsDir,
    snapshots: new SnapshotStore(this.db),
    subagents: new SubagentTranscriptStore(this.db),
    taskHistory: new TaskHistoryStore(this.db),
    savedPermissions: new SavedPermissions(createJsonStore<SavedPermission>(path.join(app.getPath('userData'), 'permissions.json'))),
    truncation: new TruncationStore(path.join(app.getPath('userData'), 'truncation')),
    toolImages: new ToolImageStore(path.join(app.getPath('userData'), 'tool-images'), normalizeImage),
    catalog: new ModelsCatalog(path.join(app.getPath('userData'), 'models.json')),
    learnedLimits: new LearnedLimitsStore(
      createJsonStore<LearnedLimitEntry>(path.join(app.getPath('userData'), 'learned-limits.json'), { debounceMs: 500 })
    ),
    commands: new CommandStore(path.join(app.getPath('userData'), 'commands.json')),
    connections: this.connections,
    lsp: new LspManager(),
    notify: new NotificationService(() => !win || !win.isFocused()),
    delegation: {
      create: (options) => {
        // Wired lazily: the manager is constructed (and tools registered from
        // any runner) before the delegation service is started.
        if (!this.delegationService) throw new Error('session delegation is not enabled.')
        return this.delegationService.create(options)
      },
      createCli: (options) => {
        if (!this.delegationService) throw new Error('session delegation is not enabled.')
        return this.delegationService.createCli(options)
      },
      checkCli: () => this.antigravity.check(),
      get: (id) => this.delegations.get(id)
    },
    // Notification click: focus the window and tell the renderer to switch to
    // the workspace + tab of the agent that needs input.
    onActivateAgent: (agentId) => {
      if (!win) return
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
      const ws = this.findWorkspaceByAgent(agentId)
      if (ws) {
        win.webContents.send(Channels.EventActivateAgent, {
          projectPath: ws.projectPath,
          agentId
        })
      }
    },
    onPromptStateChange: (agentId, pending) => {
      const ws = this.findWorkspaceByAgent(agentId)
      if (ws) {
        win?.webContents.send(Channels.EventPromptState, {
          projectPath: ws.projectPath,
          agentId,
          pending
        })
      }
    },
    onAgentAvailable: (agentId) => this.delegationService.notifyAgentAvailable(agentId),
    onBackgroundChange: (agentId, background) => {
      win?.webContents.send(Channels.EventAgentBackground, { agentId, background })
    },
    onBackgroundProcData: (e) => { win?.webContents.send(Channels.EventBackgroundProcData, e) },
    onMonitorsChanged: (agentId) => { win?.webContents.send(Channels.EventMonitorsChanged, { agentId }) },
    onBackgroundProcExit: (e) => { win?.webContents.send(Channels.EventBackgroundProcExit, e) },
    onVariantInvalidated: (agentId) => {
      const ws = this.findWorkspaceByAgent(agentId)
      if (!ws) return
      const updated = this.workspaces.updateAgent(ws.projectPath, agentId, { variant: undefined })
      this.pushAgentConfig(updated, agentId)
    },
    // Auto-name a session from its first user message: while the session still
    // carries an auto-generated placeholder name ('New session' or the initial
    // 'meow'), adopt a title derived from the message so the sidebar shows
    // something meaningful. An explicit user rename yields a non-placeholder
    // name, so it is never overwritten.
    onUserMessage: (agentId, message) => {
      const ws = this.findWorkspaceByAgent(agentId)
      if (!ws) return
      const agent = ws.agents.find(a => a.id === agentId)
      if (!agent) return
      if (agent.name !== DEFAULT_SESSION_TITLE && agent.name !== 'meow') return
      const title = titleFrom(message.displayText ?? message.text)
      if (!title || title === agent.name || title === DEFAULT_SESSION_TITLE) return
      const updated = this.workspaces.updateAgent(ws.projectPath, agentId, { name: title })
      this.pushAgentConfig(updated, agentId)
    },
    onArtifact: (entry) => {
      const projectPath = this.activeProject
      if (!projectPath || !isPathInside(projectPath, entry.absPath)) return
      this.artifacts.record(projectPath, {
        ...entry,
        agentName: this.resolveAgentName(entry.agentId)
      })
    }
  })
  antigravity = new AntigravityCli({
    getPermission: () => this.meowAgent.getSettings().permission
  })
  delegations = new SessionDelegationStore(this.db)
  delegationService = new SessionDelegationService({
    store: this.delegations,
    runtime: {
      resolveAgent: (agentId) => this.meowAgent.resolveDelegationAgent(agentId),
      createSubSession: async (input) => {
        const sourceWs = this.findWorkspaceByAgent(input.sourceAgentId)
        if (!sourceWs) throw new Error('[meow] The delegating session no longer exists.')
        const model = await this.meowAgent.resolveDelegationModel(input.sourceAgentId, input.model)
        const source = sourceWs.agents.find(a => a.id === input.sourceAgentId)
        const sameModel = source?.model === `${model.provider}/${model.model}`
        const updated = this.workspaces.addAgent(sourceWs.projectPath, {
          name: input.title?.trim() || titleFrom(input.task),
          templateId: 'meow',
          cwd: sourceWs.projectPath,
          kind: 'native',
          model: `${model.provider}/${model.model}`,
          ...(model.accountId ? { accountId: model.accountId } : {}),
          ...(sameModel && source?.variant ? { variant: source.variant } : {}),
          parentAgentId: input.sourceAgentId
        })
        const agent = updated.agents[updated.agents.length - 1]
        try {
          // ensureAgent (not addAgent) so a draft session's model choice is not
          // cleared as a side effect of delegating.
          await this.meowAgent.ensureAgent(agent)
        } catch (err) {
          // Never leave a sidebar row for a session the runtime refused.
          this.workspaces.removeAgent(sourceWs.projectPath, agent.id)
          throw err
        }
        // The sidebar must show the new sub-session immediately; the renderer
        // refreshes its workspace list from this event.
        win?.webContents.send(Channels.EventWorkspaceChanged, { runtime: this.runtimeFor(updated) })
        const sessionId = this.meowAgent.resolveDelegationAgent(agent.id)?.sessionId
        if (!sessionId) throw new Error('[meow] Failed to register the new sub-session.')
        return { agentId: agent.id, name: agent.name, projectPath: updated.projectPath, sessionId }
      },
      isBusy: (agentId) => this.meowAgent.isBusy(agentId),
      runDelegatedTurn: async (input) => (await this.meowAgent.runDelegatedTurn(input)) ?? {
        runId: '',
        reason: 'failed',
        touchedFiles: [],
        error: 'target resolved to no run'
      },
      appendResult: (input) => this.meowAgent.appendDelegationResult(input),
      wakeSource: (input) => this.meowAgent.wakeDelegationSource(input),
      stopRun: (agentId) => this.meowAgent.stop(agentId),
      runCliTask: async (input) => {
        try {
          const res = await this.antigravity.runTask({ runId: input.delegationId, task: input.task, cwd: input.cwd })
          return {
            runId: input.delegationId,
            reason: res.status === 'completed' ? 'completed' : res.status === 'cancelled' ? 'cancelled' : 'failed',
            finalText: res.text,
            error: res.error,
            touchedFiles: []
          }
        } catch (err) {
          return {
            runId: input.delegationId,
            reason: 'failed',
            error: err instanceof Error ? err.message : String(err),
            touchedFiles: []
          }
        }
      },
      stopCliTask: (delegationId) => {
        this.antigravity.cancelTask(delegationId)
      }
    },
    onChanged: (d) => { if (d.sourceKind === 'external') this.externalApi.notifyChanged(d.id) }
  })
  externalApiResources = app.isPackaged
    ? path.join(process.resourcesPath, 'external-api')
    : path.join(app.getAppPath(), 'resources', 'external-api')
  externalFacade = new ExternalDelegationFacade({
    workspaces: this.workspaces,
    ensureAgent: (agent) => this.meowAgent.ensureAgent(agent),
    delegations: this.delegationService,
    isDirectory: (p) => { try { return statSync(p).isDirectory() } catch { return false } },
    onWorkspaceChanged: (ws) => win?.webContents.send(Channels.EventWorkspaceChanged, { runtime: this.runtimeFor(ws) }),
    version: app.getVersion(),
    defaultModel: () => this.meowAgent.defaultSessionModel(),
    availableModels: () => this.meowAgent.availableModels(),
    applyModel: (agentId, model) => this.setAgentModel(agentId, model)
  })
  externalApi = new ExternalApiManager({
    config: new ExternalApiConfigFile(path.join(app.getPath('userData'), 'external-api.json')),
    handler: this.externalFacade,
    cliSource: path.join(this.externalApiResources, 'meow-delegate.mjs'),
    skillTemplate: path.join(this.externalApiResources, 'claude-skill.md'),
    binDir: path.join(app.getPath('userData'), 'bin'),
    claudeSkillsDir: path.join(os.homedir(), '.claude', 'skills'),
    onStatus: (s) => win?.webContents.send(Channels.EventExternalApiStatus, s),
    log: (msg) => mainApp.systemLogger.log('ERROR', 'main', msg)
  })
  remote = new RemoteManager({
    config: new RemoteConfigFile(path.join(app.getPath('userData'), 'remote.json')),
    vault: this.vault,
    hello: { appVersion: app.getVersion(), deviceName: os.hostname().slice(0, 100) || 'PC', platform: process.platform },
    agents: () => this.workspaces.load().flatMap(w => w.agents).filter(a => a.kind === 'native'),
    saveSwitch: (agentId, on) => {
      const ws = this.findWorkspaceByAgent(agentId)
      if (!ws) return
      const updated = this.workspaces.updateAgent(ws.projectPath, agentId, { remote: on || undefined })
      const agent = updated.agents.find(a => a.id === agentId)
      if (agent) win?.webContents.send(Channels.EventAgentConfig, { agentId, config: agent })
    },
    updatedAt: (agentId) => Math.max(0, ...this.meowAgent.listSessions(agentId).map(s => s.updatedAt)),
    bashAllowed: (cwd) => this.meowAgent.runsBashUnasked(cwd),
    runtime: this.meowAgent,
    respond: (agentId, promptId, answer) => this.respondPrompt(agentId, promptId, answer),
    shrinkImage: shrinkToJpeg,
    openExternal: (url) => shell.openExternal(url),
    onStatus: (s) => win?.webContents.send(Channels.EventRemoteStatus, s),
    log: (msg) => mainApp.systemLogger.log('INFO', 'main', `remote control: ${msg}`)
  })

  private states = new Map<string, AgentState>()
  private gitTimer: ReturnType<typeof setInterval> | null = null
  private activeProject: string | null = null
  private watcher: FileWatcher | null = null
  artifacts = new ArtifactStore((projectPath, artifacts) => {
    win?.webContents.send(Channels.EventArtifactsChanged, { projectPath, artifacts })
  })
  private prices = new Map<string, { input?: number; output?: number; cacheRead?: number; cacheWrite?: number }>()
  private updater: Updater
  private updatePollTimer: ReturnType<typeof setInterval> | null = null
  private updateRetryTimer: ReturnType<typeof setTimeout> | null = null
  private updateRetries = 0

  constructor() {
    this.pty.on('data', ({ agentId, data }) => {
      this.logs.append(agentId, data)
      this.alerts.onOutput(agentId)
      this.setState(agentId, { status: 'running', lastOutputAt: Date.now() })
    })
    this.pty.on('exit', ({ agentId, exitCode }) => {
      const code = exitCode ?? -1
      if (code !== 0) {
        mainApp.systemLogger.log('ERROR', 'agent', `agent ${agentId} exited with code ${code}`)
      }
      if (code !== 0 && !this.logs.exists(agentId)) {
        const ws = this.findWorkspaceByAgent(agentId)
        const agent = ws?.agents.find(a => a.id === agentId)
        const label = agent?.name ?? agentId
        const hint = `[meow] Agent exited with code ${code} and produced no output. Check that "${label}" is on your PATH, then use restart.\n`
        this.logs.append(agentId, hint)
      }
      this.alerts.onExit(agentId, code)
    })
    this.alerts.on('idle', ({ agentId }) => {
      this.setState(agentId, { status: 'idle', alert: 'attention' })
    })
    this.alerts.on('exit', ({ agentId, exitCode }) => {
      const patch = exitCode === 0
        ? { status: 'exited' as const, alert: 'normal' as const, exitCode }
        : { status: 'error' as const, alert: 'error' as const, exitCode }
      this.setState(agentId, patch)
    })
    this.meowAgent.setOnEvent(event => {
      // Native agents have no PTY, so their AgentState comes from chat events.
      // Keeps the pane header/badge/background panel status truthful.
      if (event.type === 'turn-started') {
        this.setState(event.agentId, { status: 'running', lastOutputAt: Date.now(), alert: 'normal' })
      } else if (event.type === 'done' || event.type === 'error') {
        this.setState(event.agentId, { status: 'idle', alert: 'normal' })
        // The manager clears its `running` set before this callback fires, so
        // the delegation scheduler can now treat the target as available.
        this.delegationService.notifyAgentAvailable(event.agentId)
        this.embeddedBrowser.releaseOwner(event.agentId)
        this.computer.releaseOwner(event.agentId)
      } else if (event.type === 'subagent-event' && event.sub === 'done' && !this.meowAgent.isRunning(event.agentId)) {
        // A background sub-agent can take a window after the turn that started it.
        this.computer.releaseOwner(event.agentId)
      }
      // Meow is minimized during full control, but the question is shown in it.
      if (event.type === 'prompt-request' && this.computer.controls(event.agentId)) showMeow()
      if (event.type === 'error') {
        mainApp.systemLogger.log('ERROR', 'agent', `agent ${event.agentId}: ${event.message}`)
      }
      win?.webContents.send(Channels.EventChat, event)
      this.remote.onChatEvent(event)
    })
    this.updater = new Updater(
      (e) => {
        win?.webContents.send(Channels.EventUpdaterStatus, e)
        // A background check that fails (offline, GitHub hiccup) retries on its
        // own instead of waiting for the next periodic check.
        if (e.type === 'error') this.scheduleUpdateRetry()
        if (e.type === 'up-to-date' || e.type === 'downloaded') this.updateRetries = 0
        if (e.type === 'downloaded') {
          // Download finished in the background — let the user know even with
          // the dialog closed. The update installs silently on quit; clicking
          // restarts now to apply it immediately. With the window in front the
          // renderer shows its own toast, so the OS notification would be noise.
          if (!win || !win.isFocused()) {
            const n = new Notification({
              title: 'Meow Coding',
              body: t('[meow] v{version} is ready and will install when you quit. Click to restart now.', {
                version: e.version
              })
            })
            n.on('click', () => this.updater.install())
            n.show()
          }
        }
      },
      {
        isPackaged: app.isPackaged,
        isPortable: () => !!process.env.PORTABLE_EXECUTABLE_FILE,
        isAppImage: () => process.platform === 'linux' && !!process.env.APPIMAGE,
        getCurrentVersion: () => app.getVersion()
      }
    )
  }

  // Returns the check promise so the settings button can stay busy until the
  // answer arrives instead of flipping back immediately.
  checkForUpdates(): Promise<void> {
    return this.updater.check(true)
  }

  installUpdate(): void {
    this.updater.install()
  }

  cancelUpdateInstall(): void {
    this.updater.cancelInstall()
  }

  getUpdaterStatus(): UpdaterStatusEvent | null {
    return this.updater.getStatus()
  }

  checkForUpdatesAuto(): void {
    if (app.isPackaged) void this.updater.check(false)
  }

  /**
   * Startup check, a periodic one (an app left open for days must still pick up
   * releases) and a re-check after the machine wakes from sleep.
   */
  startUpdatePolling(): void {
    if (!app.isPackaged) return
    const run = (): void => {
      if (isQuitting) return
      try {
        this.checkForUpdatesAuto()
      } catch (err) {
        console.error('[meow] auto update check failed:', err)
      }
    }
    setTimeout(run, 1500)
    this.updatePollTimer = setInterval(run, UPDATE_POLL_MS)
    powerMonitor.on('resume', () => setTimeout(run, 5000))
  }

  // One silent retry per failure, capped, so an offline start is not a dead end.
  private scheduleUpdateRetry(): void {
    if (this.updateRetries >= 2 || this.updateRetryTimer) return
    this.updateRetries += 1
    this.updateRetryTimer = setTimeout(() => {
      this.updateRetryTimer = null
      if (app.isPackaged && !isQuitting) void this.updater.check(false)
    }, UPDATE_RETRY_MS)
  }

  private setState(agentId: string, patch: Partial<AgentState>): void {
    const prev = this.states.get(agentId) ?? {
      agentId, status: 'spawning' as const, exitCode: null, lastOutputAt: null, alert: 'normal' as const
    }
    const next = { ...prev, ...patch, agentId }
    this.states.set(agentId, next)
    const visibleChanged =
      next.status !== prev.status ||
      next.exitCode !== prev.exitCode ||
      next.alert !== prev.alert
    if (visibleChanged) {
      win?.webContents.send(Channels.EventAgentState, { agentId, state: next })
    }
  }

  broadcast(channel: string, payload: unknown): void {
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) {
        w.webContents.send(channel, payload)
      }
    }
  }

  clearState(agentId: string): void {
    this.states.delete(agentId)
  }

  findWorkspaceByAgent(agentId: string): Workspace | undefined {
    return this.workspaces.list().map(s => this.workspaces.get(s.projectPath))
      .find(w => w && w.agents.some(a => a.id === agentId))
  }

  runtimeFor(workspace: Workspace): WorkspaceRuntime {
    return {
      workspace,
      agents: workspace.agents.map(a => this.states.get(a.id) ?? {
        agentId: a.id,
        status: a.kind === 'native' ? 'idle' : 'spawning',
        exitCode: null,
        lastOutputAt: null,
        alert: 'normal'
      }),
      git: null
    }
  }

  // Native agents are managed by meowAgent.addAgent and never spawn a PTY, so
  // there is no template-driven CLI spawn path left to run here; kept wired for
  // Channels.PtyStart.
  async startAgent(_agentId: string): Promise<void> {}

  async stopAgent(agentId: string): Promise<void> {
    await this.pty.stop(agentId)
    this.setState(agentId, { status: 'stopped', alert: 'normal' })
  }

  async restartAgent(agentId: string): Promise<void> {
    await this.pty.stop(agentId)
    await this.startAgent(agentId)
  }

  async openWorkspace(projectPath: string): Promise<WorkspaceRuntime> {
    const ws = this.workspaces.get(projectPath)
    if (!ws) throw new Error(`Workspace not found: ${projectPath}`)
    this.activeProject = projectPath
    this.meowAgent.setProjectPath(projectPath)
    // Register native agents synchronously (cheap) so the chat panel mounts
    // with its real transcript immediately; full tools/MCP come from init below.
    for (const agent of ws.agents) {
      this.meowAgent.addAgent(agent)
    }
    const rt = this.runtimeFor(ws)
    this.startGitPoll(projectPath)
    this.startFileWatcher(projectPath)
    // Tools/MCP sync and model catalog refresh run off the critical path so the
    // pane shell paints instantly instead of waiting for them (measured ~0.5s+
    // on first open).
    void this.prepareWorkspace(ws).catch(err => console.error('[meow] prepareWorkspace:', err))
    return rt
  }

  // Lightweight activation for an already-open workspace: unlike openWorkspace,
  // it does NOT re-register agents, re-run prepareWorkspace (tools/MCP), or start
  // PTY processes — it only repoints activeProject and the git/file pollers so the
  // UI toggles back instantly while the hidden project's agent loop keeps running.
  async activateWorkspace(projectPath: string): Promise<WorkspaceRuntime> {
    const ws = this.workspaces.get(projectPath)
    if (!ws) throw new Error(`Workspace not found: ${projectPath}`)
    this.activeProject = projectPath
    this.meowAgent.setProjectPath(projectPath)
    const rt = this.runtimeFor(ws)
    this.startGitPoll(projectPath)
    this.startFileWatcher(projectPath)
    return rt
  }

  private async prepareWorkspace(ws: Workspace): Promise<void> {
    await this.meowAgent.init(ws.agents)
  }

  private startFileWatcher(projectPath: string): void {
    this.watcher?.stop()
    this.watcher = new FileWatcher(projectPath, (files) => {
      win?.webContents.send(Channels.EventContextChanged, { projectPath, files })
      this.recordWatcherChanges(projectPath, files)
    })
    this.watcher.start()
  }

  // PTY agents (opencode, Claude Code CLI, ...) are external processes we
  // cannot instrument, so file changes observed while one is running become
  // artifacts attributed to the most recently active running agent. Only
  // files whose (mtime, size) actually moved count: fs.watch fires for
  // atime/attribute touches that leave content unchanged, and those are not
  // agent edits.
  private recordWatcherChanges(projectPath: string, files: string[]): void {
    const running = [...this.states.entries()]
      .filter(([, s]) => s.status === 'running')
      .sort((a, b) => (b[1].lastOutputAt ?? 0) - (a[1].lastOutputAt ?? 0))
    const agentId = running[0]?.[0]
    if (!agentId) return
    for (const rel of files) {
      if (rel.split('/').some(seg => shouldIgnore(seg))) continue
      if (this.watcher && !this.watcher.hasContentChanged(rel)) continue
      const absPath = path.join(projectPath, rel)
      this.artifacts.record(projectPath, {
        path: rel,
        absPath,
        kind: existsSync(absPath) ? 'edit' : 'create',
        agentId,
        agentName: this.resolveAgentName(agentId)
      })
    }
  }

  private resolveAgentName(agentId: string): string {
    const ws = this.activeProject ? this.workspaces.get(this.activeProject) : undefined
    return ws?.agents.find(a => a.id === agentId)?.name ?? agentId
  }

  dirList(absPath: string): Promise<DirEntry[]> {
    const root = this.activeProject
    if (!root || !isPathInside(root, absPath)) throw new Error('Not a project path')
    return listDir(absPath)
  }

  filesListDir(projectPath: string, absPath: string): Promise<DirEntry[]> {
    if (!this.workspaces.get(projectPath)) throw new Error('Unknown project')
    return listProjectDir(projectPath, absPath)
  }

  // The overlay searches as the user types, so an incomplete pattern ("foo(")
  // must yield no hits rather than an error the UI has to render.
  async filesSearch(projectPath: string, query: string): Promise<ProjectSearchHit[]> {
    if (!query.trim() || !this.workspaces.get(projectPath)) return []
    try {
      return await searchProject(projectPath, query)
    } catch {
      return []
    }
  }

  // Spawning the OS default app is only allowed for files inside a registered
  // project — the renderer must not be able to launch arbitrary paths.
  openFileWithSystem(absPath: string): Promise<void> {
    const allowed = this.workspaces.list().some(w => isPathInside(w.projectPath, absPath))
    if (!allowed) throw new Error('Not a project path')
    return openWithSystemApp(absPath)
  }

  private startGitPoll(projectPath: string): void {
    if (this.gitTimer) clearInterval(this.gitTimer)
    const poll = async () => {
      const git = await this.git.get(projectPath)
      win?.webContents.send(Channels.EventGitStatus, { projectPath, git })
    }
    void poll()
    this.gitTimer = setInterval(() => void poll(), 5000)
  }

  stopGitPoll(): void {
    if (this.gitTimer) {
      clearInterval(this.gitTimer)
      this.gitTimer = null
    }
  }

  isActiveProject(projectPath: string): boolean {
    return this.activeProject === projectPath
  }

  setAgentMode(agentId: string, mode: 'build' | 'plan'): void {
    this.meowAgent.setMode(agentId, mode)
    const ws = this.findWorkspaceByAgent(agentId)
    if (ws) {
      const updated = this.workspaces.updateAgent(ws.projectPath, agentId, { mode })
      this.pushAgentConfig(updated, agentId)
    }
  }

  setAgentBackground(agentId: string, background: boolean): void {
    this.meowAgent.setBackground(agentId, background)
    const ws = this.findWorkspaceByAgent(agentId)
    if (ws) {
      this.workspaces.updateAgent(ws.projectPath, agentId, { background })
    }
  }

  backgroundProcsList(agentId: string) { return this.meowAgent.backgroundProcsList(agentId) }
  /** Aborts first, so that no action in progress can take a window again. */
  async stopComputer(agentId: string): Promise<void> {
    const stopped = this.meowAgent.stopAndDrain(agentId)
    this.computer.releaseOwner(agentId)
    await stopped
  }

  monitorsList(agentId: string) { return this.meowAgent.monitorsList(agentId) }
  monitorsCancel(id: string): void { this.meowAgent.monitorsCancel(id) }
  subagentCancel(agentId: string, taskId: string): boolean {
    return this.meowAgent.cancelBackgroundSubagent(agentId, taskId)
  }
  subagentMessage(agentId: string, taskId: string, text: string): void {
    this.meowAgent.subagentMessage(agentId, taskId, text)
  }
  subagentQueueRemove(agentId: string, taskId: string, id: string): void {
    this.meowAgent.removeSubagentQueued(agentId, taskId, id)
  }
  listSubagents(agentId: string) { return this.meowAgent.listSubagents(agentId) }
  tasksHistory(agentId: string) { return this.meowAgent.listTasksHistory(agentId) }
  getSubagentTranscript(agentId: string, taskId: string) {
    return this.meowAgent.getSubagent(agentId, taskId) ?? null
  }
  killBackgroundProc(id: string): void { this.meowAgent.killBackgroundProc(id) }
  subscribeBackgroundProc(id: string) { return this.meowAgent.subscribeBackgroundProc(id) }
  unsubscribeBackgroundProc(id: string): void { this.meowAgent.unsubscribeBackgroundProc(id) }

  setAgentVariant(agentId: string, variant: string | null): void {
    this.meowAgent.setVariant(agentId, variant ?? undefined)
    const ws = this.findWorkspaceByAgent(agentId)
    if (ws) {
      const stored = this.meowAgent.getVariant(agentId)
      const updated = this.workspaces.updateAgent(ws.projectPath, agentId, { variant: stored })
      this.pushAgentConfig(updated, agentId)
    }
  }

  setAgentModel(agentId: string, model: ModelRef): void {
    this.meowAgent.setModel(agentId, model)
    const ws = this.findWorkspaceByAgent(agentId)
    if (ws) {
      const updated = this.workspaces.updateAgent(ws.projectPath, agentId, {
        model: `${model.provider}/${model.model}`,
        accountId: model.accountId
      })
      this.pushAgentConfig(updated, agentId)
    }
  }

  renameAgent(projectPath: string, agentId: string, name: string): void {
    // The IPC surface is public: a blank name would leave the session nameless in
    // the sidebar and pane headers, so reject it here rather than persist it.
    const trimmed = name.trim()
    if (!trimmed) return
    const updated = this.workspaces.updateAgent(projectPath, agentId, { name: trimmed })
    this.pushAgentConfig(updated, agentId)
  }

  /**
   * Copies a session into a new one, a child of the session it was forked from, with the same
   * model and mode. The source keeps running, and neither its files nor its undo history, tasks
   * or remote control are carried over.
   */
  async forkSession(agentId: string, throughMessageId?: string): Promise<ForkSessionResult> {
    const ws = this.findWorkspaceByAgent(agentId)
    const source = ws?.agents.find(a => a.id === agentId)
    if (!ws || !source) throw new Error(`Session not found: ${agentId}`)
    const updated = this.workspaces.addAgent(ws.projectPath, {
      name: forkName(source.name, ws.agents.map(a => a.name)),
      templateId: source.templateId,
      cwd: source.cwd,
      kind: 'native',
      ...(source.mode ? { mode: source.mode } : {}),
      ...(source.model ? { model: source.model } : {}),
      ...(source.accountId ? { accountId: source.accountId } : {}),
      ...(source.variant ? { variant: source.variant } : {}),
      parentAgentId: source.id
    })
    const agent = updated.agents[updated.agents.length - 1]
    try {
      if (!this.meowAgent.forkSession(agentId, agent.id, throughMessageId)) {
        throw new Error('[meow] There is nothing to fork at this point of the chat.')
      }
      await this.meowAgent.ensureAgent(agent)
    } catch (err) {
      this.meowAgent.removeAgent(agent.id)
      this.workspaces.removeAgent(ws.projectPath, agent.id)
      throw err
    }
    return { runtime: this.runtimeFor(updated), agentId: agent.id }
  }

  /**
   * Removes a session and every sub-session delegated from it, cleaning up the
   * agent runtime, terminals, browser tabs, delegation records and state.
   */
  async removeAgent(projectPath: string, agentId: string): Promise<void> {
    const descendants = this.workspaces.descendantIds(projectPath, agentId)
    for (const id of [agentId, ...descendants]) {
      this.meowAgent.removeAgent(id)
      await this.delegationService.handleAgentRemoved(id)
      await this.terminals.removeSession(id)
      this.embeddedBrowser.removeSession(id)
      this.computer.removeSession(id)
      this.browserRouter.forget(id)
      await this.pty.stop(id)
      this.workspaces.removeAgent(projectPath, id)
      this.clearState(id)
      this.alerts.clear(id)
      this.logs.remove(id)
    }
    this.remote.sessionsChanged()
  }

  respondPrompt(agentId: string, promptId: string, resp: PromptResponse): boolean {
    // Full control needs the screen back that the question took.
    if (this.computer.controls(agentId)) win?.minimize()
    return this.meowAgent.respondPrompt(agentId, promptId, resp)
  }

  async undoChat(agentId: string): Promise<boolean> {
    const undone = await this.meowAgent.undo(agentId)
    if (undone) this.remote.resync(agentId)
    return undone
  }

  redoChat(agentId: string): boolean {
    const redone = this.meowAgent.redo(agentId)
    if (redone) this.remote.resync(agentId)
    return redone
  }

  // Keep the renderer's AgentConfig (mode/variant/model) fresh after a change
  // so remounted chat panels don't revert to the pre-change values.
  private pushAgentConfig(ws: Workspace, agentId: string): void {
    const agent = ws.agents.find(a => a.id === agentId)
    if (agent) win?.webContents.send(Channels.EventAgentConfig, { agentId, config: agent })
    if (agent?.remote) this.remote.sessionsChanged()
  }

  resetActiveProject(): void {
    this.stopGitPoll()
    this.watcher?.stop()
    this.watcher = null
    this.meowAgent.stopAll()
    if (this.activeProject) this.artifacts.clear(this.activeProject)
    this.activeProject = null
    this.states.clear()
    this.alerts.clearAll()
  }
}

export const mainApp = new MainApp()

function patchConsole(systemLogger: SystemLogger): void {
  const hooks: Array<[keyof Console, LogLevel]> = [
    ['log', 'INFO'],
    ['info', 'INFO'],
    ['warn', 'WARN'],
    ['error', 'ERROR']
  ]
  const c = console as unknown as Record<string, (...args: unknown[]) => void>
  for (const [method, level] of hooks) {
    const original = c[method].bind(console)
    c[method] = (...args: unknown[]) => {
      original(...args)
      systemLogger.log(level, 'main', args.map(formatLogArg).join(' '))
    }
  }
}

patchConsole(mainApp.systemLogger)

process.on('uncaughtException', err => {
  mainApp.systemLogger.log('ERROR', 'main', `uncaughtException: ${err.stack ?? err.message}`)
  app.quit()
})

process.on('unhandledRejection', reason => {
  const msg = reason instanceof Error ? (reason.stack ?? reason.message) : safeJson(reason)
  mainApp.systemLogger.log('ERROR', 'main', `unhandledRejection: ${msg}`)
})

function createWindow(): void {
  // Prefer 1400x900, but never exceed the display's work area (which already
  // excludes the taskbar) so the window can't slip under it on smaller screens.
  const { width: areaW, height: areaH } = screen.getPrimaryDisplay().workAreaSize
  const width = Math.min(1400, Math.round(areaW * 0.9))
  const height = Math.min(900, Math.round(areaH * 0.9))
  win = new BrowserWindow({
    width,
    height,
    // The smallest layout tier (small): the window stops where the composer and title bar still fit.
    minWidth: 480,
    minHeight: 520,
    title: 'Meow Coding',
    backgroundColor: '#1e2227',
    ...getWindowChromeOptions(process.platform),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })
  if (process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternalUrl(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (isExternalUrl(url)) {
      event.preventDefault()
      void shell.openExternal(url)
    }
  })
  win.on('closed', () => {
    win = null
  })
  // Tabs outlive the window; re-add their views to the new contentView.
  reattachBrowserTabs()
  win.on('close', (event) => {
    // Closing the window hides it to the tray so agents keep running; real
    // quit only happens through tray Exit / Cmd+Q (isQuitting set by
    // before-quit). If no tray is available, keep the old close-to-quit.
    if (isQuitting || !tray) return
    event.preventDefault()
    tray.hideWindow()
  })
  win.on('maximize', () => win?.webContents.send(Channels.EventWindowMaximizedChange, { maximized: true }))
  win.on('unmaximize', () => win?.webContents.send(Channels.EventWindowMaximizedChange, { maximized: false }))
  // Crash/hang observability: a dead renderer paints the window background
  // (#1e2227 — near black) and freezes all interaction, which looks exactly
  // like a "black screen, must restart the app" fault. Log the renderer's
  // death reason/exit code and unresponsiveness so those episodes are
  // actionable instead of invisible. A dead renderer cannot log for itself,
  // so the main process must.
  win.webContents.on('render-process-gone', (_event, details) => {
    mainApp.systemLogger.log('ERROR', 'render', `render-process-gone: ${JSON.stringify(details)}`)
  })
  win.webContents.on('unresponsive', () => {
    mainApp.systemLogger.log('WARN', 'render', 'window unresponsive (main thread blocked)')
  })
  win.webContents.on('responsive', () => {
    mainApp.systemLogger.log('WARN', 'render', 'window responsive again')
  })
}

function isExternalUrl(url: string): boolean {
  return /^(https?|mailto):/i.test(url)
}

export function registerIpcHandlers(): void {
  ipcMain.handle(Channels.WorkspaceList, () => mainApp.workspaces.list())

  // Adding a project never creates a session: the UI opens it as a draft session
  // and the backend session is materialized by AgentAdd on the first prompt.
  ipcMain.handle(Channels.WorkspaceAdd, (_e, projectPath: string, name: string) => {
    const ws = mainApp.workspaces.add(projectPath, name)
    void mainApp.meowAgent.init(ws.agents)
    return mainApp.runtimeFor(ws)
  })

  ipcMain.handle(Channels.WorkspaceRemove, async (_e, projectPath: string) => {
    const ws = mainApp.workspaces.get(projectPath)
    if (ws) {
      for (const agent of ws.agents) {
        mainApp.meowAgent.removeAgent(agent.id)
        await mainApp.pty.stop(agent.id)
        mainApp.clearState(agent.id)
        mainApp.alerts.clear(agent.id)
        mainApp.logs.remove(agent.id)
      }
      await mainApp.delegationService.handleProjectRemoved(projectPath)
    }
    if (mainApp.isActiveProject(projectPath)) {
      mainApp.resetActiveProject()
    }
    mainApp.workspaces.remove(projectPath)
    mainApp.remote.sessionsChanged()
  })

  ipcMain.handle(Channels.WorkspaceReorder, (_e, projectPaths: string[]) => {
    return mainApp.workspaces.reorder(projectPaths)
  })

  ipcMain.handle(Channels.WorkspaceOpen, (_e, projectPath: string) =>
    mainApp.openWorkspace(projectPath))

  ipcMain.handle(Channels.WorkspaceActivate, (_e, projectPath: string) =>
    mainApp.activateWorkspace(projectPath))

  ipcMain.handle(Channels.ProjectOpenInEditor, (_e, projectPath: string) =>
    openInEditor(projectPath))

  ipcMain.handle(Channels.ProjectOpenFolder, async (_e, projectPath: string) => {
    const err = await shell.openPath(projectPath)
    if (err) console.error('[meow] open folder failed:', err)
  })
  ipcMain.handle(Channels.FileOpen, async (_e, payload: FileViewerPayload): Promise<FileOpenResult> => {
    const abs = path.resolve(payload.root, payload.path)
    try {
      const st = await stat(abs)
      if (!st.isFile()) throw new Error('not a file')
    } catch {
      new Notification({
        title: 'Meow Coding',
        body: t('[meow] File not found: {path}', { path: payload.path })
      }).show()
      return { kind: 'missing' }
    }
    // Images render in the panel; the other binaries keep the OS app.
    if (isImagePath(abs)) return { kind: 'viewer', path: abs, root: payload.root }
    const kind = isTextPath(abs)
    if (kind === false) {
      await openWithSystemApp(abs)
      return { kind: 'system' }
    }
    if (kind === true) {
      // The renderer docks the preview panel; no window is created here.
      return { kind: 'viewer', path: abs, root: payload.root }
    }
    // Unknown extension: probe content to decide text vs binary.
    try {
      await readFileContent(abs)
      return { kind: 'viewer', path: abs, root: payload.root }
    } catch {
      await openWithSystemApp(abs)
      return { kind: 'system' }
    }
  })
  ipcMain.handle(Channels.FileViewerGetContent, (_e, absPath: string) => readFileContent(absPath))
  ipcMain.handle(Channels.FileSaveContent, async (_e, absPath: string, content: string) => {
    try {
      await writeFile(absPath, content, 'utf-8')
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle(Channels.FileViewerOpenInEditor, (_e, absPath: string) => openInEditor(absPath))
  ipcMain.handle(Channels.FileViewerShowInFolder, (_e, absPath: string) => {
    shell.showItemInFolder(absPath)
  })
  ipcMain.handle(Channels.GitGetBranches, (_e, projectPath: string) => mainApp.gitSvc.getBranches(projectPath))
  ipcMain.handle(Channels.GitCreateBranch, (_e, projectPath: string, name: string, base: string) =>
    mainApp.gitSvc.createBranch(projectPath, name, base))
  ipcMain.handle(Channels.GitCheckout, (_e, projectPath: string, branch: string) =>
    mainApp.gitSvc.checkout(projectPath, branch))
  ipcMain.handle(Channels.GitStash, (_e, projectPath: string) => mainApp.gitSvc.stashPush(projectPath))
  ipcMain.handle(Channels.GitStashPop, (_e, projectPath: string) => mainApp.gitSvc.stashPop(projectPath))
  ipcMain.handle(Channels.GitDiscard, (_e, projectPath: string) => mainApp.gitSvc.discard(projectPath))
  ipcMain.handle(Channels.GitStatusDetail, (_e, projectPath: string) => mainApp.gitSvc.getStatusDetail(projectPath))
  ipcMain.handle(Channels.GitGetDiff, (_e, projectPath: string, file?: string, staged?: boolean) =>
    mainApp.gitSvc.getDiff(projectPath, file, staged))
  ipcMain.handle(Channels.GitGetCommits, (_e, projectPath: string, file?: string, count?: number) =>
    mainApp.gitSvc.getCommits(projectPath, file, count))
  ipcMain.handle(Channels.GitGetCommitDiff, (_e, projectPath: string, sha: string) =>
    mainApp.gitSvc.getCommitDiff(projectPath, sha))
  ipcMain.handle(Channels.GitCompareCommits, (_e, projectPath: string, a: string, b: string) =>
    mainApp.gitSvc.compareCommits(projectPath, a, b))
  ipcMain.handle(Channels.GitGetBlame, (_e, projectPath: string, file: string) =>
    mainApp.gitSvc.getBlame(projectPath, file))
  ipcMain.handle(Channels.GitGetFileHistory, (_e, projectPath: string, file: string) =>
    mainApp.gitSvc.getFileHistory(projectPath, file))
  ipcMain.handle(Channels.DirList, (_e, absPath: string) => mainApp.dirList(absPath))
  ipcMain.handle(Channels.FilesListDir, (_e, projectPath: string, absPath: string) =>
    mainApp.filesListDir(projectPath, absPath))
  ipcMain.handle(Channels.FilesSearch, (_e, projectPath: string, query: string) =>
    mainApp.filesSearch(projectPath, query))
  ipcMain.handle(Channels.FilesImage, (_e, absPath: string) => readImageDataUrl(absPath))
  ipcMain.handle(Channels.FilesOpenSystem, (_e, absPath: string) => mainApp.openFileWithSystem(absPath))
  ipcMain.handle(Channels.ArtifactsList, (_e, projectPath: string) =>
    mainApp.artifacts.list(projectPath))
  ipcMain.handle(Channels.ArtifactsClear, (_e, projectPath: string) => {
    mainApp.artifacts.clear(projectPath)
  })
  ipcMain.handle(Channels.SystemTerminalOpen, (_e, cwd: string) => openSystemTerminal(cwd))

  ipcMain.handle(Channels.AgentAdd, async (_e, projectPath: string, input: NewAgentInput) => {
    const ws = mainApp.workspaces.addAgent(projectPath, {
      name: input.name,
      templateId: 'meow',
      cwd: input.cwd,
      kind: 'native',
      model: input.model,
      accountId: input.accountId
    })
    const added = ws.agents[ws.agents.length - 1]
    mainApp.meowAgent.addAgent(added)
    return mainApp.runtimeFor(ws)
  })

  ipcMain.handle(Channels.AgentRemove, async (_e, projectPath: string, agentId: string) => {
    await mainApp.removeAgent(projectPath, agentId)
  })

  ipcMain.handle(Channels.AgentRename, (_e, projectPath: string, agentId: string, name: string) =>
    mainApp.renameAgent(projectPath, agentId, name))

  ipcMain.handle(Channels.AgentFork, (_e, agentId: string, throughMessageId?: string) =>
    mainApp.forkSession(agentId, throughMessageId))

  ipcMain.handle(Channels.AgentSetMode, (_e, agentId: string, mode: 'build' | 'plan') =>
    mainApp.setAgentMode(agentId, mode))
  ipcMain.handle(Channels.AgentSetVariant, (_e, agentId: string, variant: string | null) =>
    mainApp.setAgentVariant(agentId, variant))
  ipcMain.handle(Channels.AgentGetVariants, (_e, agentId: string) =>
    mainApp.meowAgent.getAvailableVariants(agentId))
  ipcMain.handle(Channels.AgentSetModel, (_e, agentId: string, model: ModelRef) =>
    mainApp.setAgentModel(agentId, model))
  ipcMain.handle(Channels.AgentGetModel, (_e, agentId: string) => mainApp.meowAgent.getAgentModel(agentId))
  ipcMain.handle(Channels.AgentGetContext, (_e, agentId: string) => mainApp.meowAgent.getContextInfo(agentId))
  ipcMain.handle(Channels.AgentSetBackground, (_e, agentId: string, background: boolean) =>
    mainApp.setAgentBackground(agentId, background))
  ipcMain.handle(Channels.BackgroundProcsList, (_e, agentId: string) => mainApp.backgroundProcsList(agentId))
  ipcMain.handle(Channels.ComputerStatus, (_e, agentId: string) => mainApp.computer.inUse(agentId))
  ipcMain.handle(Channels.ComputerAppsList, () => mainApp.computer.listApps())
  ipcMain.handle(Channels.ComputerStop, (_e, agentId: string) => mainApp.stopComputer(agentId))
  ipcMain.handle(Channels.MonitorsList, (_e, agentId: string) => mainApp.monitorsList(agentId))
  ipcMain.handle(Channels.MonitorsCancel, (_e, id: string) => mainApp.monitorsCancel(id))
  ipcMain.handle(Channels.SubagentCancel, (_e, agentId: string, taskId: string) =>
    mainApp.subagentCancel(agentId, taskId))
  ipcMain.handle(Channels.SubagentMessage, (_e, agentId: string, taskId: string, text: string) =>
    mainApp.subagentMessage(agentId, taskId, text))
  ipcMain.handle(Channels.SubagentQueueRemove, (_e, agentId: string, taskId: string, id: string) =>
    mainApp.subagentQueueRemove(agentId, taskId, id))
  ipcMain.handle(Channels.SubagentList, (_e, agentId: string) => mainApp.listSubagents(agentId))
  ipcMain.handle(Channels.TasksHistory, (_e, agentId: string) => mainApp.tasksHistory(agentId))
  ipcMain.handle(Channels.SubagentTranscript, (_e, agentId: string, taskId: string) =>
    mainApp.getSubagentTranscript(agentId, taskId))
  ipcMain.handle(Channels.BackgroundProcKill, (_e, id: string) => mainApp.killBackgroundProc(id))
  ipcMain.handle(Channels.BackgroundProcSubscribe, (_e, id: string) => mainApp.subscribeBackgroundProc(id))
  ipcMain.handle(Channels.BackgroundProcUnsubscribe, (_e, id: string) => mainApp.unsubscribeBackgroundProc(id))
  ipcMain.handle(Channels.FilesSuggest, (_e, agentId: string, prefix: string) =>
    mainApp.meowAgent.suggestFiles(agentId, prefix))
  ipcMain.handle(Channels.ProviderModels, () => mainApp.meowAgent.getProviderModels())
  ipcMain.handle(Channels.ProviderFetchModels, (_e, providerId: string) =>
    mainApp.meowAgent.fetchProviderModels(providerId))
  ipcMain.handle(Channels.ProviderTest, (_e, providerId: string, apiKey: string, baseUrl: string) =>
    mainApp.meowAgent.testProvider(providerId, apiKey, baseUrl))
  ipcMain.handle(Channels.ProviderUsage, (_e, providerId: string, force?: boolean) =>
    mainApp.meowAgent.getProviderUsage(providerId, force))
  ipcMain.handle(Channels.ProviderCatalog, () => mainApp.meowAgent.listProviderCatalog())
  ipcMain.handle(Channels.ProviderConnect, (_e, providerId: string, apiKey: string, baseUrl?: string, models?: string[], providerType?: string) =>
    mainApp.meowAgent.connectProvider(providerId, apiKey, baseUrl, models, providerType))
  ipcMain.handle(Channels.ProviderDisconnect, (_e, providerId: string) =>
    mainApp.meowAgent.disconnectProvider(providerId))

  const connectionBackend = process.env.MEOW_E2E_MOCK_CONNECTIONS === '1'
    ? new E2EConnectionFixtures()
    : mainApp.connections

  ipcMain.handle(Channels.ConnectionList, () => connectionBackend.listAccounts())
  ipcMain.handle(Channels.ConnectionConnectCodex, () => connectionBackend.connectCodex())
  ipcMain.handle(Channels.ConnectionDisconnect, (_e, accountId: string) => {
    if (typeof accountId !== 'string' || accountId === '') throw new Error('invalid account id')
    return connectionBackend.disconnect(accountId)
  })
  ipcMain.handle(Channels.ConnectionSetActive, (_e, accountId: string) => {
    if (typeof accountId !== 'string' || accountId === '') throw new Error('invalid account id')
    return connectionBackend.setActive(accountId)
  })
  ipcMain.handle(Channels.ConnectionGetModels, () => connectionBackend.getActiveCodexModels())

  ipcMain.handle(Channels.PickFolder, async () => {
    const result = await dialog.showOpenDialog(win!, { properties: ['openDirectory'] })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })
  ipcMain.handle(Channels.ScratchFolder, async () => {
    const dir = path.join(app.getPath('userData'), 'scratch')
    await mkdir(dir, { recursive: true })
    return dir
  })

  ipcMain.handle(Channels.PtyStart, (_e, agentId: string) => mainApp.startAgent(agentId))
  ipcMain.handle(Channels.PtyStop, (_e, agentId: string) => mainApp.stopAgent(agentId))
  ipcMain.handle(Channels.PtyRestart, (_e, agentId: string) => mainApp.restartAgent(agentId))
  ipcMain.handle(Channels.PtyInject, (_e, agentId: string, text: string) => {
    mainApp.pty.write(agentId, text + '\n')
  })
  ipcMain.handle(Channels.LogPath, (_e, agentId: string) => mainApp.logs.pathFor(agentId))
  ipcMain.handle(Channels.LogOpen, (_e, agentId: string) => {
    void shell.openPath(mainApp.logs.pathFor(agentId))
  })
  ipcMain.handle(Channels.SystemLog, (_e, level: LogLevel, message: string) => {
    mainApp.systemLogger.log(level, 'render', message)
  })
  ipcMain.handle(Channels.ChatSend, (_e, agentId: string, text: string, images?: ImageAttachment[]) =>
    mainApp.meowAgent.send(agentId, text, images))
  ipcMain.handle(Channels.ChatSaveAttachment, async (_e, name: string, data: Uint8Array) => {
    const safe = path.basename(String(name || 'attachment')).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_') || 'attachment'
    const dir = path.join(app.getPath('userData'), 'attachments', randomUUID())
    await mkdir(dir, { recursive: true })
    const file = path.join(dir, safe)
    await writeFile(file, Buffer.from(data))
    return file
  })
  ipcMain.handle(Channels.ChatStop, (_e, agentId: string) => mainApp.meowAgent.stopAndDrain(agentId))
  ipcMain.handle(Channels.ChatRunCommand, (_e, agentId: string, name: string, args: string, images?: ImageAttachment[]) =>
    mainApp.meowAgent.runCommand(agentId, name, args, images))
  ipcMain.handle(Channels.ChatUndo, (_e, agentId: string) => mainApp.undoChat(agentId))
  ipcMain.handle(Channels.ChatRedo, (_e, agentId: string) => mainApp.redoChat(agentId))
  ipcMain.handle(Channels.ChatRetry, (_e, agentId: string, errorId: string) =>
    mainApp.meowAgent.retryTurn(agentId, errorId))
  ipcMain.handle(Channels.ChatListMessages, (_e, agentId: string) => mainApp.meowAgent.listMessages(agentId))
  ipcMain.handle(Channels.ChatListTranscript, (_e, agentId: string, opts?: TranscriptWindowOpts) =>
    mainApp.meowAgent.listTranscriptWindow(agentId, opts))
  ipcMain.handle(Channels.ChatGetTodos, (_e, agentId: string) => mainApp.meowAgent.getTodos(agentId))
  ipcMain.handle(Channels.ChatIsRunning, (_e, agentId: string) => mainApp.meowAgent.isRunning(agentId))
  ipcMain.handle(Channels.ChatGetPendingPrompt, (_e, agentId: string) => mainApp.meowAgent.getPendingPrompt(agentId))
  ipcMain.handle(Channels.ChatRespondPrompt, (_e, agentId: string, promptId: string, resp: PromptResponse) => {
    mainApp.respondPrompt(agentId, promptId, resp)
  })
  ipcMain.handle(Channels.PromptStatesList, () => {
    const byProject = new Map<string, string[]>()
    for (const { agentId } of mainApp.meowAgent.listPendingPrompts()) {
      const ws = mainApp.findWorkspaceByAgent(agentId)
      if (!ws) continue
      const arr = byProject.get(ws.projectPath) ?? []
      arr.push(agentId)
      byProject.set(ws.projectPath, arr)
    }
    return [...byProject.entries()].map(([projectPath, agentIds]) => ({ projectPath, agentIds }))
  })
  ipcMain.handle(Channels.ChatQueueRemove, (_e, agentId: string, id: string) =>
    mainApp.meowAgent.removeQueued(agentId, id))
  ipcMain.handle(Channels.ChatQueueEdit, (_e, agentId: string, id: string, text: string) =>
    mainApp.meowAgent.editQueued(agentId, id, text))
  ipcMain.handle(Channels.ChatQueueSendNow, (_e, agentId: string, id: string) =>
    mainApp.meowAgent.sendQueuedNow(agentId, id))
  ipcMain.handle(Channels.SettingsGet, () => mainApp.meowAgent.getSettings())
  ipcMain.handle(Channels.SettingsSave, async (_e, settings: MeowSettings) => {
    const saved = await mainApp.meowAgent.saveSettings(settings)
    setMainLanguage(saved.language)
    tray?.refreshMenu()
    return saved
  })
  ipcMain.handle(Channels.McpStatus, () => mainApp.meowAgent.getMcpStatus())
  ipcMain.handle(Channels.McpReconnect, async () => mainApp.meowAgent.reconnectMcp())
  ipcMain.handle(Channels.CommandList, (_e, projectPath: string) => mainApp.meowAgent.listCommands(projectPath))
  ipcMain.handle(Channels.CommandSave, (_e, command: Command) => mainApp.meowAgent.saveCommand(command))
  ipcMain.handle(Channels.CommandRemove, (_e, name: string) => mainApp.meowAgent.removeCommand(name))
  ipcMain.handle(Channels.StatsGet, () => mainApp.meowAgent.getStats())
  ipcMain.handle(Channels.AppQuit, () => app.quit())
  ipcMain.handle(Channels.AppVersion, () => app.getVersion())
  ipcMain.handle(Channels.UpdaterCheck, () => mainApp.checkForUpdates())
  ipcMain.handle(Channels.UpdaterInstall, () => mainApp.installUpdate())
  ipcMain.handle(Channels.UpdaterCancelInstall, () => mainApp.cancelUpdateInstall())
  ipcMain.handle(Channels.UpdaterGetStatus, () => mainApp.getUpdaterStatus())
  ipcMain.handle(Channels.WindowMinimize, e => BrowserWindow.fromWebContents(e.sender)?.minimize())
  ipcMain.handle(Channels.WindowToggleMaximize, e => {
    const w = BrowserWindow.fromWebContents(e.sender)
    if (!w) return
    if (w.isMaximized()) w.unmaximize()
    else w.maximize()
  })
  ipcMain.handle(Channels.WindowClose, e => BrowserWindow.fromWebContents(e.sender)?.close())
  ipcMain.handle(Channels.WindowIsMaximized, e => BrowserWindow.fromWebContents(e.sender)?.isMaximized() ?? false)
  ipcMain.handle(Channels.WindowSetTheme, (e, theme: AppTheme) => applyTitleBarTheme(BrowserWindow.fromWebContents(e.sender), theme))
  ipcMain.handle(Channels.WindowSetTitleBarHeight, (e, height: number) => applyTitleBarHeight(BrowserWindow.fromWebContents(e.sender), height))
  ipcMain.handle(Channels.BrowserGetStatus, () => mainApp.browserBridge.getStatus())
  ipcMain.handle(Channels.BrowserApproveExtension, (_e, extensionId: string) => mainApp.browserBridge.approveExtension(extensionId))
  ipcMain.handle(Channels.BrowserDenyExtension, (_e, extensionId: string) => mainApp.browserBridge.denyExtension(extensionId))
  ipcMain.handle(Channels.BrowserRevokeExtension, (_e, extensionId: string) => mainApp.browserBridge.revokeExtension(extensionId))
  ipcMain.handle(Channels.BrowserGetTrustedExtensions, () => mainApp.browserBridge.getTrustedExtensions())
  ipcMain.handle(Channels.BrowserOpenInstallGuide, () => mainApp.browserLauncher.showInstallGuide())
  ipcMain.handle(Channels.BrowserOpenExtensionFolder, () => mainApp.browserLauncher.openExtensionFolder())
  ipcMain.handle(Channels.BrowserOpenChromeExtensions, () => mainApp.browserLauncher.openChrome())
  ipcMain.handle(Channels.BrowserGetConsoleLogs, (_e, limit?: number) => mainApp.browserBridge.getConsoleLogs(limit))
  ipcMain.handle(Channels.BrowserGetNetworkLogs, (_e, limit?: number) => mainApp.browserBridge.getNetworkLogs(limit))
  ipcMain.handle(Channels.BrowserTabsList, (_e, agentId: string) => mainApp.embeddedBrowser.listTabs(agentId))
  ipcMain.handle(Channels.BrowserTabCreate, (_e, agentId: string, url?: string) =>
    mainApp.embeddedBrowser.createUserTab(agentId, url))
  ipcMain.handle(Channels.BrowserTabClose, (_e, tabId: number) => mainApp.embeddedBrowser.closeTabFromUser(tabId))
  ipcMain.handle(Channels.BrowserTabActivate, (_e, agentId: string, tabId: number) =>
    mainApp.embeddedBrowser.activateTab(agentId, tabId))
  ipcMain.handle(Channels.BrowserTabNavigate, (_e, tabId: number, url: string) =>
    mainApp.embeddedBrowser.navigateFromUser(tabId, url))
  ipcMain.handle(Channels.BrowserTabHistory, (_e, tabId: number, action: 'back' | 'forward' | 'reload' | 'stop') =>
    mainApp.embeddedBrowser.historyFromUser(tabId, action))
  ipcMain.handle(Channels.BrowserTabLogs, (_e, tabId: number, kind: 'console' | 'network', limit?: number) =>
    mainApp.embeddedBrowser.logsFromUser(tabId, kind, limit))
  ipcMain.handle(Channels.BrowserTakeOver, (_e, tabId: number) => mainApp.embeddedBrowser.takeOver(tabId))
  ipcMain.handle(Channels.BrowserHandBack, (_e, tabId: number) => mainApp.embeddedBrowser.handBack(tabId))
  ipcMain.handle(Channels.BrowserPanelAttach, (_e, agentId: string, bounds: { x: number; y: number; width: number; height: number }, startHidden?: boolean) =>
    mainApp.embeddedBrowser.attach(agentId, bounds, startHidden === true))
  ipcMain.handle(Channels.BrowserPanelDetach, () => mainApp.embeddedBrowser.detach())
  ipcMain.handle(Channels.BrowserPanelSetBounds, (_e, bounds: { x: number; y: number; width: number; height: number }) =>
    mainApp.embeddedBrowser.setBounds(bounds))
  ipcMain.handle(Channels.BrowserPanelFreeze, () => mainApp.embeddedBrowser.freeze())
  ipcMain.handle(Channels.BrowserPanelHide, () => mainApp.embeddedBrowser.hide())
  ipcMain.handle(Channels.BrowserPanelHideFrozen, (_e, generation: number) =>
    mainApp.embeddedBrowser.hideFrozen(generation))
  ipcMain.handle(Channels.BrowserPanelUnfreeze, () => mainApp.embeddedBrowser.unfreeze())
  ipcMain.handle(Channels.BrowserClearData, () => mainApp.embeddedBrowser.clearData())
  ipcMain.handle(Channels.BrowserOpenExternal, (_e, url: string) => {
    if (!/^https?:\/\//i.test(url)) throw new Error(`invalid url: ${url} (http and https only)`)
    return shell.openExternal(url)
  })
  ipcMain.handle(Channels.ExternalApiGetStatus, () => mainApp.externalApi.getStatus())
  ipcMain.handle(Channels.ExternalApiSetEnabled, (_e, enabled: boolean) => mainApp.externalApi.setEnabled(enabled))
  ipcMain.handle(Channels.ExternalApiRegenerateToken, () => mainApp.externalApi.regenerateToken())
  ipcMain.handle(Channels.ExternalApiInstallClaudeSkill, () => mainApp.externalApi.installClaudeSkill())
  ipcMain.handle(Channels.ExternalApiCopyToken, () => clipboard.writeText(mainApp.externalApi.getToken()))

  ipcMain.handle(Channels.RemoteGetStatus, () => mainApp.remote.status())
  ipcMain.handle(Channels.RemoteLinkStart, (_e, server: string) => mainApp.remote.linkStart(String(server)))
  ipcMain.handle(Channels.RemoteLinkConfirm, (_e, accept: boolean) => mainApp.remote.linkConfirm(accept === true))
  ipcMain.handle(Channels.RemoteLinkCancel, () => mainApp.remote.linkCancel())
  ipcMain.handle(Channels.RemoteUnlink, () => mainApp.remote.unlink())
  ipcMain.handle(Channels.RemoteReconnect, () => mainApp.remote.reconnect())
  ipcMain.handle(Channels.RemoteSetSession, (_e, agentId: string, on: boolean) => mainApp.remote.setSession(agentId, on === true))
  ipcMain.handle(Channels.RemoteStopAll, () => mainApp.remote.stopAll())
  ipcMain.handle(Channels.RemoteSessionInfo, (_e, agentId: string) => mainApp.remote.sessionInfo(agentId))

  ipcMain.handle(Channels.TerminalList, (_e, agentId: string) => mainApp.terminals.list(agentId))
  ipcMain.handle(Channels.TerminalCreate, (_e, agentId: string, opts?: TerminalCreateOptions) => {
    const ws = mainApp.findWorkspaceByAgent(agentId)
    if (!ws) throw new Error('[meow] Unknown session: ' + agentId)
    const agent = ws.agents.find(a => a.id === agentId)
    const defaultCwd = agent?.cwd || ws.projectPath
    return mainApp.terminals.create(agentId, defaultCwd, opts)
  })
  ipcMain.handle(Channels.TerminalAttach, (_e, id: string) => mainApp.terminals.attach(id))
  ipcMain.handle(Channels.TerminalDetach, (_e, id: string) => mainApp.terminals.detach(id))
  ipcMain.handle(Channels.TerminalWrite, (_e, id: string, data: string) => mainApp.terminals.write(id, data))
  ipcMain.handle(Channels.TerminalResize, (_e, id: string, cols: number, rows: number) =>
    mainApp.terminals.resize(id, cols, rows))
  ipcMain.handle(Channels.TerminalRename, (_e, id: string, userTitle: string | null) =>
    mainApp.terminals.rename(id, userTitle))
  ipcMain.handle(Channels.TerminalRestart, (_e, id: string) => mainApp.terminals.restart(id))
  ipcMain.handle(Channels.TerminalKill, (_e, id: string) => mainApp.terminals.kill(id))

  registerCliAgentsIpc({ ipcMain, cli: mainApp.antigravity })
}

/**
 * Opens the database. On failure the app must stop rather than start with an
 * empty history the user would take for lost data.
 */
function openStorage(): boolean {
  const userData = app.getPath('userData')
  try {
    setMainLanguage(loadMeowConfig(path.join(userData, 'meow.json')).language)
  } catch { /* the messages below fall back to English */ }
  try {
    const { recovered } = mainApp.db.open()
    const log = (message: string): void => mainApp.systemLogger.log('WARN', 'main', message)
    importSessions(mainApp.db, userData, log)
    importSnapshots(mainApp.db, userData, log)
    importDelegations(mainApp.db, userData, log)
    if (recovered) {
      mainApp.systemLogger.log('ERROR', 'main', `database was corrupt; parked it next to ${mainApp.db.file} and started a new one`)
      dialog.showErrorBox(
        t('Meow Coding database was damaged'),
        t('A new database was created. Data from before the database was introduced has been imported again; newer changes may be missing. The damaged file was kept next to {path}.', { path: mainApp.db.file })
      )
    }
    return true
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    mainApp.systemLogger.log('ERROR', 'main', `database open failed: ${reason}`)
    dialog.showErrorBox(
      t('Meow Coding cannot open its database'),
      t('The app will close and your data was not changed.\n\nFile: {path}\nReason: {reason}', { path: mainApp.db.file, reason })
    )
    app.exit(1)
    return false
  }
}

app.whenReady().then(async () => {
  if (!gotTheLock) return // secondary instance — already quitting
  // Storage first: starting the delegation service below already reads sessions.
  // v0.37 model switch: one-time reset to a single native session per project.
  // Runs before any workspace activation (which is what first loads the session
  // store), so deleting the file cannot be undone by a debounced in-memory flush.
  const resetFlag = path.join(app.getPath('userData'), '.sessions-model-reset')
  try {
    const didReset = resetToSingleSession(mainApp.workspaces, {
      alreadyDone: existsSync(resetFlag),
      clearSessions: () => rmSync(path.join(app.getPath('userData'), 'sessions.json'), { force: true })
    })
    if (didReset) writeFileSync(resetFlag, String(Date.now()))
  } catch (err) {
    // Never fatal: a locked or read-only userData (or a full disk) must not reject
    // the ready chain — that would skip registerIpcHandlers/createWindow and launch
    // to nothing. The flag is written only after the reset succeeds, so this
    // degrades to "skipped this launch" and retries on the next one.
    mainApp.systemLogger.log('ERROR', 'main', `sessions model reset failed: ${err instanceof Error ? err.message : String(err)}`)
  }
  // After the v0.37 reset above, so the import cannot bring back a sessions.json
  // that the reset is about to delete.
  if (!openStorage()) return
  registerMediaProtocol()
  hardenBrowserPartition({ controlOf: id => mainApp.embeddedBrowser.controlOf(id) })
  // A handoff in a session the user is not looking at still needs their attention.
  mainApp.embeddedBrowser.onHandoffRequest((agentId, _tabId, reason) => {
    mainApp.meowAgent.notifyInputNeeded(agentId, reason)
  })
  mainApp.embeddedBrowser.onTabsChanged((agentId, tabs, activeTabId) => {
    win?.webContents.send(Channels.EventBrowserTabsChanged, { agentId, tabs, activeTabId })
  })
  mainApp.embeddedBrowser.onPanelRequest((agentId) => {
    win?.webContents.send(Channels.EventBrowserPanelRequest, { agentId })
  })
  // Nobody sees the border then, and Windows takes no input.
  powerMonitor.on('lock-screen', () => mainApp.computer.endFullControl())
  mainApp.systemLogger.prune(7)
  mainApp.meowAgent.truncationCleanup()
  mainApp.meowAgent.purgeStaleSubagents()
  mainApp.meowAgent.purgeStaleTaskHistory()
  await mainApp.browserBridge.start().catch(err => {
    console.error('[meow] browser bridge start failed:', err)
  })
  mainApp.browserBridge.onStatusChange(info => {
    win?.webContents.send(Channels.EventBrowserStatus, info)
  })
  await mainApp.connections.init().catch(err => {
    console.error('[meow] connections init failed:', err)
  })
  // Best-effort: a locked or read-only userData must not reject the ready chain —
  // that would skip registerIpcHandlers/createWindow and launch to nothing. Losing
  // the delegation records for one launch is recoverable; a dead window is not.
  // try/catch, not .catch(): load() reads the file synchronously, so a bad path
  // throws before any promise exists.
  try {
    await mainApp.delegations.load()
  } catch (err) {
    mainApp.systemLogger.log('ERROR', 'main', `delegations load failed: ${err instanceof Error ? err.message : String(err)}`)
  }
  const delegationsStarted = mainApp.delegationService.start()
  void mainApp.externalApi.start()
    .catch(err => console.error('[meow] external API:', err))
    .then(() => delegationsStarted)
    .then(() => mainApp.externalFacade.resumeQueued())
    .catch(err => console.error('[meow] external API resume:', err))
  const extSource = app.isPackaged
    ? path.join(process.resourcesPath, 'browser-extension')
    : path.join(app.getAppPath(), 'out', 'browser-extension')
  try {
    ensureExtensionInstalled(extSource, path.join(app.getPath('userData'), 'browser-extension'))
  } catch (err) {
    // Best-effort asset sync, same reasoning as the migrations below: a locked or
    // read-only userData must not reject the ready chain. The extension simply
    // stays at its previous copy and is re-synced on the next launch.
    mainApp.systemLogger.log('ERROR', 'main', `extension install failed: ${err instanceof Error ? err.message : String(err)}`)
  }
  // One-time switch to unlimited step budgets: older builds wrote the old default
  // caps into meow.json on every settings save, so a new default alone would not
  // reach those users. Same flag-after-success pattern as the reset above.
  const stepsFlag = path.join(app.getPath('userData'), '.max-steps-unlimited')
  if (!existsSync(stepsFlag)) {
    try {
      migrateUnlimitedSteps(path.join(app.getPath('userData'), 'meow.json'))
      writeFileSync(stepsFlag, String(Date.now()))
    } catch (err) {
      mainApp.systemLogger.log('ERROR', 'main', `max steps migration failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  registerIpcHandlers()
  createWindow()
  // The tray menu is main-process chrome; it follows the same meow.json
  // `language` the renderer uses (the SettingsSave handler re-applies it).
  setMainLanguage(loadMeowConfig(path.join(app.getPath('userData'), 'meow.json')).language)
  tray = TrayManager.create({
    userDataDir: app.getPath('userData'),
    getWindow: () => win,
    onQuit: () => app.quit()
  })
  try {
    mainApp.remote.start()
  } catch (err) {
    mainApp.systemLogger.log('ERROR', 'main', `remote control start failed: ${err instanceof Error ? err.message : String(err)}`)
  }
  powerMonitor.on('resume', () => mainApp.remote.resumed())
  mainApp.startUpdatePolling()
  app.on('activate', () => {
    const w = BrowserWindow.getAllWindows()[0]
    if (!w) {
      createWindow()
      return
    }
    if (w.isMinimized()) w.restore()
    w.show()
    w.focus()
  })
})

let cleaningUp = false
app.on('before-quit', (event) => {
  if (cleaningUp) return
  event.preventDefault()
  cleaningUp = true
  isQuitting = true
  try {
    mainApp.terminals.flush()
  } catch {}
  mainApp.stopGitPoll()
  mainApp.remote.close()
  mainApp.delegationService.suspend()
  void mainApp.externalApi.stop()
  void mainApp.delegationService.flush().then(() => {
    return mainApp.meowAgent.dispose()
  }).then(() => {
    return mainApp.computer.dispose()
  }).then(() => {
    return mainApp.connections.dispose()
  }).then(() => {
    return mainApp.browserBridge.close()
  }).then(() => {
    mainApp.embeddedBrowser.closeAll()
  }).then(() => {
    tray?.dispose()
    tray = null
    Promise.allSettled([mainApp.terminals.stopAll(), mainApp.pty.stopAll(), mainApp.antigravity.cancelAll()])
      .finally(() => {
        mainApp.db.close()
        app.exit(0)
      })
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
