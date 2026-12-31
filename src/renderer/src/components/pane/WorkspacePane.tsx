import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ReactNode } from 'react'
import { Activity, GitBranch, Globe, PanelRightClose, PanelRightOpen, SquareTerminal, X } from '../icons'
import type { TerminalInfo } from '@shared/types'
import type { BrowserTabInfo } from '@shared/browser-types'
import { SubagentStatusIcon, subagentTitle } from '../chat/SubagentOverlay'
import { useSubagents } from '../chat/subagentStore'
import { browserTabTitle } from '../browser/BrowserTabBody'
import { beginOcclusion, endOcclusion } from '../common/useBrowserOcclusion'
import FileIcon from '../files/file-icon'
import FilesSidebar from '../files/FilesSidebar'
import { baseName } from '../files/file-path'
import PaneMaximizeButton from './PaneMaximizeButton'
import PaneTabStrip, { stepTabKey, type PaneContextAction, type PaneNewKind, type PaneStripTab } from './PaneTabStrip'
import PaneTabBody from './PaneTabBody'
import PaneLauncher, { type PaneLauncherAction } from './PaneLauncher'
import { PaneToolbarContext } from './PaneToolbar'
import { activate, move, openTab, promote, setFileView, setFilesSidebar, filesSidebarVisible, showFiles, tabKey, togglePinned, type PaneState, type PaneTabRef } from './pane-tabs'
import type { FileBuffer } from './file-buffers'
import { useT } from '../../i18n'

export const PANE_MIN_WIDTH = 320
export const PANE_BROWSER_MIN_WIDTH = 640
const PANE_MAX_WIDTH = 1600
const DEFAULT_PANE_WIDTH = 480
// Room the composer needs to show every button on one row, plus the gap beside the pane.
const CHAT_MIN_WIDTH_REM = 39
const WIDTH_KEY = 'meow.pane.width'

function readWidth(): number {
  const stored = Number(localStorage.getItem(WIDTH_KEY))
  return Number.isFinite(stored) && stored >= PANE_MIN_WIDTH && stored <= PANE_MAX_WIDTH ? stored : DEFAULT_PANE_WIDTH
}

// The stored width is a preference: a smaller window caps the pane without overwriting it, so the
// width comes back with the room. On a very narrow window the pane still keeps PANE_MIN_WIDTH.
const PANE_FIT_WIDTH = `max(${PANE_MIN_WIDTH}px, calc(100% - ${CHAT_MIN_WIDTH_REM}rem))`

function maxPaneWidthPx(main: HTMLElement | null): number {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 12
  const style = main && getComputedStyle(main)
  const room = main && style
    ? main.getBoundingClientRect().width - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0)
    : window.innerWidth
  return Math.max(PANE_MIN_WIDTH, Math.min(PANE_MAX_WIDTH, room - CHAT_MIN_WIDTH_REM * rem))
}

interface Props {
  /** Null in a draft session: terminals, browser pages and tasks need a real session. */
  agentId: string | null
  projectPath: string
  state: PaneState
  onChange: (update: (state: PaneState) => PaneState) => void
  maximized: boolean
  terminals: TerminalInfo[]
  browserTabs: BrowserTabInfo[]
  /** The Tasks tab body; null when the active tab is not Tasks. */
  tasks: ReactNode
  /** Unsaved-edit buffers of this pane's project, by absolute path. */
  fileBuffers: Record<string, FileBuffer>
  onBufferChange: (path: string, buffer: FileBuffer) => void
  error: string | null
  onDismissError: () => void
  onError: (message: string) => void
  onNew: (kind: PaneNewKind) => void
  onCloseTabs: (keys: string[]) => void
  onOpenBrowser: (agentId: string, tabId: number) => void
  /** Runs a shell command from a markdown fence (the sub-agent pane's feed). */
  onRunCommand?: (command: string) => void
  /** Bumped by the app-level Files shortcut: focus the sidebar filter. */
  filesFocusToken?: number
  /**
   * Where the tab strip renders: the title bar's pane slot. Undefined renders it inline above the
   * toolbar; null means the slot is not mounted yet, so nothing renders for that frame.
   */
  stripHost?: HTMLElement | null
  /** Maximize button of the inline strip; the title bar has its own. */
  onToggleMaximize?: () => void
  /** Narrow window: the pane covers the chat instead of docking beside it, with its own header. */
  overlay?: boolean
  /** Close button of the overlay header (the title-bar toggle is hidden behind the overlay). */
  onClosePane?: () => void
}

