import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ExternalLink, Globe, Maximize2, Minimize2, RotateCw, SquareTerminal, X } from 'lucide-react'
import type { TerminalInfo } from '@shared/types'
import type { BrowserTabInfo } from '@shared/browser-types'
import { browserTabTitle } from '../browser/BrowserTabBody'
import { beginOcclusion, endOcclusion } from '../common/useBrowserOcclusion'
import PaneTabStrip, { stepTabKey, type PaneContextAction, type PaneNewKind, type PaneStripTab } from './PaneTabStrip'
import PaneTabBody from './PaneTabBody'
import { PaneToolbarContext } from './PaneToolbar'
import { activate, move, tabKey, type PaneState, type PaneTabRef } from './pane-tabs'

export const PANE_MIN_WIDTH = 320
export const PANE_BROWSER_MIN_WIDTH = 640
const PANE_MAX_WIDTH = 1600
const DEFAULT_PANE_WIDTH = 480
const CHAT_MIN_WIDTH_REM = 30
const WIDTH_KEY = 'meow.pane.width'

function readWidth(): number {
  const stored = Number(localStorage.getItem(WIDTH_KEY))
  return Number.isFinite(stored) && stored >= PANE_MIN_WIDTH && stored <= PANE_MAX_WIDTH ? stored : DEFAULT_PANE_WIDTH
}

// The chat keeps at least this much room when the pane is dragged wider.
function chatMinWidthPx(): number {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 12
  return CHAT_MIN_WIDTH_REM * rem
}

interface Props {
  /** Null in a draft session: terminals, browser pages and tasks need a real session. */
  agentId: string | null
  projectPath: string
  state: PaneState
  onChange: (update: (state: PaneState) => PaneState) => void
  maximized: boolean
  onToggleMaximize: () => void
  terminals: TerminalInfo[]
  browserTabs: BrowserTabInfo[]
  error: string | null
  onDismissError: () => void
  onError: (message: string) => void
  onNew: (kind: PaneNewKind) => void
  onCloseTabs: (keys: string[]) => void
  onOpenBrowser: (agentId: string, tabId: number) => void
}

