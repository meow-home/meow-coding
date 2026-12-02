import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  Copy, Download, GitBranch, Minus, Moon, Plus, RefreshCw, Search, Square, Sun, X
} from 'lucide-react'
import BaseDropdown from '../components/common/BaseDropdown'
import ConfirmDialog from '../components/ConfirmDialog'
import { browserPillLabel } from '../components/browserPillLabel'
import Ticker from './Ticker'
import QuickSettings from './QuickSettings'
import { getTheme, setTheme, subscribeTheme } from '../theme'
import type { ShellProps } from './ShellRoot'

function clockLabel(): string {
  const now = new Date()
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
}

export default function TopBar({ shell, onJump }: {
  shell: ShellProps
  onJump: (item: { projectPath: string; agentId: string }) => void
}) {
  const platform = window.api.platform
  const showCustomControls = platform === 'linux'
  const [clock, setClock] = useState(() => clockLabel())
  const theme = useSyncExternalStore(subscribeTheme, getTheme)
  const [maximized, setMaximized] = useState(false)
  const [roomMenu, setRoomMenu] = useState<{ path: string; x: number; y: number } | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null)
  const [draggedPath, setDraggedPath] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{ path: string; after: boolean } | null>(null)

  useEffect(() => {
    const timer = setInterval(() => setClock(clockLabel()), 15000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!showCustomControls) return
    void window.api.isWindowMaximized().then(setMaximized)
    return window.api.onWindowMaximizedChange(e => setMaximized(e.maximized))
  }, [showCustomControls])

  const toggleTheme = () => {
    setTheme(getTheme() === 'dark' ? 'light' : 'dark')
  }

  const pill = browserPillLabel(shell.browserBackend, shell.browser)
  const updateReady = shell.update?.type === 'downloaded' ? shell.update.version : null
  const updateAvailable = shell.update?.type === 'update-available' ? shell.update.version : null
  const updatePercent = shell.update?.type === 'download-progress' ? shell.update.percent : null
  const updateLabel = updateReady ? 'Restart' : updatePercent !== null ? `${updatePercent}%` : 'Update'
  const updateTitle = updateReady
    ? `v${updateReady} is downloaded — click to restart and apply it`
    : updatePercent !== null
      ? `Downloading the update (${updatePercent}%) — click for details`
      : `v${updateAvailable ?? ''} is available — click for details`

  const handleDragOver = (e: React.DragEvent, path: string) => {
    e.preventDefault()
    if (!draggedPath || draggedPath === path) return
    const rect = e.currentTarget.getBoundingClientRect()
    const after = e.clientX > rect.left + rect.width / 2
    setDropTarget(prev => (prev?.path === path && prev.after === after ? prev : { path, after }))
  }

  const handleDrop = (e: React.DragEvent, path: string) => {
    e.preventDefault()
    if (draggedPath && draggedPath !== path) {
      const paths = shell.rooms.map(room => room.path).filter(p => p !== draggedPath)
      const after = dropTarget?.path === path && dropTarget.after
      paths.splice(paths.indexOf(path) + (after ? 1 : 0), 0, draggedPath)
      shell.onReorderRooms(paths)
    }
    setDraggedPath(null)
    setDropTarget(null)
  }

  return (
    <header className={`shell-topbar shell-topbar-${platform}`}>
      <div className="shell-rooms">
        {shell.rooms.map(room => (
          <div
            key={room.path}
            draggable
            className={[
              'shell-room-slot',
              draggedPath === room.path ? 'dragging' : '',
              dropTarget?.path === room.path ? `drop-${dropTarget.after ? 'after' : 'before'}` : ''
            ].filter(Boolean).join(' ')}
            onDragStart={e => {
              setDraggedPath(room.path)
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('text/plain', room.path)
            }}
            onDragOver={e => handleDragOver(e, room.path)}
            onDragLeave={() => setDropTarget(prev => (prev?.path === room.path ? null : prev))}
            onDrop={e => handleDrop(e, room.path)}
            onDragEnd={() => { setDraggedPath(null); setDropTarget(null) }}
          >
            <button
              type="button"
              className={`shell-room ${room.path === shell.activePath ? 'on' : ''}`}
              title={room.path}
              onClick={() => shell.onOpenRoom(room.path)}
              onContextMenu={e => {
                e.preventDefault()
                setRoomMenu({ path: room.path, x: e.clientX, y: e.clientY })
              }}
            >
              <span className="shell-room-dot" style={{ background: room.color }} />
              <span className="shell-room-name">{room.name}</span>
              {room.runningCount > 0 && <small className="shell-room-count">{room.runningCount}</small>}
              {room.needsInput && <span className="shell-room-warn" title="Needs your reply/approval" />}
            </button>
          </div>
        ))}
        <button
          type="button"
          className="shell-room-add"
          title="Open a folder as a project"
          aria-label="Open a folder as a project"
          onClick={shell.onChooseFolder}
        >
          <Plus size={14} aria-hidden="true" />
        </button>
      </div>

      <Ticker items={shell.ticker} onJump={onJump} paused={shell.dnd} />

      <div className="shell-topbar-right">
        {shell.contextPercent !== null && (
          <span
            className="shell-context-meter"
            title={`Context ${shell.contextPercent}% used`}
          >
            <span>{shell.contextPercent}%</span>
            <span className="shell-context-bar" aria-hidden="true">
              <i style={{ width: `${Math.min(100, Math.max(0, shell.contextPercent))}%` }} />
            </span>
          </span>
        )}
        <button
          type="button"
          className="shell-search"
          title={`Search or run… (${platform === 'darwin' ? 'Cmd' : 'Ctrl'}+K)`}
          aria-label="Search or run"
          onClick={() => shell.onOpenPalette()}
        >
          <Search size={13} aria-hidden="true" />
          <span>Search</span>
          <kbd>{platform === 'darwin' ? 'Cmd K' : 'Ctrl K'}</kbd>
        </button>
        {shell.git?.branch && (
          <button
            type="button"
            className="shell-chip"
            title={`Git — ${shell.git.branch}${shell.git.dirtyCount > 0 ? ` · ${shell.git.dirtyCount} changed` : ''}`}
            onClick={shell.onToggleGit}
          >
            <GitBranch size={13} aria-hidden="true" />
            <span>{shell.git.branch}</span>
          </button>
        )}
        <button
          type="button"
          className={`shell-browser-dot ${pill.tone}`}
          title={pill.text}
          aria-label={pill.text}
          onClick={shell.onOpenBrowserDialog}
        >
          <span className="dot" aria-hidden="true" />
        </button>
        {(updateReady || updateAvailable || updatePercent !== null) && (
          <button type="button" className="shell-update" title={updateTitle} onClick={shell.onOpenUpdate}>
            <Download size={13} aria-hidden="true" />
            <span>{updateLabel}</span>
          </button>
        )}
        <button
          type="button"
          className="shell-icon-btn"
          title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          onClick={toggleTheme}
        >
          {theme === 'dark' ? <Sun size={15} aria-hidden="true" /> : <Moon size={15} aria-hidden="true" />}
        </button>
        <span className="shell-clock">{clock}</span>
        <QuickSettings dnd={shell.dnd} onToggleDnd={shell.onToggleDnd} onOpenSettings={shell.onOpenSettings} />
        {showCustomControls && (
          <div className="title-bar-controls shell-wincontrols" onDoubleClick={e => e.stopPropagation()}>
            <button className="title-bar-btn" aria-label="Minimize" onClick={() => void window.api.minimizeWindow()}>
              <Minus size={10} aria-hidden="true" />
            </button>
            <button
              className="title-bar-btn"
              aria-label={maximized ? 'Restore' : 'Maximize'}
              onClick={() => void window.api.toggleMaximizeWindow()}
            >
              {maximized ? <Copy size={10} aria-hidden="true" /> : <Square size={10} aria-hidden="true" />}
            </button>
            <button className="title-bar-btn title-bar-btn-close" aria-label="Close" onClick={() => void window.api.closeWindow()}>
              <X size={10} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      <BaseDropdown
        menuClassName="sidebar-menu-dropdown project-menu-dropdown"
        open={Boolean(roomMenu)}
        onOpenChange={open => { if (!open) setRoomMenu(null) }}
        anchorPoint={roomMenu ? { x: roomMenu.x, y: roomMenu.y } : undefined}
      >
        {roomMenu && (
          <>
            <span className="menu-head" title={roomMenu.path}>{roomMenu.path}</span>
            <button className="menu-item" onClick={() => { const path = roomMenu.path; setRoomMenu(null); shell.onNewSession(path) }}>
              <Plus size={16} aria-hidden="true" />
              New session
            </button>
            <button className="menu-item" onClick={() => { const path = roomMenu.path; setRoomMenu(null); shell.onOpenGit(path) }}>
              <GitBranch size={16} aria-hidden="true" />
              Open Git
            </button>
            <button className="menu-item" onClick={() => { setRoomMenu(null); shell.onRefresh() }}>
              <RefreshCw size={16} aria-hidden="true" />
              Refresh
            </button>
            <div className="menu-sep" aria-hidden="true" />
            <button
              className="menu-item danger"
              onClick={() => { const path = roomMenu.path; setRoomMenu(null); setConfirmRemove(path) }}
            >
              <X size={16} aria-hidden="true" />
              Remove project
            </button>
          </>
        )}
      </BaseDropdown>

      {confirmRemove && (
        <ConfirmDialog
          title="Remove Project"
          message={`Are you sure you want to remove "${shell.rooms.find(room => room.path === confirmRemove)?.name ?? confirmRemove}" from the shell? (Files on disk will not be deleted).`}
          confirmLabel="Remove"
          onConfirm={() => { shell.onRemoveRoom(confirmRemove); setConfirmRemove(null) }}
          onCancel={() => setConfirmRemove(null)}
        />
      )}
    </header>
  )
}
