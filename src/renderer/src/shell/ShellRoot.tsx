import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { BrowserStatusInfo } from '@shared/browser-types'
import type { GitStatus, UpdaterStatusEvent } from '@shared/types'
import TopBar from './TopBar'
import Shelf from './Shelf'
import Wallpaper from './Wallpaper'
import WindowLayer, { type ShellRoomView } from './WindowLayer'
import type { ShelfAvatar, TickerItem, WidgetUsage } from './session-activity'
import type { ToastItem } from './toast-queue'
import Widgets from './Widgets'
import Toasts from './Toasts'
import type { PaletteSectionId } from './palette-items'
import {
  emptyRoom,
  parseRoom,
  reduceRoomWindows,
  roomStorageKey,
  serializeRoom,
  syncRoomWindows,
  windowLaunch,
  type RoomAction,
  type RoomWindows,
  type WindowKind,
  type WorkArea
} from './window-manager'

export interface ShellRoom {
  path: string
  name: string
  /** Stable project color (`projectColor`). */
  color: string
  runningCount: number
  needsInput: boolean
}

export type ShellAppId = 'chat' | 'terminal' | 'browser' | 'files' | 'git' | 'tasks'

export interface ShellApp {
  id: ShellAppId
  label: string
}

/** Everything the shell needs from `App`, grouped so `App` builds it once. */
export interface ShellProps {
  rooms: ShellRoom[]
  /** One entry per mounted project: the room's window contents. */
  roomViews: ShellRoomView[]
  /** Live sessions for the top-bar ticker and the shelf avatars. */
  ticker: TickerItem[]
  avatars: ShelfAvatar[]
  avatarOverflow: number
  /** Context usage of the shown session, when it is known. */
  contextPercent: number | null
  /** Usage of every session loaded since launch (the Usage widget). */
  usage: WidgetUsage
  /** Bottom-left notices; classic keeps `UpdateToast` instead. */
  toasts: ToastItem[]
  onDismissToast: (id: string) => void
  onOpenToast: (toast: ToastItem) => void
  onReviewDiff: (toast: ToastItem) => void
  onRestartUpdate: () => void
  /** Do not disturb mutes toasts and stops the ticker. */
  dnd: boolean
  onToggleDnd: () => void
  /** Opens the command palette (the shelf overflow asks for the Sessions section). */
  onOpenPalette: (section?: PaletteSectionId | null) => void
  /** Switch room + select the session (the shell then focuses its chat window). */
  onJumpToSession: (projectPath: string, agentId: string) => void
  activePath: string | null
  git: GitStatus | null
  browser: BrowserStatusInfo | null
  browserBackend: 'builtin' | 'chrome'
  update: UpdaterStatusEvent | null
  updateChecking: boolean
  apps: ShellApp[]
  onOpenRoom: (path: string) => void
  onNewSession: (path: string) => void
  onOpenGit: (path: string) => void
  onRefresh: () => void
  onRemoveRoom: (path: string) => void
  onReorderRooms: (paths: string[]) => void
  onChooseFolder: () => void
  onToggleGit: () => void
  /** Writes the app's open flag for a launcher whose window does not exist yet. */
  onOpenApp: (id: ShellAppId, path: string, sessionId: string) => void
  onOpenBrowserDialog: () => void
  onOpenUpdate: () => void
  onOpenSettings: () => void
  onOpenProviders: () => void
  onCheckUpdate: () => void
  onSwitchToClassic: () => void
}

function loadRoom(path: string): RoomWindows {
  try {
    return parseRoom(localStorage.getItem(roomStorageKey(path)))
  } catch {
    return emptyRoom()
  }
}

const WIDGET_COLUMN_WIDTH = 264
const WIDGET_MIN_VIEWPORT = 1280