export default function WorkspacePane({
  agentId, projectPath, state, onChange, maximized, onToggleMaximize, terminals, browserTabs, error, onDismissError, onError,
  onNew, onCloseTabs, onOpenBrowser
}: Props) {
  const rootRef = useRef<HTMLElement>(null)
  const [toolbarHost, setToolbarHost] = useState<HTMLElement | null>(null)
  const [width, setWidth] = useState(readWidth)
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null)
  useEffect(() => { localStorage.setItem(WIDTH_KEY, String(width)) }, [width])

  const activeTab = state.tabs.find(tab => tabKey(tab) === state.active) ?? null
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
        const info = terminals.find(t => t.id === tab.id)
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
        const info = browserTabs.find(t => t.id === tab.id)
        const title = browserTabTitle(info)
        const agentOwned = info?.control === 'agent' || info?.control === 'approval'
        return {
          key,
          kind: 'browser',
          title,
          label: title,
          icon: agentOwned
            ? <span className="browser-tab-dot agent" role="img" aria-label="Meow is using this tab" />
            : <Globe size={14} aria-hidden="true" />
        }
      }
      default:
        return { key, kind: tab.kind, label: key, title: key, icon: null }
    }
  }

  const contextActions = (key: string): PaneContextAction[] => {
    const tab = state.tabs.find(candidate => tabKey(candidate) === key)
    if (tab?.kind === 'browser') {
      const info = browserTabs.find(t => t.id === tab.id)
      const fail = (err: unknown) => onError(err instanceof Error ? err.message : String(err))
      return [
        {
          id: 'reload',
          label: 'Reload',
          icon: <RotateCw size={16} aria-hidden="true" />,
          onSelect: () => void window.api.browserTabHistory(tab.id, 'reload').catch(fail)
        },
        {
          id: 'external',
          label: 'Open in default browser',
          icon: <ExternalLink size={16} aria-hidden="true" />,
          disabled: !info || !/^https?:/i.test(info.url),
          onSelect: () => { if (info) void window.api.browserOpenExternal(info.url).catch(fail) }
        }
      ]
    }
    if (tab?.kind !== 'terminal') return []
    const info = terminals.find(t => t.id === tab.id)
    return [
      {
        id: 'rename',
        label: 'Rename',
        onSelect: () => setRenaming({ id: tab.id, value: info?.userTitle || info?.title || '' })
      },
      {
        id: 'restart',
        label: 'Restart',
        onSelect: () => void window.api.terminalRestart(tab.id).catch(err => onError(err instanceof Error ? err.message : String(err)))
      },
      { id: 'kill', label: 'Kill', danger: true, onSelect: () => onCloseTabs([key]) }
    ]
  }

  const startDrag = (e: React.MouseEvent) => {
    e.preventDefault()
    beginOcclusion('pane-resizer', 'overlay')
    const startX = e.clientX
    const startWidth = rootRef.current?.getBoundingClientRect().width ?? width
    const mainWidth = document.querySelector('.main')?.getBoundingClientRect().width ?? window.innerWidth
    const maxWidth = Math.max(minWidth, Math.min(PANE_MAX_WIDTH, mainWidth - chatMinWidthPx()))
    const onMove = (ev: MouseEvent) => {
      setWidth(Math.min(maxWidth, Math.max(minWidth, startWidth + startX - ev.clientX)))
    }
    const onUp = () => {
      endOcclusion('pane-resizer')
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

  const newDisabled: Partial<Record<PaneNewKind, string>> = agentId
    ? {}
    : { terminal: 'Unavailable in draft sessions', browser: 'Unavailable in draft sessions', tasks: 'Unavailable in draft sessions' }

  let body: ReactNode = null
  if (activeTab) {
    body = (
      <PaneTabBody
        tab={activeTab}
        agentId={agentId}
        projectPath={projectPath}
        terminals={terminals}
        browserTabs={browserTabs}
        onOpenBrowser={onOpenBrowser}
        onError={onError}
      />
    )
  } else {
    body = (
      <div className="files-empty pane-empty">
        <div className="files-empty-title">No open tabs</div>
        <div className="pane-empty-actions">
          <button className="btn" disabled={!agentId} title={agentId ? undefined : newDisabled.terminal} onClick={() => onNew('terminal')}>
            New terminal
          </button>
          <button className="btn" disabled={!agentId} title={agentId ? undefined : newDisabled.browser} onClick={() => onNew('browser')}>
            New browser tab
          </button>
        </div>
      </div>
    )
  }

  return (
    <section
      ref={rootRef}
      className={`workspace-pane${maximized ? ' maximized' : ''}`}
      style={maximized ? undefined : { width, minWidth }}
      aria-label="Pane"
      onKeyDownCapture={onKeyDownCapture}
    >
      {!maximized && <div className="pane-resizer" onMouseDown={startDrag} title="Drag to resize pane" />}
      <div className="pane-head">
        <PaneTabStrip
          tabs={state.tabs.map(describe)}
          activeKey={state.active}
          onSelect={key => onChange(s => activate(s, key))}
          onClose={onCloseTabs}
          onMove={(key, to) => onChange(s => move(s, key, to))}
          onNew={onNew}
          newDisabled={newDisabled}
          contextActions={contextActions}
          onDoubleClick={key => {
            const tab = state.tabs.find(candidate => tabKey(candidate) === key)
            if (tab?.kind === 'terminal') {
              const info = terminals.find(t => t.id === tab.id)
              setRenaming({ id: tab.id, value: info?.userTitle || info?.title || '' })
            }
          }}
        />
      </div>
      <div className="pane-toolbar">
        <div className="pane-toolbar-slot" ref={setToolbarHost} />
        <div className="pane-toolbar-actions">
          <button
            className="icon-btn"
            title={maximized ? 'Restore size' : 'Maximize'}
            aria-label={maximized ? 'Restore size' : 'Maximize pane'}
            onClick={onToggleMaximize}
          >
            {maximized ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
          </button>
        </div>
      </div>
      {error && (
        <div className="terminal-error-bar" role="alert">
          <span className="terminal-error-text">{error}</span>
          <button className="icon-btn" onClick={onDismissError} aria-label="Dismiss error">
            <X size={12} aria-hidden="true" />
          </button>
        </div>
      )}
      <div className="pane-content">
        <div className="pane-body">
          <PaneToolbarContext.Provider value={toolbarHost}>{body}</PaneToolbarContext.Provider>
        </div>
      </div>
    </section>
  )
}
