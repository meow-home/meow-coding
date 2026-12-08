import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { BrowserInstallGuideEvent } from '@shared/ipc'
import type { BrowserStatusInfo, BrowserTabInfo } from '@shared/browser-types'
import type {
  AgentConfig, AgentState, ArtifactEntry, ImageAttachment, TerminalInfo, UpdaterStatusEvent, WorkspaceRuntime, WorkspaceSummary
} from '@shared/types'
import { DRAFT_SESSION_ID } from '@shared/types'
import Sidebar from './components/Sidebar'
import SessionPanes from './components/SessionPanes'
import EmptyState from './components/EmptyState'
import StatusBar from './components/StatusBar'
import TitleBar from './components/TitleBar'
import SessionTitle from './components/SessionTitle'
import PanelToolbar from './components/PanelToolbar'
import FilesOverlay from './components/files/FilesOverlay'
import PreviewPanel from './components/preview/PreviewPanel'
import { onPreviewOpen } from './components/preview/open-preview'
import { EMPTY_OPEN_TABS, activateTab, closeTabs, openTab, type OpenTabsState } from './components/files/open-tabs'
import { baseName } from './components/files/file-path'
import TasksPanel, { type TasksPanelSession } from './components/processes/TasksPanel'
import SubagentOverlay, { type SubagentOverlayItem } from './components/chat/SubagentOverlay'
import WorkspacePane from './components/pane/WorkspacePane'
import { EMPTY_PANE, closeTabs as closePaneTabsState, openTab as openPaneTabState, reconcile, setOpen as setPaneOpen, tabKey, type OpenTabOptions, type PaneState, type PaneTabInput } from './components/pane/pane-tabs'
import type { PaneNewKind } from './components/pane/PaneTabStrip'
import { pickTerminalForCommand } from './components/terminal/terminal-routing'
import { toTerminalInput } from './components/chat/commandBlocks'
import GitPanel from './components/git/GitPanel'
import SettingsDialog, { type TabId } from './components/settings/SettingsDialog'
import BrowserDialog from './components/BrowserDialog'
import ConfirmDialog from './components/ConfirmDialog'
import InstallGuideDialog from './components/InstallGuideDialog'
import UpdateDialog from './components/UpdateDialog'
import UpdateToast from './components/UpdateToast'
import { beginOcclusion, endOcclusion, overlapsBrowserViewport, useBrowserOcclusion } from './components/common/useBrowserOcclusion'
import BaseModal from './components/common/BaseModal'
import { evenRowFractions, placementStyle, rightPanelsLayout, rightPanelsRowSplits } from './right-panels-layout'
import { isLastSession } from './session-guard'

export interface PaneModel {
  agent: AgentConfig
  state: AgentState
}

function idleState(agentId: string): AgentState {
  return { agentId, status: 'idle', exitCode: null, lastOutputAt: null, alert: 'normal' }
}

function draftPaneModel(projectPath: string): PaneModel {
  return {
    agent: {
      id: DRAFT_SESSION_ID,
      name: 'New session',
      templateId: 'meow',
      cwd: projectPath,
      kind: 'native'
    },
    state: idleState(DRAFT_SESSION_ID)
  }
}

// Upper bound on how many projects stay mounted as keep-alives.
export const MAX_KEEP_ALIVE = 5

// Which panels a project folder shows. Panels are per project, not global: the
// session-scoped ones remember the session they were opened for, so switching
// to another folder shows that folder's panels instead of the previous ones.
type SessionPanelKey = 'tasks'

interface ProjectPanels {
  files: boolean
  git: boolean
}

const CLOSED_PANELS: ProjectPanels = {
  files: false,
  git: false
}

interface SessionPanels {
  tasks: boolean
  subagentsHidden: boolean
}

const CLOSED_SESSION_PANELS: SessionPanels = {
  tasks: false,
  subagentsHidden: false
}

// The chat keeps at least this much room when the right-side column opens or is
// dragged wider. `--panels-chat-min` owns the value (the container's max-width uses
// it too), so the drag clamp and the layout can never disagree.
function chatMinWidthPx(): number {
  const root = getComputedStyle(document.documentElement)
  const rem = parseFloat(root.fontSize) || 12
  const minRem = parseFloat(root.getPropertyValue('--panels-chat-min'))
  return (Number.isFinite(minRem) ? minRem : 30) * rem
}

// One project's pane shell. Kept-alive projects are mounted but hidden via
// `.workspace-hidden`; the app toggles which one is visible by swapping the
// `workspace-active` wrapper, so hidden ChatPanels keep streaming events.
function WorkspaceView({
  runtime, backgrounds, activeSessionByPath, onActiveChange, onSendDraftMessage, onToggleTerminal, onTogglePane, onToggleBrowser, onRunCommand, onOpenSubagent,
  onOpenTasks, onOpenGit, projects, onSelectProject, onChooseFolder, onStartFromScratch
}: {
  runtime: WorkspaceRuntime
  backgrounds: Record<string, boolean>
  activeSessionByPath: Record<string, string>
  onActiveChange: (path: string, id: string) => void
  onSendDraftMessage: (path: string, text: string, images?: ImageAttachment[]) => void
  onToggleTerminal: (id: string) => void
  onTogglePane: () => void
  onToggleBrowser: (id: string) => void
  onRunCommand: (id: string, command: string) => void
  onOpenSubagent: (item: SubagentOverlayItem) => void
  onOpenTasks: (id: string, monitorId?: string) => void
  onOpenGit: (path: string) => void
  projects: { path: string; name: string; scratch?: boolean }[]
  onSelectProject: (path: string) => void
  onChooseFolder: () => void
  onStartFromScratch: () => void
}) {
  const draftPane: PaneModel = useMemo(
    () => draftPaneModel(runtime.workspace.projectPath),
    [runtime.workspace.projectPath]
  )

  const panes: PaneModel[] = useMemo(() => {
    const realPanes: PaneModel[] = runtime.workspace.agents.map(agent => ({
      agent,
      state: runtime.agents.find(s => s.agentId === agent.id) ?? idleState(agent.id)
    }))
    const active = activeSessionByPath[runtime.workspace.projectPath]
    if (realPanes.length === 0 || active === DRAFT_SESSION_ID) {
      return [...realPanes, draftPane]
    }
    return realPanes
  }, [runtime, activeSessionByPath, draftPane])

  const activeId = useMemo(() => {
    const remembered = activeSessionByPath[runtime.workspace.projectPath]
    if (remembered === DRAFT_SESSION_ID || panes.length === 0) {
      return DRAFT_SESSION_ID
    }
    return remembered && panes.some(p => p.agent.id === remembered) ? remembered : (panes[0]?.agent.id ?? DRAFT_SESSION_ID)
  }, [panes, runtime.workspace.projectPath, activeSessionByPath])

  return (
    <>
      <SessionPanes
        panes={panes}
        activeId={activeId}
        onActiveChange={id => onActiveChange(runtime.workspace.projectPath, id)}
        backgrounds={backgrounds}
        gitBranch={runtime.git?.branch ?? null}
        onSendDraftMessage={textAndImages => onSendDraftMessage(runtime.workspace.projectPath, textAndImages.text, textAndImages.images)}
        onToggleTerminal={onToggleTerminal}
        onTogglePane={onTogglePane}
        onToggleBrowser={onToggleBrowser}
        onRunCommand={onRunCommand}
        onOpenSubagent={onOpenSubagent}
        onOpenTasks={onOpenTasks}
        onOpenGit={onOpenGit}
        projects={projects}
        onSelectProject={onSelectProject}
        onChooseFolder={onChooseFolder}
        onStartFromScratch={onStartFromScratch}
      />
    </>
  )
}