export default function ShellRoot({ shell }: { shell: ShellProps }) {
  const mainRef = useRef<HTMLElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth)
  const [roomStates, setRoomStates] = useState<Record<string, RoomWindows>>({})

  useLayoutEffect(() => {
    const element = mainRef.current
    if (!element) return
    const measure = () => {
      const rect = element.getBoundingClientRect()
      const width = Math.max(0, Math.round(rect.width))
      const height = Math.max(0, Math.round(rect.height))
      setSize(prev => (prev.width === width && prev.height === height ? prev : { width, height }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const activeState = shell.activePath ? roomStates[shell.activePath] : undefined
  const anyMaximized = Boolean(activeState && Object.values(activeState.windows)
    .some(win => win && win.mode === 'max' && !win.minimized))
  const widgetsVisible = viewportWidth >= WIDGET_MIN_VIEWPORT && !anyMaximized
  // The widget column is part of the work area: default placement and snapping
  // use the free width left of it.
  const area = useMemo<WorkArea>(
    () => ({ ...size, widgetWidth: widgetsVisible ? WIDGET_COLUMN_WIDTH : 0 }),
    [size, widgetsVisible]
  )

  // Load each room's persisted windows the first time its project is mounted.
  const pathsKey = shell.roomViews.map(view => view.path).join('|')
  useEffect(() => {
    if (!area.width || !area.height) return
    setRoomStates(prev => {
      let changed = false
      const next = { ...prev }
      for (const path of pathsKey ? pathsKey.split('|') : []) {
        if (!next[path]) {
          // A stored layout may predate a window resize: clamp it on load.
          next[path] = reduceRoomWindows(loadRoom(path), { type: 'clampAll' }, area)
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [pathsKey, area])

  // Persist geometry per room, debounced: a drag writes once it settles.
  const persistTimers = useRef(new Map<string, number>())
  useEffect(() => {
    const timers = persistTimers.current
    for (const [path, state] of Object.entries(roomStates)) {
      const existing = timers.get(path)
      if (existing) window.clearTimeout(existing)
      timers.set(path, window.setTimeout(() => {
        timers.delete(path)
        localStorage.setItem(roomStorageKey(path), serializeRoom(state))
      }, 250))
    }
  }, [roomStates])
  useEffect(() => () => {
    for (const timer of persistTimers.current.values()) window.clearTimeout(timer)
  }, [])

  // A work-area resize keeps every window's title bar inside the area.
  useEffect(() => {
    if (!area.width || !area.height) return
    setRoomStates(prev => {
      let changed = false
      const next: Record<string, RoomWindows> = {}
      for (const [path, state] of Object.entries(prev)) {
        const clamped = reduceRoomWindows(state, { type: 'clampAll' }, area)
        next[path] = clamped
        if (clamped !== state) changed = true
      }
      return changed ? next : prev
    })
  }, [area])

  const dispatchRoom = useCallback((path: string, action: RoomAction) => {
    if (!area.width || !area.height) return
    setRoomStates(prev => {
      const current = prev[path]
      if (!current) return prev
      const next = reduceRoomWindows(current, action, area)
      return next === current ? prev : { ...prev, [path]: next }
    })
  }, [area])

  const syncRoom = useCallback((path: string, desired: WindowKind[]) => {
    if (!area.width || !area.height) return
    setRoomStates(prev => {
      const current = prev[path]
      if (!current) return prev
      const next = syncRoomWindows(current, desired, area)
      return next === current ? prev : { ...prev, [path]: next }
    })
  }, [area])

  // Ticker/avatar click: the App switch happens first, then the room's chat
  // window is restored/focused (never un-maximized, unlike `restore` on a maxed
  // window, which returns to `prev`).
  const jumpToSession = useCallback((item: { projectPath: string; agentId: string }) => {
    shell.onJumpToSession(item.projectPath, item.agentId)
    const chat = roomStates[item.projectPath]?.windows.chat
    if (!chat) return
    dispatchRoom(item.projectPath, { type: chat.minimized ? 'restore' : 'focus', kind: 'chat' })
  }, [shell, roomStates, dispatchRoom])

  const launchApp = useCallback((id: ShellAppId) => {
    const path = shell.activePath
    const room = shell.roomViews.find(view => view.path === path)
    const state = path ? roomStates[path] : undefined
    if (!path || !room) return
    if (!state) {
      shell.onOpenApp(id, room.path, room.activeSessionId)
      return
    }
    const launch = windowLaunch(state, id)
    if (launch.type === 'open') shell.onOpenApp(id, room.path, room.activeSessionId)
    else dispatchRoom(path, launch.action)
  }, [shell, roomStates, dispatchRoom])

  const activeIndex = shell.rooms.findIndex(room => room.path === shell.activePath)
  const activeRoom = activeIndex >= 0 ? shell.rooms[activeIndex] : null
  const launcherApps = useMemo(
    () => shell.apps.map(app => ({
      ...app,
      open: Boolean(activeState?.windows[app.id]),
      active: activeState?.focused === app.id
    })),
    [shell.apps, activeState]
  )

  return (
    <div className="shell">
      <Wallpaper color={activeRoom?.color ?? null} index={Math.max(activeIndex, 0)} />
      <TopBar shell={shell} onJump={jumpToSession} />
      <div className="shell-body">
        <Shelf shell={shell} apps={launcherApps} onLaunch={launchApp} onJump={jumpToSession} />
        <main className="shell-main" ref={mainRef}>
          <Widgets
            hidden={!widgetsVisible}
            usage={shell.usage}
            sessions={shell.ticker.filter(item => item.status !== 'done')}
            onJump={jumpToSession}
          />
          {shell.roomViews.map(view => (
            <WindowLayer
              key={view.path}
              room={view}
              state={roomStates[view.path] ?? null}
              area={area}
              active={view.path === shell.activePath}
              dispatch={dispatchRoom}
              sync={syncRoom}
              onLaunch={launchApp}
            />
          ))}
        </main>
      </div>
      <Toasts
        toasts={shell.toasts}
        onDismiss={shell.onDismissToast}
        onOpen={shell.onOpenToast}
        onReviewDiff={shell.onReviewDiff}
        onRestartUpdate={shell.onRestartUpdate}
      />
    </div>
  )
}