export default function WorkspacePane({
  agentId, projectPath, state, onChange, maximized, terminals, browserTabs, tasks, fileBuffers, onBufferChange, error, onDismissError, onError,
  onNew, onCloseTabs, onOpenBrowser, onRunCommand, filesFocusToken = 0, stripHost, onToggleMaximize,
  overlay = false, onClosePane
}: Props) {
  const t = useT()
  // Live sub-agent records (status icons and tab labels) come from the store,
  // so a running sub-agent's tab keeps updating without the app re-rendering.
  const subagents = useSubagents(agentId)
  const rootRef = useRef<HTMLElement>(null)
  // An overlay covers the chat and is always full-bleed; the maximize toggle only applies to a docked pane.
  const fullBleed = maximized || overlay
  const [toolbarHost, setToolbarHost] = useState<HTMLElement | null>(null)
  const [width, setWidth] = useState(readWidth)
  const [filterFocus, setFilterFocus] = useState(0)
  // The app-wide counter predates this mount: only later bumps should focus the filter.
  const filesFocusBase = useRef(filesFocusToken)
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null)
  useEffect(() => { localStorage.setItem(WIDTH_KEY, String(width)) }, [width])

  // The title-bar slot spans from this pane's left edge to the title-bar tools. Its width is written
  // straight to the DOM before paint (not through React state), so a drag moves both in one frame.
  //
  // Measure the space the tools RESERVE (their width + the caption-strip margin), never their current
  // left edge: the slot's own width feeds back into the bar's layout, so once the row overflows the
  // tools are pushed right, the next measurement reads a wider slot, and it creeps further right —
  // far enough to slide the buttons under the OS-painted caption strip. The reserved width does not
  // depend on the slot, so this measurement is stable. Keep the fractional result: rounding to whole
  // pixels shifted the slot's left border up to 0.5px off the pane's border below.
  const syncStripHost = useCallback(() => {
    const el = rootRef.current
    if (!el || !stripHost) return
    const bar = stripHost.parentElement
    const tools = stripHost.nextElementSibling as HTMLElement | null
    const barRight = (bar ?? stripHost).getBoundingClientRect().right
    const reserved = tools
      ? tools.getBoundingClientRect().width + (parseFloat(getComputedStyle(tools).marginRight) || 0)
      : 0
    stripHost.style.width = `${Math.max(0, barRight - reserved - el.getBoundingClientRect().left)}px`
  }, [stripHost])
  useLayoutEffect(syncStripHost)
  useLayoutEffect(() => {
    const el = rootRef.current
    if (!el || !stripHost) return
    const ro = new ResizeObserver(syncStripHost)
    ro.observe(el)
    const tools = stripHost.nextElementSibling
    if (tools) ro.observe(tools)
    window.addEventListener('resize', syncStripHost)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', syncStripHost)
    }
  }, [stripHost, syncStripHost])

  // A theme flip can move the pane without resizing it (the title bar height and
  // the app-body padding change), and ResizeObserver only reports size changes.
  // Re-measure the title-bar slot once the new theme's layout is committed.
  useEffect(() => {
    const observer = new MutationObserver(() => requestAnimationFrame(syncStripHost))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [syncStripHost])

  const activeTab = state.tabs.find(tab => tabKey(tab) === state.active) ?? null
  // Only file / browser / git bodies fill the toolbar slot; terminal, Tasks and
  // sub-agent tabs used to leave an empty header row above their content.
  const toolbarVisible = Boolean(activeTab && (activeTab.kind === 'file' || activeTab.kind === 'browser' || activeTab.kind === 'git'))
  const minWidth = activeTab?.kind === 'browser' ? PANE_BROWSER_MIN_WIDTH : PANE_MIN_WIDTH
  const keys = useMemo(() => state.tabs.map(tabKey), [state.tabs])

  const commitRename = useCallback((id: string, value: string) => {
    setRenaming(null)
    void window.api.terminalRename(id, value.trim() || null).catch(err => onError(err instanceof Error ? err.message : String(err)))
  }, [onError])

  const describe = (tab: PaneTabRef): PaneStripTab => {
    const key = tabKey(tab)
    switch (tab.kind) {
      case 'terminal': {
        const info = terminals.find(term => term.id === tab.id)
        const title = info?.userTitle || info?.title || 'Terminal'
        const exited = info?.status === 'exited'
        return {
          key,
          kind: 'terminal',
          title,
          icon: <SquareTerminal size={14} aria-hidden="true" />,
          label: renaming?.id === tab.id ? (
            <input
              type="text"
              className="terminal-tab-rename-input"
              value={renaming.value}
              autoFocus
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setRenaming({ id: tab.id, value: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename(tab.id, renaming.value)
                else if (e.key === 'Escape') setRenaming(null)
              }}
              onBlur={() => commitRename(tab.id, renaming.value)}
            />
          ) : (
            <>
              {title}
              {exited && info?.exitCode !== undefined && <span className="terminal-tab-exit-code"> ({info.exitCode})</span>}
            </>
          )
        }
      }
      case 'browser': {
        const info = browserTabs.find(browserTab => browserTab.id === tab.id)
        const title = browserTabTitle(info)
        const agentOwned = info?.control === 'agent' || info?.control === 'approval'
        return {
          key,
          kind: 'browser',
          title,
          label: title,
          icon: agentOwned
            ? <span className="browser-tab-dot agent" role="img" aria-label={t('Meow is using this tab')} />
            : <Globe size={14} aria-hidden="true" />
        }
      }
      case 'file': {
        const name = baseName(tab.path)
        return {
          key,
          kind: 'file',
          title: tab.path,
          label: name,
          icon: <FileIcon name={name} size={14} />,
          preview: tab.preview,
          pinned: tab.pinned,
          dirty: !!fileBuffers[tab.path] && fileBuffers[tab.path].content !== fileBuffers[tab.path].saved
        }
      }
      case 'tasks':
        return { key, kind: 'tasks', title: t('Background tasks'), label: t('Background tasks'), icon: <Activity size={14} aria-hidden="true" /> }
      case 'git':
        return { key, kind: 'git', title: 'Git', label: 'Git', icon: <GitBranch size={14} aria-hidden="true" /> }
      case 'subagent': {
        const item = subagents.find(i => i.taskId === tab.taskId)
        const label = item ? subagentTitle(item) : `sub-agent ${tab.taskId.slice(0, 6)}`
        return {
          key,
          kind: 'subagent',
          title: tab.taskId,
          label,
          icon: item ? <SubagentStatusIcon state={item.state} /> : null
        }
      }
    }
  }

  const contextActions = (key: string): PaneContextAction[] => {
    const tab = state.tabs.find(candidate => tabKey(candidate) === key)
    if (tab?.kind === 'browser') {
      const info = browserTabs.find(browserTab => browserTab.id === tab.id)
      const fail = (err: unknown) => onError(err instanceof Error ? err.message : String(err))
      return [
        {
          id: 'reload',
          label: t('Reload'),
          onSelect: () => void window.api.browserTabHistory(tab.id, 'reload').catch(fail)
        },
        {
          id: 'external',
          label: t('Open in default browser'),
          disabled: !info || !/^https?:/i.test(info.url),
          onSelect: () => { if (info) void window.api.browserOpenExternal(info.url).catch(fail) }
        }
      ]
    }
    if (tab?.kind === 'file') {
      const fail = (err: unknown) => onError(err instanceof Error ? err.message : String(err))
      return [
        {
          id: 'pin',
          label: tab.pinned ? t('Unpin') : t('Pin'),
          onSelect: () => onChange(s => togglePinned(s, tab.path))
        },
        {
          id: 'copy',
          label: t('Copy path'),
          onSelect: () => void navigator.clipboard.writeText(tab.path).catch(fail)
        },
        {
          id: 'reveal',
          label: t('Reveal in folder'),
          onSelect: () => void window.api.showFileInFolder(tab.path)
        },
        {
          id: 'editor',
          label: t('Open in editor'),
          onSelect: () => void window.api.openFileInEditor(tab.path)
        }
      ]
    }
    if (tab?.kind !== 'terminal') return []
    const info = terminals.find(term => term.id === tab.id)
    return [
      {
        id: 'rename',
        label: t('Rename'),
        onSelect: () => setRenaming({ id: tab.id, value: info?.userTitle || info?.title || '' })
      },
      {
        id: 'restart',
        label: t('Restart'),
        onSelect: () => void window.api.terminalRestart(tab.id).catch(err => onError(err instanceof Error ? err.message : String(err)))
      },
      { id: 'kill', label: t('Kill'), danger: true, onSelect: () => onCloseTabs([key]) }
    ]
  }

  // The resize edge runs through the title bar too; hovering or dragging either part lights the whole line.
  const [resizerHover, setResizerHover] = useState(false)
  const [resizing, setResizing] = useState(false)
  const resizerHot = resizerHover || resizing

  const startDrag = (e: React.MouseEvent) => {
    e.preventDefault()
    beginOcclusion('pane-resizer', 'overlay')
    setResizing(true)
    document.body.classList.add('pane-resizing')
    const startX = e.clientX
    const startWidth = rootRef.current?.getBoundingClientRect().width ?? width
    const maxWidth = maxPaneWidthPx(document.querySelector<HTMLElement>('.main'))
    const onMove = (ev: MouseEvent) => {
      setWidth(Math.min(maxWidth, Math.max(minWidth, startWidth + startX - ev.clientX)))
    }
    const onUp = () => {
      endOcclusion('pane-resizer')
      setResizing(false)
      document.body.classList.remove('pane-resizing')
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const onKeyDownCapture = (e: React.KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return
    if (e.key === 'w' || e.key === 'W') {
      if (state.active === null) return
      e.preventDefault()
      e.stopPropagation()
      onCloseTabs([state.active])
    } else if (e.key === 'Tab') {
      e.preventDefault()
      e.stopPropagation()
      const next = stepTabKey(keys, state.active, e.shiftKey ? -1 : 1)
      if (next) onChange(s => activate(s, next))
    }
  }

  const handleBufferChange = useCallback((path: string, buffer: FileBuffer) => {
    onBufferChange(path, buffer)
    // An edited file stays: a later preview can never replace it.
    if (buffer.content !== buffer.saved) onChange(s => promote(s, path))
  }, [onBufferChange, onChange])

  const openFromSidebar = (path: string, permanent: boolean) => {
    onChange(s => openTab(s, { kind: 'file', path, view: 'source' }, { permanent }))
  }

  const newDisabled: Partial<Record<PaneNewKind, string>> = agentId
    ? {}
    : {
      terminal: t('Unavailable in draft sessions'),
      browser: t('Unavailable in draft sessions'),
      tasks: t('Unavailable in draft sessions')
    }

  let body: ReactNode = null
  if (activeTab) {
    body = (
      <PaneTabBody
        tab={activeTab}
        agentId={agentId}
        projectPath={projectPath}
        terminals={terminals}
        browserTabs={browserTabs}
        tasks={tasks}
        fileBuffers={fileBuffers}
        onBufferChange={handleBufferChange}
        onViewChange={(path, view) => onChange(s => setFileView(s, path, view))}
        onOpenBrowser={onOpenBrowser}
        onError={onError}
        onRunCommand={onRunCommand}
      />
    )
  } else {
    const openFiles = () => {
      onChange(st => setFilesSidebar(st, !st.filesSidebar))
      if (!state.filesSidebar) setFilterFocus(v => v + 1)
    }
    const onLauncher = (action: PaneLauncherAction) => {
      if (action === 'changes') onNew('git')
      else if (action === 'files') openFiles()
      else if (action === 'tasks') onNew('tasks')
      else onNew(action)
    }
    body = (
      <PaneLauncher
        disabled={{ terminal: newDisabled.terminal, browser: newDisabled.browser, tasks: newDisabled.tasks }}
        onAction={onLauncher}
      />
    )
  }

  const resizer = (className: string) => (
    <div
      className={`${className}${resizerHot ? ' hot' : ''}`}
      onMouseDown={startDrag}
      onMouseEnter={() => setResizerHover(true)}
      onMouseLeave={() => setResizerHover(false)}
      title={t('Drag to resize pane')}
    />
  )

  const strip = (
    <PaneTabStrip
      tabs={state.tabs.map(describe)}
      activeKey={state.active}
      onSelect={key => onChange(s => activate(s, key))}
      onClose={onCloseTabs}
      onMove={(key, to) => onChange(s => move(s, key, to))}
      onNew={onNew}
      onOpenFiles={() => {
        onChange(showFiles)
        setFilterFocus(v => v + 1)
      }}
      newDisabled={newDisabled}
      contextActions={contextActions}
      onDoubleClick={key => {
        const tab = state.tabs.find(candidate => tabKey(candidate) === key)
        if (tab?.kind === 'terminal') {
          const info = terminals.find(term => term.id === tab.id)
          setRenaming({ id: tab.id, value: info?.userTitle || info?.title || '' })
        } else if (tab?.kind === 'file') {
          onChange(s => promote(s, tab.path))
        }
      }}
    />
  )

  return (
    <section
      ref={rootRef}
      className={`workspace-pane${maximized ? ' maximized' : ''}${overlay ? ' overlay' : ''}`}
      style={fullBleed ? undefined : { width, minWidth: `min(${minWidth}px, ${PANE_FIT_WIDTH})`, maxWidth: PANE_FIT_WIDTH }}
      aria-label="Pane"
      onKeyDownCapture={onKeyDownCapture}
    >
      {!fullBleed && resizer('pane-resizer')}
      {stripHost === undefined || overlay ? (
        <div className="pane-head">
          {strip}
          {overlay && onClosePane && (
            <button className="icon-btn pane-overlay-close" title={t('Close pane')} aria-label={t('Close pane')} onClick={onClosePane}>
              <X size={14} aria-hidden="true" />
            </button>
          )}
          {!overlay && onToggleMaximize && <PaneMaximizeButton maximized={maximized} onToggle={onToggleMaximize} />}
        </div>
      ) : stripHost && createPortal(
        <>
          {!maximized && resizer('pane-resizer pane-resizer-titlebar')}
          <div className="pane-head pane-head-titlebar">{strip}</div>
        </>,
        stripHost
      )}
      <div className="pane-toolbar" hidden={!toolbarVisible}>
        <div className="pane-toolbar-slot" ref={setToolbarHost} />
        <div className="pane-toolbar-actions">
          {activeTab?.kind === 'file' && <button
            className={`icon-btn${state.filesSidebar ? ' active' : ''}`}
            title={t('Toggle file tree')}
            aria-label={t('Toggle file tree')}
            aria-pressed={state.filesSidebar}
            onClick={() => onChange(s => setFilesSidebar(s, !s.filesSidebar))}
          >
            {state.filesSidebar
              ? <PanelRightClose size={14} aria-hidden="true" />
              : <PanelRightOpen size={14} aria-hidden="true" />}
          </button>}
        </div>
      </div>
      {error && (
        <div className="terminal-error-bar" role="alert">
          <span className="terminal-error-text">{error}</span>
          <button className="icon-btn" onClick={onDismissError} aria-label={t('Dismiss error')}>
            <X size={12} aria-hidden="true" />
          </button>
        </div>
      )}
      <div className="pane-content">
        <div className="pane-body">
          <PaneToolbarContext.Provider value={toolbarHost}>{body}</PaneToolbarContext.Provider>
        </div>
        <FilesSidebar
          projectPath={projectPath}
          activePath={activeTab?.kind === 'file' ? activeTab.path : null}
          hidden={!filesSidebarVisible(state)}
          focusToken={filterFocus + filesFocusToken - filesFocusBase.current}
          onOpen={openFromSidebar}
        />
      </div>
    </section>
  )
}