export default function App() {
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([])
  const [showSettings, setShowSettings] = useState(false)
  const [settingsTab, setSettingsTab] = useState<TabId>('providers')
  // Every loaded project's workspace stays mounted (hidden via CSS display:none)
  // so switching back is instant and hidden agents keep streaming into their feed.
  const [runtimes, setRuntimesState] = useState<Record<string, WorkspaceRuntime>>({})
  const [activePath, setActivePathState] = useState<string | null>(null)
  const [activeSessionByPath, setActiveSessionByPath] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem('meow.activeSessionByPath')
      return raw ? JSON.parse(raw) as Record<string, string> : {}
    } catch {
      return {}
    }
  })
  const activeSessionId = activePath ? (activeSessionByPath[activePath] ?? DRAFT_SESSION_ID) : DRAFT_SESSION_ID
  // Files opened from a conversation: one tab set per session, like the terminal
  // and browser panels. A draft is keyed by its cwd so two projects' drafts never
  // share tabs (DRAFT_SESSION_ID is a single constant).
  const activePreviewKey = activePath
    ? (activeSessionId === DRAFT_SESSION_ID ? `draft:${activePath}` : activeSessionId)
    : null
  const activePaneKeyRef = useRef<string | null>(null)
  activePaneKeyRef.current = activePreviewKey
  const [previewTabsBySession, setPreviewTabsBySession] = useState<Record<string, OpenTabsState>>({})
  const [previewOpenBySession, setPreviewOpenBySession] = useState<Record<string, boolean>>({})
  const [previewFull, setPreviewFull] = useState(false)
  // Most recently used at the head; bounds keep-alive memory (LRU eviction).
  const [keepAliveOrder, setKeepAliveOrderState] = useState<string[]>([])
  // Refs mirror the state so stable mount-once subscriptions and callbacks never
  // read a stale value (state updates run at commit, refs update synchronously).
  const runtimesRef = useRef<Record<string, WorkspaceRuntime>>({})
  const orderRef = useRef<string[]>([])
  const activePathRef = useRef<string | null>(null)
  // agentIds with a turn in flight — eviction skips projects owning any of these.
  const runningAgentsRef = useRef<Set<string>>(new Set())
  // The project a session belongs to; a session can only open panels of its own project.
  const projectOfSession = useCallback((agentId: string): string | null => {
    for (const [path, rt] of Object.entries(runtimesRef.current)) {
      if (rt.workspace.agents.some(a => a.id === agentId)) return path
    }
    return activePathRef.current
  }, [])
  const [backgrounds, setBackgrounds] = useState<Record<string, boolean>>({})
  const [browser, setBrowser] = useState<BrowserStatusInfo | null>(null)
  const [browserDialogOpen, setBrowserDialogOpen] = useState(false)
  const [browserBackend, setBrowserBackend] = useState<'builtin' | 'chrome'>('builtin')
  const refreshBrowserBackend = useCallback(async () => {
    try {
      const settings = await window.api.getSettings()
      setBrowserBackend(settings.browser?.backend ?? 'builtin')
    } catch {
      // Keep the last known backend.
    }
  }, [])
  useEffect(() => {
    void refreshBrowserBackend()
  }, [refreshBrowserBackend])
  const [installGuide, setInstallGuide] = useState<BrowserInstallGuideEvent | null>(null)
  const [updateStatus, setUpdateStatus] = useState<UpdaterStatusEvent | null>(null)
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false)
  const [updateChecking, setUpdateChecking] = useState(false)
  const [upToDateOpen, setUpToDateOpen] = useState(false)
  // Version of the update announced by the bottom-right toast; cleared when the
  // user dismisses it or opens the dialog.
  const [updateToast, setUpdateToast] = useState<string | null>(null)
  const manualCheckRef = useRef(false)
  const updateDialogOpenRef = useRef(false)
  const dismissedUpdateRef = useRef<string | null>(null)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem('meow.sidebar.collapsed') === '1')
  const [sidebarHovered, setSidebarHovered] = useState(false)
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const suppressHoverRef = useRef(false)

  useEffect(() => {
    updateDialogOpenRef.current = updateDialogOpen
    if (updateDialogOpen) setUpdateToast(null)
  }, [updateDialogOpen])

  const handleMouseEnterBrand = useCallback(() => {
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current)
    if (suppressHoverRef.current) return
    setSidebarHovered(true)
  }, [])

  const handleMouseLeaveBrand = useCallback(() => {
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current)
    suppressHoverRef.current = false
    hoverTimerRef.current = setTimeout(() => {
      setSidebarHovered(false)
    }, 200)
  }, [])

  const handleToggleSidebar = useCallback(() => {
    setSidebarCollapsed(v => {
      const next = !v
      if (next) {
        setSidebarHovered(false)
        suppressHoverRef.current = true
      }
      return next
    })
  }, [])

  // PARKED: the RightPanel (directory tree + artifacts) is no longer rendered —
  // the Files overlay replaces it. These values, the artifacts state below and
  // the `onArtifactsChanged` subscription stay so re-enabling it is a small diff.
  const [rightOpen, setRightOpen] = useState(() => localStorage.getItem('meow.rightpanel.open') !== '0')
  const [rightTab, setRightTab] = useState<'tree' | 'artifacts'>(() =>
    localStorage.getItem('meow.rightpanel.tab') === 'artifacts' ? 'artifacts' : 'tree')
  const [rightWidth, setRightWidth] = useState(() => {
    const w = Number(localStorage.getItem('meow.rightpanel.width'))
    return Number.isFinite(w) && w >= 240 && w <= 600 ? w : 280
  })
  const [artifacts, setArtifacts] = useState<Record<string, ArtifactEntry[]>>({})
  // Which panels each project folder shows. Session-scoped panels store the session
  // id. In memory only: a restart starts every folder closed, so no shell or browser
  // view is restored on launch.
  const [panelsByPath, setPanelsByPath] = useState<Record<string, ProjectPanels>>({})
  const updatePanels = useCallback((path: string | null | undefined, patch: Partial<ProjectPanels>) => {
    if (!path) return
    setPanelsByPath(prev => ({ ...prev, [path]: { ...(prev[path] ?? CLOSED_PANELS), ...patch } }))
  }, [])
  const activePanels = (activePath ? panelsByPath[activePath] : undefined) ?? CLOSED_PANELS

  const [sessionPanelsMap, setSessionPanelsMap] = useState<Record<string, SessionPanels>>({})
  const updateSessionPanels = useCallback((agentId: string | null, patch: Partial<SessionPanels>) => {
    if (!agentId || agentId === DRAFT_SESSION_ID) return
    setSessionPanelsMap(prev => ({
      ...prev,
      [agentId]: { ...(prev[agentId] ?? CLOSED_SESSION_PANELS), ...patch }
    }))
  }, [])

  // A remembered session is only honoured while it still exists in that project.
  const sessionIn = (path: string | null, id: string | null | undefined): string | null =>
    path && id && runtimes[path]?.workspace.agents.some(a => a.id === id) ? id : null

  const activeSessionValid = Boolean(sessionIn(activePath, activeSessionId))
  const activeSessionPanels = activeSessionValid ? (sessionPanelsMap[activeSessionId!] ?? CLOSED_SESSION_PANELS) : CLOSED_SESSION_PANELS

  // Files panel: whether it is expanded over the whole pane area (false = docked
  // on the right) and its docked width. Which project it belongs to comes from
  // that project's panel state.
  const [filesFull, setFilesFull] = useState(false)
  const [filesDirty, setFilesDirty] = useState(false)
  const [confirmCloseFiles, setConfirmCloseFiles] = useState(false)
  const filesTarget = activePath && activePanels.files ? activePath : null
  // The Files panel holds unsaved edits in its own React tree, so leaving its
  // project cannot unmount it: it stays pinned to that project until the discard
  // prompt is answered.
  const filesOpenPathRef = useRef<string | null>(null)
  const pinnedFiles = filesDirty ? filesOpenPathRef.current : null
  const filesOpenFor = pinnedFiles && pinnedFiles !== filesTarget ? pinnedFiles : filesTarget
  filesOpenPathRef.current = filesOpenFor
  // The docked and expanded panels live in different parents. The Files panel holds its
  // open tabs and unsaved edits in React state, so a remount would lose them: its React
  // tree stays in one portal, and only this DOM node moves between the two slots.
  const filesHost = useMemo(() => {
    const el = document.createElement('div')
    el.className = 'files-panel-host'
    return el
  }, [])
  const attachFilesHost = useCallback((slot: HTMLDivElement | null) => {
    if (slot) slot.appendChild(filesHost)
  }, [filesHost])
  const closeFilesPanel = useCallback((path?: string | null) => {
    const target = path ?? filesOpenPathRef.current
    if (target) updatePanels(target, { files: false })
    setFilesDirty(false)
    setFilesFull(false)
  }, [updatePanels])
  const requestCloseFiles = useCallback(() => {
    if (filesDirty) setConfirmCloseFiles(true)
    else closeFilesPanel()
  }, [filesDirty, closeFilesPanel])
  // A file handed over from the Preview panel: the Files overlay opens it as a
  // permanent tab. `seq` re-triggers the same path.
  const filesOpenSeq = useRef(0)
  const [filesOpenRequest, setFilesOpenRequest] = useState<{ path: string; seq: number } | null>(null)
  const handleFilesOpenConsumed = useCallback(() => setFilesOpenRequest(null), [])

  const previewTabs = activePreviewKey ? (previewTabsBySession[activePreviewKey] ?? EMPTY_OPEN_TABS) : EMPTY_OPEN_TABS
  const previewOpen = !!activePreviewKey && !!previewOpenBySession[activePreviewKey]
  const handlePreviewActivate = useCallback((path: string) => {
    if (!activePreviewKey) return
    setPreviewTabsBySession(prev => ({
      ...prev,
      [activePreviewKey]: activateTab(prev[activePreviewKey] ?? EMPTY_OPEN_TABS, path)
    }))
  }, [activePreviewKey])
  const handlePreviewCloseTab = useCallback((path: string) => {
    if (!activePreviewKey) return
    const next = closeTabs(previewTabsBySession[activePreviewKey] ?? EMPTY_OPEN_TABS, [path])
    setPreviewTabsBySession(prev => ({ ...prev, [activePreviewKey]: next }))
    if (next.tabs.length === 0) {
      setPreviewOpenBySession(prev => ({ ...prev, [activePreviewKey]: false }))
      setPreviewFull(false)
    }
  }, [activePreviewKey, previewTabsBySession])
  const handlePreviewToggle = useCallback(() => {
    if (!activePreviewKey || previewTabs.tabs.length === 0) return
    setPreviewFull(false)
    setPreviewOpenBySession(prev => ({ ...prev, [activePreviewKey]: !prev[activePreviewKey] }))
  }, [activePreviewKey, previewTabs.tabs.length])
  const handlePreviewClose = useCallback(() => {
    if (!activePreviewKey) return
    setPreviewOpenBySession(prev => ({ ...prev, [activePreviewKey]: false }))
    setPreviewFull(false)
  }, [activePreviewKey])
  const handlePreviewToFiles = useCallback((path: string) => {
    const project = activePathRef.current
    if (!project) return
    setFilesFull(false)
    updatePanels(project, { files: true })
    filesOpenSeq.current += 1
    setFilesOpenRequest({ path, seq: filesOpenSeq.current })
    // The editor owns the file now: drop its preview tab, and the panel with it
    // when that was the last one.
    if (activePreviewKey) {
      const next = closeTabs(previewTabsBySession[activePreviewKey] ?? EMPTY_OPEN_TABS, [path])
      setPreviewTabsBySession(prev => ({ ...prev, [activePreviewKey]: next }))
      if (next.tabs.length === 0) {
        setPreviewOpenBySession(prev => ({ ...prev, [activePreviewKey]: false }))
        setPreviewFull(false)
      }
    }
  }, [activePreviewKey, previewTabsBySession, updatePanels])
  // A viewable file lands in the preview panel of the session that asked. The
  // subscription is mount-once; the active key is read from a ref.
  const previewKeyRef = useRef<string | null>(null)
  previewKeyRef.current = activePreviewKey
  useEffect(() => onPreviewOpen(request => {
    const key = request.agentId && request.agentId !== DRAFT_SESSION_ID
      ? request.agentId
      : request.agentId === DRAFT_SESSION_ID
        ? `draft:${request.root}`
        : previewKeyRef.current
    if (!key) return
    setPreviewTabsBySession(prev => ({
      ...prev,
      [key]: openTab(prev[key] ?? EMPTY_OPEN_TABS, {
        path: request.path,
        name: baseName(request.path),
        permanent: true
      })
    }))
    setPreviewOpenBySession(prev => ({ ...prev, [key]: true }))
    setPreviewFull(false)
  }), [])
  const [gitFull, setGitFull] = useState(false)
  const gitOpenFor = activePath && activePanels.git ? activePath : null
  const handleToggleGit = useCallback(() => {
    if (!activePath) return
    setGitFull(false)
    updatePanels(activePath, { git: !activePanels.git })
  }, [activePath, activePanels.git, updatePanels])
  const gitPanel = gitOpenFor ? (
    <GitPanel
      key={gitOpenFor}
      projectPath={gitOpenFor}
      full={gitFull}
      onToggleFull={() => setGitFull(f => !f)}
      onClose={() => updatePanels(gitOpenFor, { git: false })}
    />
  ) : null
  // The Tasks, Terminal, and Browser panels are session-scoped (per agent id).
  const tasksOpenFor = activeSessionValid && activeSessionPanels.tasks ? activeSessionId : null
  const [tasksFull, setTasksFull] = useState(false)
  // A request from the chat's background tasks card to open the Processes panel on
  // the Monitors tab. `seq` is monotonic so the same monitor id re-focuses.
  const monitorsFocusSeq = useRef(0)
  const [monitorsFocus, setMonitorsFocus] = useState<{ monitorId?: string; seq: number } | null>(null)
  // The pane: one tab strip per session (a draft is keyed by its cwd). Terminals and
  // browser pages are owned by main; the strip follows them through `reconcile`.
  const [paneBySession, setPaneBySession] = useState<Record<string, PaneState>>({})
  const paneRef = useRef(paneBySession)
  paneRef.current = paneBySession
  const [paneMaximized, setPaneMaximized] = useState(false)
  const [paneError, setPaneError] = useState<string | null>(null)
  const [terminalsBySession, setTerminalsBySession] = useState<Record<string, TerminalInfo[]>>({})
  const updatePane = useCallback((key: string | null | undefined, update: (state: PaneState) => PaneState) => {
    if (!key) return
    setPaneBySession(prev => {
      const current = prev[key] ?? EMPTY_PANE
      const next = update(current)
      return next === current && key in prev ? prev : { ...prev, [key]: next }
    })
  }, [])
  const openPaneTab = useCallback((key: string | null | undefined, input: PaneTabInput, options?: OpenTabOptions) => {
    updatePane(key, state => openPaneTabState(state, input, options))
  }, [updatePane])
  const reportPaneError = useCallback((err: unknown) => {
    setPaneError(err instanceof Error ? err.message : String(err))
  }, [])
  const applyTerminals = useCallback((agentId: string, list: TerminalInfo[]) => {
    setTerminalsBySession(prev => ({ ...prev, [agentId]: list }))
    updatePane(agentId, state => reconcile(state, 'terminal', list.map(t => t.id)))
  }, [updatePane])
  const refreshTerminals = useCallback(async (agentId: string): Promise<TerminalInfo[]> => {
    const list = await window.api.terminalList(agentId)
    applyTerminals(agentId, list)
    return list
  }, [applyTerminals])
  useEffect(() => window.api.onTerminalsChanged(({ agentId, terminals }) => applyTerminals(agentId, terminals)), [applyTerminals])
  useEffect(() => {
    if (activeSessionValid && activeSessionId) void refreshTerminals(activeSessionId).catch(() => {})
  }, [activeSessionValid, activeSessionId, refreshTerminals])
  const createTerminal = useCallback(async (agentId: string, options?: { command?: string }) => {
    try {
      const created = options ? await window.api.terminalCreate(agentId, options) : await window.api.terminalCreate(agentId)
      await refreshTerminals(agentId)
      openPaneTab(agentId, { kind: 'terminal', id: created.id })
    } catch (err) {
      reportPaneError(err)
    }
  }, [openPaneTab, refreshTerminals, reportPaneError])
  // Ctrl/Cmd+` and the "New terminal" shortcut: the last terminal tab, or a new terminal.
  const handleFocusTerminal = useCallback((agentId: string) => {
    const tabs = paneRef.current[agentId]?.tabs ?? []
    const last = [...tabs].reverse().find(tab => tab.kind === 'terminal')
    if (last) openPaneTab(agentId, last)
    else void createTerminal(agentId)
  }, [createTerminal, openPaneTab])
  // A command a chat command box asked the session terminal to run.
  const handleRunCommand = useCallback(async (agentId: string, command: string) => {
    try {
      const pane = paneRef.current[agentId]
      const activeTab = pane?.tabs.find(tab => tabKey(tab) === pane.active)
      const list = await window.api.terminalList(agentId)
      const route = pickTerminalForCommand(list, activeTab?.kind === 'terminal' ? activeTab.id : null)
      if (route.kind === 'create') {
        await createTerminal(agentId, { command: toTerminalInput(command) })
        return
      }
      if (route.kind === 'restart') await window.api.terminalRestart(route.id)
      await window.api.terminalWrite(route.id, toTerminalInput(command))
      await refreshTerminals(agentId)
      openPaneTab(agentId, { kind: 'terminal', id: route.id })
    } catch (err) {
      reportPaneError(err)
    }
  }, [createTerminal, openPaneTab, refreshTerminals, reportPaneError])
  const handleTogglePane = useCallback(() => {
    const key = activePaneKeyRef.current
    updatePane(key, state => setPaneOpen(state, !state.open))
  }, [updatePane])
  const [browserTabsBySession, setBrowserTabsBySession] = useState<Record<string, BrowserTabInfo[]>>({})
  const [browserAgentActiveIds, setBrowserAgentActiveIds] = useState<Set<string>>(new Set())
  const browserTabsRef = useRef<Record<string, BrowserTabInfo[]>>({})
  const browserActiveRef = useRef<Record<string, number | null>>({})
  const applyBrowserTabs = useCallback((agentId: string, tabs: BrowserTabInfo[]) => {
    browserTabsRef.current[agentId] = tabs
    setBrowserTabsBySession(prev => ({ ...prev, [agentId]: tabs }))
    updatePane(agentId, state => reconcile(state, 'browser', tabs.map(t => t.id)))
  }, [updatePane])
  const refreshBrowserTabs = useCallback(async (agentId: string): Promise<BrowserTabInfo[]> => {
    const tabs = await window.api.browserTabsList(agentId)
    applyBrowserTabs(agentId, tabs)
    return tabs
  }, [applyBrowserTabs])
  useEffect(() => window.api.onBrowserTabsChanged((event) => {
    setBrowserAgentActiveIds(prev => {
      const next = new Set(prev)
      if (event.tabs.some(t => t.control === 'agent' || t.control === 'approval')) next.add(event.agentId)
      else next.delete(event.agentId)
      return next
    })
    browserTabsRef.current[event.agentId] = event.tabs
    browserActiveRef.current[event.agentId] = event.activeTabId
    setBrowserTabsBySession(prev => ({ ...prev, [event.agentId]: event.tabs }))
    updatePane(event.agentId, state => {
      const next = reconcile(state, 'browser', event.tabs.map(t => t.id))
      // The agent switching pages moves a pane that is already showing a page; it never pulls
      // focus away from a terminal or a file.
      const showing = next.tabs.find(tab => tabKey(tab) === next.active)
      if (event.activeTabId != null && showing?.kind === 'browser' && showing.id !== event.activeTabId) {
        return { ...next, active: `browser:${event.activeTabId}` }
      }
      return next
    })
  }), [updatePane])
  useEffect(() => {
    if (activeSessionValid && activeSessionId) void refreshBrowserTabs(activeSessionId).catch(() => {})
  }, [activeSessionValid, activeSessionId, refreshBrowserTabs])
  const openBrowserTab = useCallback(async (agentId: string, tabId: number) => {
    try {
      await refreshBrowserTabs(agentId)
    } catch (err) {
      reportPaneError(err)
    }
    openPaneTab(agentId, { kind: 'browser', id: tabId })
  }, [openPaneTab, refreshBrowserTabs, reportPaneError])
  const createBrowserTab = useCallback(async (agentId: string) => {
    try {
      const created = await window.api.browserTabCreate(agentId)
      await openBrowserTab(agentId, created.id)
    } catch (err) {
      reportPaneError(err)
    }
  }, [openBrowserTab, reportPaneError])
  // Ctrl/Cmd+Shift+B: the last browser tab, or a new one.
  const handleFocusBrowser = useCallback((agentId: string) => {
    const tabs = paneRef.current[agentId]?.tabs ?? []
    const last = [...tabs].reverse().find(tab => tab.kind === 'browser')
    if (last) openPaneTab(agentId, last)
    else void createBrowserTab(agentId)
  }, [createBrowserTab, openPaneTab])
  const closePaneTabs = useCallback(async (key: string, keys: string[]) => {
    const state = paneRef.current[key] ?? EMPTY_PANE
    const terminalIds = state.tabs.flatMap(tab => (tab.kind === 'terminal' && keys.includes(tabKey(tab)) ? [tab.id] : []))
    const browserIds = state.tabs.flatMap(tab => (tab.kind === 'browser' && keys.includes(tabKey(tab)) ? [tab.id] : []))
    // Terminals and pages are owned by main: their tabs leave the strip when main's list says so.
    updatePane(key, current => closePaneTabsState(current, keys.filter(k => !k.startsWith('terminal:') && !k.startsWith('browser:'))))
    for (const id of terminalIds) {
      try {
        await window.api.terminalKill(id)
      } catch (err) {
        reportPaneError(err)
      }
    }
    for (const id of browserIds) {
      try {
        await window.api.browserTabClose(id)
      } catch (err) {
        reportPaneError(err)
      }
    }
    if (terminalIds.length > 0) await refreshTerminals(key).catch(() => {})
    if (browserIds.length > 0) await refreshBrowserTabs(key).catch(() => {})
  }, [refreshBrowserTabs, refreshTerminals, reportPaneError, updatePane])
  const handleNewPaneTab = useCallback((key: string, kind: PaneNewKind) => {
    const isSession = !key.startsWith('draft:')
    if (kind === 'terminal' && isSession) void createTerminal(key)
    else if (kind === 'browser' && isSession) void createBrowserTab(key)
    else if (kind === 'tasks' && isSession) {
      setTasksFull(false)
      updateSessionPanels(key, { tasks: true })
    } else if (kind === 'git' && activePathRef.current) {
      setGitFull(false)
      updatePanels(activePathRef.current, { git: true })
    }
  }, [createBrowserTab, createTerminal, updatePanels, updateSessionPanels])

  const [openSubagents, setOpenSubagents] = useState<SubagentOverlayItem[]>([])
  const [activeSubagentId, setActiveSubagentId] = useState<string | null>(null)
  const [subagentsFull, setSubagentsFull] = useState(false)
  const [rightPanelsWidth, setRightPanelsWidth] = useState(() => {
    const w = Number(localStorage.getItem('meow.rightPanels.width'))
    return Number.isFinite(w) && w >= 320 && w <= 1600 ? w : 420
  })
  useEffect(() => { localStorage.setItem('meow.rightPanels.width', String(rightPanelsWidth)) }, [rightPanelsWidth])

  const activePaneKey = activePreviewKey
  const activePaneAgentId = activeSessionValid ? activeSessionId : null
  const paneState = (activePaneKey ? paneBySession[activePaneKey] : undefined) ?? EMPTY_PANE
  const paneOpen = paneState.open && !!activePath

  const handleOpenSubagent = useCallback((item: SubagentOverlayItem) => {
    // The tab belongs to the project whose session spawned the sub-agent.
    const path = (item.agentId && projectOfSession(item.agentId)) || activePathRef.current
    const entry = { ...item, projectPath: path ?? undefined }
    setOpenSubagents(prev => {
      const idx = prev.findIndex(i => i.taskId === item.taskId)
      if (idx >= 0) {
        const arr = [...prev]
        arr[idx] = { ...arr[idx], ...entry }
        return arr
      }
      return [...prev, entry]
    })
    setActiveSubagentId(item.taskId)
    if (item.agentId) {
      updateSessionPanels(item.agentId, { subagentsHidden: false })
    }
  }, [projectOfSession, updateSessionPanels])

  // Expanded panels are `position: absolute` and sized against `.main`, so they must
  // NOT sit inside `.right-panels-container`: that container is positioned (its resizer
  // anchors to it), and a positioned ancestor confines them to the docked column
  // instead of covering the chat pane.
  const handleOpenTasks = useCallback((agentId: string, monitorId?: string) => {
    monitorsFocusSeq.current += 1
    setMonitorsFocus({ monitorId, seq: monitorsFocusSeq.current })
    setTasksFull(false)
    updateSessionPanels(agentId, { tasks: true })
  }, [updateSessionPanels])
  const handleMonitorsFocusApplied = useCallback(() => setMonitorsFocus(null), [])
  const handleCloseSubagent = useCallback((taskId: string) => {
    setOpenSubagents(prev => {
      const next = prev.filter(i => i.taskId !== taskId)
      setActiveSubagentId(cur => (cur === taskId ? (next[next.length - 1]?.taskId ?? null) : cur))
      if (!next.some(i => i.projectPath === activePathRef.current)) setSubagentsFull(false)
      return next
    })
  }, [])
  const handleCloseSubagents = useCallback(() => {
    // Only the active project's tabs: the other projects keep theirs for when
    // the user switches back.
    const path = activePathRef.current
    setOpenSubagents(prev => prev.filter(i => i.projectPath !== path))
    setActiveSubagentId(null)
    setSubagentsFull(false)
  }, [])
  const projectSubagents = useMemo(
    () => openSubagents.filter(i => i.projectPath === activePath),
    [openSubagents, activePath]
  )
  const subagentsShown = projectSubagents.length > 0 && activeSessionValid && !activeSessionPanels.subagentsHidden
  // The selected tab may belong to another project: fall back to this project's last tab.
  const shownSubagentId = projectSubagents.some(i => i.taskId === activeSubagentId)
    ? activeSubagentId
    : projectSubagents[projectSubagents.length - 1]?.taskId ?? null
  const subagentPanel = subagentsShown ? (
    <SubagentOverlay
      key="subagents"
      items={projectSubagents}
      activeId={shownSubagentId}
      onSelect={setActiveSubagentId}
      onCloseTab={handleCloseSubagent}
      full={subagentsFull}
      onToggleFull={() => setSubagentsFull(v => !v)}
      onClose={handleCloseSubagents}
    />
  ) : null

  const rightPanelsDragRef = useRef<{ startX: number; startWidth: number } | null>(null)
  const startRightPanelsDrag = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    beginOcclusion('right-panels-resizer', 'overlay')
    // Start from the rendered width, not the stored one: a narrow window clamps the
    // container through CSS, and a drag must continue from what the user sees.
    const startWidth = (e.currentTarget as HTMLElement).parentElement?.getBoundingClientRect().width
      ?? rightPanelsWidth
    rightPanelsDragRef.current = { startX: e.clientX, startWidth }
    const mainWidth = document.querySelector('.main')?.getBoundingClientRect().width ?? window.innerWidth
    const maxWidth = Math.max(320, Math.min(1600, mainWidth - chatMinWidthPx()))
    const onMove = (ev: MouseEvent) => {
      if (!rightPanelsDragRef.current) return
      const delta = rightPanelsDragRef.current.startX - ev.clientX
      const next = Math.min(maxWidth, Math.max(320, rightPanelsDragRef.current.startWidth + delta))
      setRightPanelsWidth(next)
    }
    const onUp = () => {
      rightPanelsDragRef.current = null
      endOcclusion('right-panels-resizer')
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }, [rightPanelsWidth])
  // Project path -> agent ids currently waiting on a permission/question
  // prompt (needs user reply/approval). Drives the sidebar badges.
  const [needsInput, setNeedsInput] = useState<Record<string, string[]>>({})
  useEffect(() => window.api.onBrowserPanelRequest(({ agentId }) => {
    // Only the active session of the active project may pull the pane open.
    const active = activePath ? activeSessionByPath[activePath] : null
    if (!active || active !== agentId) return
    const known = browserTabsRef.current[agentId] ?? []
    const target = browserActiveRef.current[agentId] ?? known[known.length - 1]?.id
    if (target != null) {
      openPaneTab(agentId, { kind: 'browser', id: target })
      return
    }
    void window.api.browserTabsList(agentId).then(tabs => {
      const last = tabs[tabs.length - 1]
      if (last) void openBrowserTab(agentId, last.id)
    }).catch(() => {})
  }), [activePath, activeSessionByPath, openPaneTab, openBrowserTab])
  const setRuntimes = useCallback((updater: (prev: Record<string, WorkspaceRuntime>) => Record<string, WorkspaceRuntime>) => {
    setRuntimesState(prev => {
      const next = updater(prev)
      runtimesRef.current = next
      return next
    })
  }, [])

  const setKeepAliveOrder = useCallback((updater: (prev: string[]) => string[]) => {
    setKeepAliveOrderState(prev => {
      const next = updater(prev)
      orderRef.current = next
      return next
    })
  }, [])

  const setActivePath = useCallback((path: string | null) => {
    activePathRef.current = path
    setActivePathState(path)
  }, [])

  // Keeps at most MAX_KEEP_ALIVE projects mounted. Only the single LRU project
  // (tail of keepAliveOrder, never the active one) is a candidate; if its agent is
  // still running the eviction waits — stepping aside means dropping the one
  // project the user just switched away from, which is usually the least safe to
  // unmount. Retry happens on 'done'/'error' via evictIfNeeded().
  const evictIfNeeded = useCallback((): void => {
    const victims: string[] = []
    const order = [...orderRef.current]
    for (let i = order.length - 1; i >= 0; i--) {
      const p = order[i]
      if (p === activePathRef.current) continue
      const rt = runtimesRef.current[p]
      if (rt && rt.workspace.agents.some(a => runningAgentsRef.current.has(a.id))) break
      victims.push(p)
      if (order.length - victims.length <= MAX_KEEP_ALIVE) break
    }
    if (victims.length === 0) return
    const victimSet = new Set(victims)
    setRuntimes(prev => {
      const next = { ...prev }
      for (const p of victimSet) delete next[p]
      return next
    })
    setKeepAliveOrder(prev => prev.filter(p => !victimSet.has(p)))
  }, [setRuntimes, setKeepAliveOrder])

  const openWorkspace = useCallback(async (path: string) => {
    const rt = await window.api.openWorkspace(path)
    const list = await window.api.listArtifacts(path)
    setRuntimes(prev => ({ ...prev, [path]: rt }))
    setActivePath(path)
    // Most recently used at the head of keepAliveOrder.
    setKeepAliveOrder(prev => [path, ...prev.filter(p => p !== path)])
    setArtifacts(prev => ({ ...prev, [path]: list }))
    setBackgrounds(Object.fromEntries(rt.workspace.agents.map(a => [a.id, a.background ?? false])))
    evictIfNeeded()
  }, [evictIfNeeded, setActivePath, setKeepAliveOrder])

  const refreshWorkspaces = useCallback(async () => {
    try {
      const list = await window.api.listWorkspaces()
      setWorkspaces(list)
      if (!activePathRef.current && list.length > 0) {
        const firstPath = list[0].projectPath
        setActiveSessionByPath(prev => (prev[firstPath] ? prev : { ...prev, [firstPath]: DRAFT_SESSION_ID }))
        void openWorkspace(firstPath)
      }
    } catch {
      /* a rejected list leaves the last known sidebar intact; the next refresh retries */
    }
  }, [openWorkspace])

  const handleReorderWorkspaces = useCallback(async (newPaths: string[]) => {
    setWorkspaces(prev => {
      const map = new Map(prev.map(w => [w.projectPath, w]))
      return newPaths.map(p => map.get(p)).filter((w): w is WorkspaceSummary => Boolean(w))
    })
    try {
      const updated = await window.api.reorderWorkspaces(newPaths)
      setWorkspaces(updated)
    } catch {
      void refreshWorkspaces()
    }
  }, [refreshWorkspaces])

  useEffect(() => {
    localStorage.setItem('meow.sidebar.collapsed', sidebarCollapsed ? '1' : '0')
  }, [sidebarCollapsed])

  useEffect(() => {
    localStorage.setItem('meow.rightpanel.open', rightOpen ? '1' : '0')
  }, [rightOpen])
  useEffect(() => {
    localStorage.setItem('meow.rightpanel.tab', rightTab)
  }, [rightTab])
  useEffect(() => {
    localStorage.setItem('meow.rightpanel.width', String(rightWidth))
  }, [rightWidth])
  // A project switch brings that folder's own panels back, so the expanded state
  // (which belongs to the panel that was showing) is dropped instead of being
  // carried onto another folder's panel.
  const prevActivePathRef = useRef<string | null>(null)
  useEffect(() => {
    const prev = prevActivePathRef.current
    prevActivePathRef.current = activePath
    if (prev === activePath) return
    setFilesFull(false)
    setPreviewFull(false)
    setGitFull(false)
    setTasksFull(false)
    setSubagentsFull(false)
    setPaneMaximized(false)
    // The Files panel stays pinned to the project it belongs to while its unsaved
    // edits wait on the discard prompt.
    if (filesDirty && filesOpenFor && filesOpenFor !== activePath) setConfirmCloseFiles(true)
  }, [activePath, filesDirty, filesOpenFor])
  useEffect(() => {
    localStorage.setItem('meow.activeSessionByPath', JSON.stringify(activeSessionByPath))
  }, [activeSessionByPath])

  useEffect(() => {
    return window.api.onArtifactsChanged(({ projectPath, artifacts: list }) => {
      setArtifacts(prev => ({ ...prev, [projectPath]: list }))
    })
  }, [])

  useEffect(() => {
    void refreshWorkspaces()
  }, [refreshWorkspaces])

  useEffect(() => {
    const offState = window.api.onAgentState(({ agentId, state }) => {
      if (state.status === 'running') runningAgentsRef.current.add(agentId)
      else runningAgentsRef.current.delete(agentId)
      const path = Object.keys(runtimesRef.current).find(p =>
        runtimesRef.current[p].workspace.agents.some(a => a.id === agentId))
      if (!path) return
      setRuntimes(prev => ({
        ...prev,
        [path]: { ...prev[path], agents: prev[path].agents.map(a => (a.agentId === agentId ? state : a)) }
      }))
    })
    const offGit = window.api.onGitStatus(({ projectPath, git }) => {
      setRuntimes(prev => (prev[projectPath] ? { ...prev, [projectPath]: { ...prev[projectPath], git } } : prev))
    })
    const offBg = window.api.onAgentBackground(({ agentId, background }) => {
      setBackgrounds(prev => ({ ...prev, [agentId]: background }))
    })
    const offConfig = window.api.onAgentConfig(({ agentId, config }) => {
      // Keep the sidebar session name in sync (e.g. auto-naming from the first
      // message) without a full workspace refresh.
      setWorkspaces(prev => prev.map(ws => ws.sessions.some(s => s.id === agentId)
        ? { ...ws, sessions: ws.sessions.map(s => s.id === agentId ? { ...s, name: config.name } : s) }
        : ws))
      const path = Object.keys(runtimesRef.current).find(p =>
        runtimesRef.current[p].workspace.agents.some(a => a.id === agentId))
      if (!path) return
      setRuntimes(prev => ({
        ...prev,
        [path]: {
          ...prev[path],
          workspace: {
            ...prev[path].workspace,
            agents: prev[path].workspace.agents.map(a => a.id === agentId ? config : a)
          }
        }
      }))
    })
    const offWorkspaceChanged = window.api.onWorkspaceChanged(({ runtime }) => {
      void refreshWorkspaces()
      const path = runtime.workspace.projectPath
      if (!runtimesRef.current[path]) return
      setRuntimes(prev => {
        const current = prev[path]
        if (!current) return prev
        return {
          ...prev,
          [path]: {
            ...current,
            workspace: runtime.workspace,
            agents: runtime.agents.map(a => current.agents.find(x => x.agentId === a.agentId) ?? a)
          }
        }
      })
    })
    const offBrowser = window.api.onBrowserStatus((info) => {
      setBrowser(info)
      // browser_start may be blocked on this approval while the user is elsewhere
      // in the app, so surface the decision instead of waiting for a click.
      if (info.pendingExtension) setBrowserDialogOpen(true)
    })
    const offInstallGuide = window.api.onBrowserOpenInstallGuide((e) => {
      setInstallGuide(e)
    })
    let sawUpdateEvent = false
    const offUpdater = window.api.onUpdaterStatus((e) => {
      sawUpdateEvent = true
      setUpdateStatus(e)
      setUpdateChecking(e.type === 'checking')
      if (e.type === 'error' || e.type === 'not-supported') {
        manualCheckRef.current = false
        setUpdateDialogOpen(false)
      }
      // Only a manual check opens the dialog (the user is waiting for the
      // answer). A background download stays out of the way: the update
      // installs on quit, and a toast plus the status bar offer a restart.
      if (e.type === 'update-available' || e.type === 'downloaded' || e.type === 'download-progress') {
        if (manualCheckRef.current) {
          manualCheckRef.current = false
          setUpdateDialogOpen(true)
        } else if (e.type === 'downloaded' && !updateDialogOpenRef.current && dismissedUpdateRef.current !== e.version) {
          setUpdateToast(e.version)
        }
      }
      // Only surface "up to date" when the user asked for a manual check —
      // the automatic check on startup must not pop a dialog.
      if (e.type === 'up-to-date' && manualCheckRef.current) {
        manualCheckRef.current = false
        setUpToDateOpen(true)
      }
    })
    // A renderer that mounts (or reloads) after the check already ran would miss
    // every event: replay the last status main holds instead of showing nothing.
    void window.api.getUpdaterStatus().then((s) => {
      if (s && !sawUpdateEvent) setUpdateStatus(s)
    })
    void window.api.getBrowserStatus().then(setBrowser)
    return () => {
      offState()
      offGit()
      offBg()
      offConfig()
      offWorkspaceChanged()
      offBrowser()
      offInstallGuide()
      offUpdater()
    }
  }, [refreshWorkspaces, setRuntimes])

  // Sidebar "needs input" badges: seed from main (agents waiting from before
  // this window mounted) then keep in sync via push events.
  useEffect(() => {
    const offPrompt = window.api.onPromptState(({ projectPath, agentId, pending }) => {
      setNeedsInput(prev => {
        const list = prev[projectPath] ?? []
        if (pending) {
          if (list.includes(agentId)) return prev
          return { ...prev, [projectPath]: [...list, agentId] }
        }
        if (!list.includes(agentId)) return prev
        const next = list.filter(a => a !== agentId)
        if (next.length === 0) {
          const copy = { ...prev }
          delete copy[projectPath]
          return copy
        }
        return { ...prev, [projectPath]: next }
      })
    })
    void window.api.listPromptStates().then(states => {
      setNeedsInput(Object.fromEntries(states.map(s => [s.projectPath, s.agentIds])))
    })
    // OS notification click -> jump to the project + session of the waiting agent.
    const offActivate = window.api.onActivateAgent(({ projectPath, agentId }) => {
      setActiveSessionByPath(prev => (prev[projectPath] === agentId ? prev : { ...prev, [projectPath]: agentId }))
      if (activePathRef.current !== projectPath) {
        void activateRef.current(projectPath)
      }
    })
    return () => {
      offPrompt()
      offActivate()
    }
  }, [])

  const handleCheckUpdate = useCallback(() => {
    manualCheckRef.current = true
    window.api.checkForUpdates()
  }, [])

  // Fast toggle for an already-loaded project: main only repoints activeProject
  // and its pollers; the mounted runtime is reused so its sessions keep running.
  const activate = useCallback((path: string) => {
    if (!runtimesRef.current[path]) {
      void openWorkspace(path)
      return
    }
    setActivePath(path)
    setKeepAliveOrder(prev => [path, ...prev.filter(p => p !== path)])
    evictIfNeeded()
    void window.api.activateWorkspace(path).then(rt => {
      // Refresh the cached entry's agent states (statuses may have moved while hidden).
      setRuntimes(prev => (prev[path] ? { ...prev, [path]: { ...prev[path], agents: rt.agents } } : prev))
    })
  }, [evictIfNeeded, openWorkspace, setActivePath, setKeepAliveOrder])
  const activateRef = useRef(activate)
  activateRef.current = activate

  // Opening Git from a project's sidebar menu shows that project: its panel state
  // only renders while the project is active.
  const handleOpenGit = useCallback((path: string) => {
    setGitFull(false)
    updatePanels(path, { git: true })
    if (path !== activePathRef.current) activateRef.current(path)
  }, [updatePanels])

  // Retry eviction the moment a hidden project's turn ends (a running agent
  // previously blocked its eviction).
  useEffect(() => {
    return window.api.onChatEvent((e) => {
      if (e.agentId == null) return
      if (e.type === 'turn-started') runningAgentsRef.current.add(e.agentId)
      else if (e.type === 'done' || e.type === 'error') {
        runningAgentsRef.current.delete(e.agentId)
        evictIfNeeded()
      }
      if (e.type === 'subagent-event') {
        setOpenSubagents(prev => {
          const idx = prev.findIndex(item => item.taskId === e.taskId)
          if (idx < 0) return prev
          const base = prev[idx]
          const next = { ...base }
          if (e.sub === 'delta' && e.text) next.text += e.text
          if (e.sub === 'delta' && e.reasoning) next.reasoning = (next.reasoning ?? '') + e.reasoning
          if (e.sub === 'tool' && e.tool && !next.tools.includes(e.tool)) next.tools = [...next.tools, e.tool]
          if (e.sub === 'start' && e.subagentType) next.subagentType = e.subagentType
          if (e.sub === 'start' && e.model) next.model = e.model
          if (e.sub === 'start' && e.background) next.background = true
          if (e.sub === 'done') {
            next.state = e.state ?? 'completed'
            if (e.result) next.result = e.result
            if (e.state === 'error' && e.text) next.text = e.text
          }
          const arr = [...prev]
          arr[idx] = next
          return arr
        })
      }
    })
  }, [evictIfNeeded])

  const removeWorkspace = useCallback(async (path: string) => {
    try {
      await window.api.removeWorkspace(path)
    } catch {
      /* surface via sidebar later; still refresh list */
    }
    setRuntimes(prev => {
      if (!(path in prev)) return prev
      const next = { ...prev }
      delete next[path]
      return next
    })
    setKeepAliveOrder(prev => prev.filter(p => p !== path))
    setActiveSessionByPath(prev => {
      if (!(path in prev)) return prev
      const next = { ...prev }
      delete next[path]
      return next
    })
    setPanelsByPath(prev => {
      if (!(path in prev)) return prev
      const next = { ...prev }
      delete next[path]
      return next
    })
    setSessionPanelsMap(prev => {
      const rt = runtimesRef.current[path]
      if (!rt) return prev
      const agentIds = new Set(rt.workspace.agents.map(a => a.id))
      const next = { ...prev }
      for (const id of agentIds) delete next[id]
      return next
    })
    const dropPreview = <T,>(prev: Record<string, T>): Record<string, T> => {
      const rt = runtimesRef.current[path]
      if (!rt) return prev
      const next = { ...prev }
      for (const agent of rt.workspace.agents) delete next[agent.id]
      delete next[`draft:${path}`]
      return next
    }
    setPreviewTabsBySession(dropPreview)
    setPreviewOpenBySession(dropPreview)
    setPaneBySession(dropPreview)
    setTerminalsBySession(dropPreview)
    setBrowserTabsBySession(dropPreview)
    if (activePathRef.current === path) {
      // Main already reset activeProject (WorkspaceRemove). Repoint at the next
      // most recently used remaining project, or clear.
      const next = (orderRef.current.filter(p => p !== path))[0] ?? null
      setActivePath(next)
      if (next) void window.api.activateWorkspace(next)
    }
    void refreshWorkspaces()
  }, [refreshWorkspaces])

  const removeAgent = useCallback(async (path: string, agentId: string) => {
    setPreviewTabsBySession(prev => {
      if (!(agentId in prev)) return prev
      const next = { ...prev }
      delete next[agentId]
      return next
    })
    setPreviewOpenBySession(prev => {
      if (!(agentId in prev)) return prev
      const next = { ...prev }
      delete next[agentId]
      return next
    })
    setSessionPanelsMap(prev => {
      if (!(agentId in prev)) return prev
      const next = { ...prev }
      delete next[agentId]
      return next
    })
    setPaneBySession(prev => {
      if (!(agentId in prev)) return prev
      const next = { ...prev }
      delete next[agentId]
      return next
    })
    setTerminalsBySession(prev => {
      if (!(agentId in prev)) return prev
      const next = { ...prev }
      delete next[agentId]
      return next
    })
    setBrowserTabsBySession(prev => {
      if (!(agentId in prev)) return prev
      const next = { ...prev }
      delete next[agentId]
      return next
    })
    delete browserTabsRef.current[agentId]
    delete browserActiveRef.current[agentId]
    setBrowserAgentActiveIds(prev => {
      if (!prev.has(agentId)) return prev
      const next = new Set(prev)
      next.delete(agentId)
      return next
    })
    try {
      await window.api.removeAgent(path, agentId)
    } catch {
      /* surface via pane menu later; still refresh */
    }
    const rt = await window.api.openWorkspace(path)
    // Merge the fresh runtime in, but keep the cached git snapshot (runtimeFor
    // returns git:null — do not clobber a real status we already show).
    setRuntimes(prev => (prev[path]
      ? { ...prev, [path]: { ...prev[path], ...rt, git: rt.git ?? prev[path].git } }
      : { ...prev, [path]: rt }))
    setWorkspaces(await window.api.listWorkspaces())
    setActiveSessionByPath(prev => {
      const remaining = rt.workspace.agents
      const nextId = remaining[remaining.length - 1]?.id ?? DRAFT_SESSION_ID
      return { ...prev, [path]: nextId }
    })
    updateSessionPanels(agentId, { tasks: false })
  }, [updateSessionPanels])

  const handleWorkspaceActiveChange = useCallback((path: string, id: string) => {
    setActiveSessionByPath(prev => (prev[path] === id ? prev : { ...prev, [path]: id }))
  }, [])

  // Sidebar "+": switches the workspace to draft session state without creating an agent yet.
  const onNewSession = useCallback(async (path: string): Promise<boolean> => {
    if (activePathRef.current !== path) activate(path)
    handleWorkspaceActiveChange(path, DRAFT_SESSION_ID)
    return true
  }, [activate, handleWorkspaceActiveChange])

  // Materializes a draft session on backend when user sends their first prompt.
  const onSendDraftMessage = useCallback(async (path: string, text: string, images?: ImageAttachment[]) => {
    const draftModel = await window.api.getAgentModel(DRAFT_SESSION_ID).catch(() => null)
    const created = await window.api.addAgent(path, {
      name: 'New session',
      templateId: 'meow',
      cwd: path,
      kind: 'native',
      model: draftModel ? `${draftModel.provider}/${draftModel.model}` : undefined,
      accountId: draftModel?.accountId
    }).catch(() => null)
    if (!created) return
    setRuntimes(prev => (prev[path]
      ? { ...prev, [path]: { ...prev[path], ...created, git: created.git ?? prev[path].git } }
      : { ...prev, [path]: created }))
    const newId = created.workspace.agents[created.workspace.agents.length - 1]?.id
    if (newId) {
      setPaneBySession(prev => {
        const draftKey = `draft:${path}`
        if (!(draftKey in prev)) return prev
        const next = { ...prev, [newId]: prev[draftKey] }
        delete next[draftKey]
        return next
      })
      handleWorkspaceActiveChange(path, newId)
      await refreshWorkspaces()
      const m = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text.trim())
      if (m) {
        void window.api.runCommand(newId, m[1], m[2] ?? '', images)
      } else {
        void window.api.sendChat(newId, text, images)
      }
    }
  }, [refreshWorkspaces])

  const onSelectSession = useCallback((path: string, id: string) => {
    if (activePathRef.current !== path) activate(path)
    handleWorkspaceActiveChange(path, id)
  }, [activate, handleWorkspaceActiveChange])

  const onRenameSession = useCallback(async (path: string, id: string, name: string) => {
    try {
      await window.api.renameAgent(path, id, name)
    } catch {
      /* surface via sidebar later; still refresh list */
    }
    await refreshWorkspaces()
  }, [refreshWorkspaces])

  const removeSessionGuarded = useCallback(async (path: string, id: string) => {
    await removeAgent(path, id)
  }, [removeAgent])

  // Sidebar session-row `Delete`.
  const onDeleteSession = useCallback((path: string, id: string) => {
    void removeSessionGuarded(path, id)
  }, [removeSessionGuarded])

  // Pane header menu and the Tasks panel both funnel through this guard.
  const handleRemovePane = useCallback((path: string, id: string) => {
    setTasksFull(false)
    void removeSessionGuarded(path, id)
  }, [removeSessionGuarded])

  const onStopSession = useCallback((id: string) => {
    void window.api.stopChat(id)
  }, [])

  // The new session's project picker offers the known projects plus this: pick a
  // folder, add it as a project and start the session there (the flow the removed
  // sidebar "Add folder" action used to own).
  const handleChooseFolder = useCallback(async () => {
    const folderPath = await window.api.pickFolder().catch(() => null)
    if (!folderPath) return
    const name = folderPath.split(/[\\/]/).filter(Boolean).pop() || folderPath
    await window.api.addWorkspace(folderPath, name)
    await refreshWorkspaces()
    await onNewSession(folderPath)
  }, [refreshWorkspaces, onNewSession])

  // "Start from scratch": chat without picking a folder. Every such session runs in
  // one shared `userData/scratch` directory, registered once as the "Scratch" project.
  const [scratchPath, setScratchPath] = useState<string | null>(null)
  useEffect(() => {
    void window.api.getScratchFolder().then(setScratchPath).catch(() => {})
  }, [])
  const handleStartFromScratch = useCallback(async () => {
    const dir = await window.api.getScratchFolder().catch(() => null)
    if (!dir) return
    setScratchPath(dir)
    const known = await window.api.listWorkspaces().catch(() => [])
    if (!known.some(w => w.projectPath === dir)) {
      await window.api.addWorkspace(dir, 'Scratch')
      await refreshWorkspaces()
    }
    await onNewSession(dir)
  }, [refreshWorkspaces, onNewSession])

  // Stable identity: ChatPanel is memoized and this feeds every pane.
  const projectOptions = useMemo(
    () => workspaces.map(w => ({ path: w.projectPath, name: w.name, scratch: w.projectPath === scratchPath })),
    [workspaces, scratchPath]
  )

  const activeRuntime = activePath ? (runtimes[activePath] ?? null) : null
  // The title bar carries the active session's identity now (there is no pane header
  // row): the same model SessionPanes renders, picked by the remembered active id.
  const activePane = useMemo<PaneModel | null>(() => {
    if (!activeRuntime || !activeSessionId) return null
    if (activeSessionId === DRAFT_SESSION_ID) return draftPaneModel(activeRuntime.workspace.projectPath)
    const agent = activeRuntime.workspace.agents.find(a => a.id === activeSessionId)
    if (!agent) return null
    return { agent, state: activeRuntime.agents.find(s => s.agentId === agent.id) ?? idleState(agent.id) }
  }, [activeRuntime, activeSessionId])

  // The Tasks panel belongs to one session; its project supplies the background
  // sessions shown in the list. Like the Files panel it docks in the right column.
  const tasksRuntime = tasksOpenFor
    ? Object.values(runtimes).find(rt => rt.workspace.agents.some(a => a.id === tasksOpenFor)) ?? null
    : null
  const tasksSessions: TasksPanelSession[] = tasksRuntime
    ? tasksRuntime.workspace.agents.map(agent => {
      const state = tasksRuntime.agents.find(s => s.agentId === agent.id)
      return {
        id: agent.id,
        name: agent.name,
        cwd: agent.cwd,
        mode: agent.mode,
        model: agent.model,
        parentAgentId: agent.parentAgentId,
        status: state?.status ?? 'idle',
        alert: state?.alert ?? 'normal',
        exitCode: state?.exitCode ?? null,
        lastOutputAt: state?.lastOutputAt ?? null,
        background: backgrounds[agent.id] ?? false
      }
    })
    : []
  const handleOpenTaskSession = useCallback((id: string) => {
    void window.api.setAgentBackground(id, false)
    const owner = Object.values(runtimesRef.current).find(rt => rt.workspace.agents.some(a => a.id === id))
    if (owner) onSelectSession(owner.workspace.projectPath, id)
    // Opening a row is "take me there": the sheet folds away so the chat is unobstructed.
    updateSessionPanels(id, { tasks: false })
    setTasksFull(false)
    setMonitorsFocus(null)
  }, [onSelectSession, updateSessionPanels])
  const tasksPanel = tasksOpenFor ? (
    <TasksPanel
      key={`tasks:${tasksOpenFor}`}
      agentId={tasksOpenFor}
      sessions={tasksSessions}
      full={tasksFull}
      onToggleFull={() => setTasksFull(v => !v)}
      onClose={() => { if (tasksOpenFor) updateSessionPanels(tasksOpenFor, { tasks: false }); setTasksFull(false); setMonitorsFocus(null) }}
      focus={monitorsFocus}
      onFocusApplied={handleMonitorsFocusApplied}
      onOpenSession={handleOpenTaskSession}
      onStopSession={onStopSession}
      onRemoveSession={id => {
        if (tasksRuntime) handleRemovePane(tasksRuntime.workspace.projectPath, id)
      }}
    />
  ) : null

  // The editor gutter targets the panel's OWN project's session, never the active
  // project's session when the panel is open over another project.
  const filesPanel = filesOpenFor ? (
    <FilesOverlay
      key={`files:${filesOpenFor}`}
      projectPath={filesOpenFor}
      full={filesFull}
      onToggleFull={() => setFilesFull(v => !v)}
      onClose={requestCloseFiles}
      onDirtyChange={setFilesDirty}
      agentId={activeSessionByPath[filesOpenFor] ?? null}
      openRequest={filesOpenRequest}
      onOpenRequestConsumed={handleFilesOpenConsumed}
    />
  ) : null
  // Relative labels and markdown links resolve against the owning session's cwd.
  const previewRoot = useMemo(() => {
    if (!activePath) return ''
    const rt = runtimes[activePath]
    if (!rt) return activePath
    if (activeSessionId === DRAFT_SESSION_ID) return rt.workspace.projectPath
    return rt.workspace.agents.find(a => a.id === activeSessionId)?.cwd ?? rt.workspace.projectPath
  }, [activePath, activeSessionId, runtimes])
  const previewPanel = previewOpen && previewTabs.tabs.length > 0 ? (
    <PreviewPanel
      key={`preview:${activePreviewKey}`}
      tabs={previewTabs}
      root={previewRoot}
      agentId={activeSessionId === DRAFT_SESSION_ID ? null : activeSessionId}
      full={previewFull}
      onToggleFull={() => setPreviewFull(v => !v)}
      onClose={handlePreviewClose}
      onActivate={handlePreviewActivate}
      onCloseTab={handlePreviewCloseTab}
      onOpenInFiles={handlePreviewToFiles}
    />
  ) : null
  // Occlusion reasons owned by the app shell: another panel expanded over the browser.
  const otherPanelExpanded = filesFull || previewFull || tasksFull || gitFull || subagentsFull
  useBrowserOcclusion(otherPanelExpanded, 'cover')
  // The hover sidebar popover is not a BaseDropdown; it only matters when it
  // reaches the panel (narrow windows).
  const sidebarPopoverRef = useRef<HTMLDivElement>(null)
  const [sidebarPopoverOverlaps, setSidebarPopoverOverlaps] = useState(false)
  useLayoutEffect(() => {
    if (!sidebarCollapsed || !sidebarHovered) {
      setSidebarPopoverOverlaps(false)
      return
    }
    setSidebarPopoverOverlaps(overlapsBrowserViewport(sidebarPopoverRef.current?.getBoundingClientRect() ?? null))
  }, [sidebarCollapsed, sidebarHovered])
  useBrowserOcclusion(sidebarCollapsed && sidebarHovered && sidebarPopoverOverlaps, 'overlay')

  // The docked panels in the order they fill the grid: column by column, so the last
  // column's panels stretch over the rows the others left (three panels = two stacked
  // on the left, the third spanning the right column — never an empty cell).
  const dockedPanels: { key: string; node: ReactNode }[] = []
  if (filesPanel && !filesFull) dockedPanels.push({ key: 'files', node: <div className="files-panel-host" ref={attachFilesHost} /> })
  if (previewPanel && !previewFull) dockedPanels.push({ key: 'preview', node: previewPanel })
  if (tasksPanel && !tasksFull) dockedPanels.push({ key: 'tasks', node: tasksPanel })
  if (subagentPanel && !subagentsFull) dockedPanels.push({ key: 'subagents', node: subagentPanel })
  if (gitPanel && !gitFull) dockedPanels.push({ key: 'git', node: gitPanel })
  const dockedLayout = rightPanelsLayout(dockedPanels.length)
  const rowSplits = rightPanelsRowSplits(dockedLayout)
  // Row heights are fractions of the grid's track space: equal until a boundary
  // between two panels of the same column is dragged.
  const [rowFractions, setRowFractions] = useState<number[]>(() => evenRowFractions(dockedLayout.rows))
  useEffect(() => {
    setRowFractions(prev => (prev.length === dockedLayout.rows ? prev : evenRowFractions(dockedLayout.rows)))
  }, [dockedLayout.rows])
  const currentRowFractions = rowFractions.length === dockedLayout.rows ? rowFractions : evenRowFractions(dockedLayout.rows)
  const rightPanelsGridRef = useRef<HTMLDivElement>(null)
  const startRightPanelsRowDrag = useCallback((e: React.MouseEvent, boundary: number) => {
    const grid = rightPanelsGridRef.current
    if (!grid) return
    e.preventDefault()
    beginOcclusion('right-panels-row-resizer', 'overlay')
    const rows = currentRowFractions.length
    const gap = parseFloat(getComputedStyle(grid).rowGap) || 0
    const track = grid.getBoundingClientRect().height - gap * Math.max(0, rows - 1)
    if (track <= 0) {
      endOcclusion('right-panels-row-resizer')
      return
    }
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 12
    // A row never shrinks below one panel's chrome (6rem); a short window keeps both
    // rows visible instead of letting the clamp eat the whole track.
    const minFraction = Math.min((6 * rem) / track, 0.4)
    const start = currentRowFractions
    const startY = e.clientY
    document.body.classList.add('row-resizing')
    const onMove = (ev: MouseEvent) => {
      const raw = (ev.clientY - startY) / track
      const delta = Math.min(Math.max(raw, minFraction - start[boundary - 1]), start[boundary] - minFraction)
      const next = [...start]
      next[boundary - 1] = start[boundary - 1] + delta
      next[boundary] = start[boundary] - delta
      setRowFractions(next)
    }
    const onUp = () => {
      document.body.classList.remove('row-resizing')
      endOcclusion('right-panels-row-resizer')
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }, [currentRowFractions])

  return (
    <div className="app">
      <TitleBar
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={handleToggleSidebar}
        onMouseEnterBrand={handleMouseEnterBrand}
        onMouseLeaveBrand={handleMouseLeaveBrand}
        session={activePane ? (
          <SessionTitle
            name={activePane.agent.name}
            state={activePane.state}
            cwd={activePane.agent.cwd}
            onRemove={() => { if (activePath) handleRemovePane(activePath, activePane.agent.id) }}
          />
        ) : undefined}
        tools={(
          <PanelToolbar
            projectPath={activePath}
            sessionReady={!!activeSessionId && activeSessionId !== DRAFT_SESSION_ID}
            subagentsAvailable={projectSubagents.length > 0}
            subagentsOpen={subagentsShown}
            paneOpen={paneOpen}
            paneAvailable={!!activePath && !!activeRuntime}
            tasksOpen={!!activeSessionId && tasksOpenFor === activeSessionId}
            browserAgentActive={!!activeSessionId && browserAgentActiveIds.has(activeSessionId)}
            filesOpen={!!activePath && filesOpenFor === activePath}
            previewOpen={previewOpen}
            previewAvailable={previewTabs.tabs.length > 0}
            gitOpen={!!activePath && gitOpenFor === activePath}
            onToggleSubagents={() => {
              if (activeSessionId && activeSessionId !== DRAFT_SESSION_ID) {
                const current = sessionPanelsMap[activeSessionId]?.subagentsHidden ?? false
                updateSessionPanels(activeSessionId, { subagentsHidden: !current })
              }
            }}
            onTogglePane={handleTogglePane}
            onToggleTasks={() => {
              if (!activeSessionId || activeSessionId === DRAFT_SESSION_ID) return
              setTasksFull(false)
              const current = sessionPanelsMap[activeSessionId]?.tasks ?? false
              updateSessionPanels(activeSessionId, { tasks: !current })
            }}
            onToggleFiles={() => {
              if (!activePath) return
              if (filesOpenFor) {
                requestCloseFiles()
                return
              }
              setFilesFull(false)
              updatePanels(activePath, { files: true })
            }}
            onTogglePreview={handlePreviewToggle}
            onToggleGit={handleToggleGit}
          />
        )}
      />
      {sidebarCollapsed && sidebarHovered && (
        <div
          className="sidebar-popover"
          ref={sidebarPopoverRef}
          onMouseEnter={handleMouseEnterBrand}
          onMouseLeave={handleMouseLeaveBrand}
        >
          <Sidebar
            collapsed={false}
            workspaces={workspaces}
            needsInput={needsInput}
            activePath={activePath}
            runtimes={runtimes}
            activeSessionByPath={activeSessionByPath}
            onOpen={openWorkspace}
            onRemove={removeWorkspace}
            onRefresh={refreshWorkspaces}
            onNewSession={onNewSession}
            onSelectSession={(path, id) => {
              onSelectSession(path, id)
              setSidebarHovered(false)
            }}
            onRenameSession={onRenameSession}
            onDeleteSession={onDeleteSession}
            onStopSession={onStopSession}
            onOpenSettings={() => { setSettingsTab('providers'); setShowSettings(true); setSidebarHovered(false) }}
            onOpenProviders={() => { setSettingsTab('providers'); setShowSettings(true); setSidebarHovered(false) }}
            onOpenGit={path => { handleOpenGit(path); setSidebarHovered(false) }}
            onCheckUpdate={handleCheckUpdate}
            updateChecking={updateChecking}
            onReorder={handleReorderWorkspaces}
          />
        </div>
      )}
      <div className="app-body">
        {!sidebarCollapsed && (
          <Sidebar
            collapsed={false}
            workspaces={workspaces}
            needsInput={needsInput}
            activePath={activePath}
            runtimes={runtimes}
            activeSessionByPath={activeSessionByPath}
            onOpen={openWorkspace}
            onRemove={removeWorkspace}
            onRefresh={refreshWorkspaces}
            onNewSession={onNewSession}
            onSelectSession={onSelectSession}
            onRenameSession={onRenameSession}
            onDeleteSession={onDeleteSession}
            onStopSession={onStopSession}
            onOpenSettings={() => { setSettingsTab('providers'); setShowSettings(true) }}
            onOpenProviders={() => { setSettingsTab('providers'); setShowSettings(true) }}
            onOpenGit={handleOpenGit}
            onCheckUpdate={handleCheckUpdate}
            updateChecking={updateChecking}
            onReorder={handleReorderWorkspaces}
          />
        )}
        <main className={((filesOpenFor ? 1 : 0) + (previewOpen ? 1 : 0) + (tasksOpenFor ? 1 : 0) + (paneOpen ? 1 : 0) + (subagentsShown ? 1 : 0) + (gitOpenFor ? 1 : 0)) > 0 ? 'main files-open' : 'main'}>
          {/* Each panel renders in one of two places: expanded (`full`) panels are
              direct children of `.main` so they overlay the whole pane area, the
              docked ones share the right-hand grid below. Defined once here and
              placed by the `full` flag. */}
          <div className="main-panes">
            {activePath && runtimes[activePath] && (
              <div className="workspace-active">
                <WorkspaceView
                  runtime={runtimes[activePath]}
                  backgrounds={backgrounds}
                  activeSessionByPath={activeSessionByPath}
                  onActiveChange={handleWorkspaceActiveChange}
                  onSendDraftMessage={onSendDraftMessage}
                  onToggleTerminal={handleFocusTerminal}
                  onTogglePane={handleTogglePane}
                  onToggleBrowser={handleFocusBrowser}
                  onRunCommand={handleRunCommand}
                  onOpenSubagent={handleOpenSubagent}
                  onOpenTasks={handleOpenTasks}
                  onOpenGit={handleOpenGit}
                  projects={projectOptions}
                  onSelectProject={onNewSession}
                  onChooseFolder={handleChooseFolder}
                  onStartFromScratch={handleStartFromScratch}
                />
              </div>
            )}
            {/* Hidden projects stay mounted (display:none) so their ChatPanels keep
              consuming ChatEvents and the transcript stays live — every session of
              a kept-alive project keeps running too. */}
            {keepAliveOrder
              .filter(p => p !== activePath && runtimes[p])
              .map(p => (
                <div className="workspace-hidden" key={p} aria-hidden="true">
                  <WorkspaceView
                    runtime={runtimes[p]}
                    backgrounds={backgrounds}
                    activeSessionByPath={activeSessionByPath}
                    onActiveChange={handleWorkspaceActiveChange}
                    onSendDraftMessage={onSendDraftMessage}
                    onToggleTerminal={handleFocusTerminal}
                    onTogglePane={handleTogglePane}
                    onToggleBrowser={handleFocusBrowser}
                    onRunCommand={handleRunCommand}
                    onOpenSubagent={handleOpenSubagent}
                    onOpenTasks={handleOpenTasks}
                    onOpenGit={handleOpenGit}
                    projects={projectOptions}
                    onSelectProject={onNewSession}
                    onChooseFolder={handleChooseFolder}
                    onStartFromScratch={handleStartFromScratch}
                  />
                </div>
              ))}
          </div>
          {paneOpen && activePath && activeRuntime && activePaneKey && (
            <WorkspacePane
              key={activePaneKey}
              agentId={activePaneAgentId}
              projectPath={activePath}
              state={paneState}
              onChange={update => updatePane(activePaneKey, update)}
              maximized={paneMaximized}
              onToggleMaximize={() => setPaneMaximized(v => !v)}
              terminals={activePaneAgentId ? (terminalsBySession[activePaneAgentId] ?? []) : []}
              browserTabs={activePaneAgentId ? (browserTabsBySession[activePaneAgentId] ?? []) : []}
              error={paneError}
              onDismissError={() => setPaneError(null)}
              onError={message => setPaneError(message)}
              onNew={kind => handleNewPaneTab(activePaneKey, kind)}
              onCloseTabs={keys => void closePaneTabs(activePaneKey, keys)}
              onOpenBrowser={(agentId, tabId) => void openBrowserTab(agentId, tabId)}
            />
          )}
          {filesPanel && filesFull && <div className="files-panel-slot" ref={attachFilesHost} />}
          {previewPanel && previewFull && previewPanel}
          {tasksPanel && tasksFull && tasksPanel}
          {subagentPanel && subagentsFull && subagentPanel}
          {gitPanel && gitFull && gitPanel}
          {dockedPanels.length > 0 && (() => {
            const containerWidth = Math.max(
              rightPanelsWidth,
              dockedLayout.cols * 360
            )
            const gap = 'var(--panels-gap)'
            const columnWidth = 100 / dockedLayout.cols
            return (
              <div className="right-panels-container" style={{ width: containerWidth }}>
                <div className="right-panels-resizer" onMouseDown={startRightPanelsDrag} title="Drag to resize panels" />
                <div
                  className="right-panels-grid"
                  ref={rightPanelsGridRef}
                  style={{
                    gridTemplateColumns: `repeat(${dockedLayout.cols}, 1fr)`,
                    gridTemplateRows: currentRowFractions.map(f => `${f}fr`).join(' ')
                  }}
                >
                  {dockedPanels.map((panel, i) => (
                    <div className="right-panel-cell" key={panel.key} style={placementStyle(dockedLayout.placements[i])}>
                      {panel.node}
                    </div>
                  ))}
                </div>
                {rowSplits.map(split => {
                  const before = currentRowFractions.slice(0, split.row).reduce((a, b) => a + b, 0)
                  return (
                    <div
                      key={`${split.col}:${split.row}`}
                      className="right-panels-row-resizer"
                      title="Drag to resize panels"
                      style={{
                        top: `calc((100% - ${dockedLayout.rows - 1} * ${gap}) * ${before} + ${split.row - 1} * ${gap})`,
                        left: `calc(${(split.col - 1) * columnWidth}% + ${split.col - 1} * ${gap})`,
                        width: `calc(${columnWidth}% - ${gap})`
                      }}
                      onMouseDown={e => startRightPanelsRowDrag(e, split.row)}
                    />
                  )
                })}
              </div>
            )
          })()}
        </main>
      </div>
      <StatusBar
        workspaceName={activeRuntime?.workspace.name ?? null}
        projectPath={activeRuntime?.workspace.projectPath ?? null}
        git={activeRuntime?.git ?? null}
        agents={activeRuntime?.agents ?? []}
        browser={browser}
        browserBackend={browserBackend}
        update={updateStatus}
        onUpdateClick={() => setUpdateDialogOpen(true)}
        onBrowserClick={() => setBrowserDialogOpen(true)}
        onGitClick={activeRuntime ? handleToggleGit : undefined}
      />
      {filesPanel && createPortal(filesPanel, filesHost)}
      {confirmCloseFiles && (
        <ConfirmDialog
          title="Discard unsaved changes"
          message="Some open files have unsaved changes. Close the Files panel and discard them?"
          confirmLabel="Discard"
          onConfirm={() => {
            setConfirmCloseFiles(false)
            closeFilesPanel()
          }}
          onCancel={() => {
            setConfirmCloseFiles(false)
            // Keeping the edits after a project switch means going back to them.
            if (filesOpenFor && filesOpenFor !== activePath && workspaces.some(w => w.projectPath === filesOpenFor)) {
              activateRef.current(filesOpenFor)
            }
          }}
        />
      )}
      {browserDialogOpen && (
        <BrowserDialog status={browser} onClose={() => setBrowserDialogOpen(false)} onSaved={refreshBrowserBackend} />
      )}
      {installGuide && (
        <InstallGuideDialog guide={installGuide} onClose={() => setInstallGuide(null)} />
      )}
      {updateDialogOpen && (updateStatus?.type === 'update-available' || updateStatus?.type === 'downloaded' || updateStatus?.type === 'download-progress') && (
        <UpdateDialog
          status={updateStatus}
          onClose={() => setUpdateDialogOpen(false)}
          onInstall={() => void window.api.installUpdate()}
          onCancelInstall={() => void window.api.cancelUpdateInstall()}
        />
      )}
      {updateToast && (
        <UpdateToast
          version={updateToast}
          onRestart={() => void window.api.installUpdate()}
          onOpen={() => setUpdateDialogOpen(true)}
          onDismiss={() => {
            dismissedUpdateRef.current = updateToast
            setUpdateToast(null)
          }}
        />
      )}
      {upToDateOpen && (
        <UpToDateDialog version={updateStatus?.type === 'up-to-date' ? updateStatus.currentVersion : undefined} onClose={() => setUpToDateOpen(false)} />
      )}
      {showSettings && (
        <SettingsDialog
          onClose={() => setShowSettings(false)}
          projectPath={activePath ?? undefined}
          initialTab={settingsTab}
          agentId={activeRuntime?.workspace.agents[0]?.id}
        />
      )}
    </div>
  )
}

function UpToDateDialog({ version, onClose }: { version?: string; onClose: () => void }) {
  return (
    <BaseModal
      title="Update"
      onClose={onClose}
      size="sm"
      actions={<button className="btn" onClick={onClose}>Close</button>}
    >
      <p className="settings-hint">
        This is the latest version{version ? ` (v${version})` : ''}.
      </p>
    </BaseModal>
  )
}
