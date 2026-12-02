import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Activity, FileText, Folder, GitBranch, Globe, ListTree, MessagesSquare, SquareTerminal
} from 'lucide-react'
import type { ContextInfo, WorkspaceRuntime } from '@shared/types'
import { DRAFT_SESSION_ID } from '@shared/types'
import ContextFooter from '../components/chat/ContextFooter'
import SessionList, { type SessionListEntry } from '../components/SessionList'
import { useBrowserOcclusion } from '../components/common/useBrowserOcclusion'
import { browserCovered } from './browser-occlusion'
import ShellWindow from './ShellWindow'
import {
  WINDOW_KINDS,
  type RoomAction,
  type RoomWindows,
  type SnapSide,
  type WindowKind,
  type WorkArea
} from './window-manager'
import type { ShellAppId } from './ShellRoot'

/** One room's window contents, built by `App` from the existing panel state. */
export interface ShellRoomView {
  path: string
  name: string
  /** The room's active session (draft included); drives the session-scoped panels. */
  activeSessionId: string
  sessions: SessionListEntry[]
  runtime?: WorkspaceRuntime
  needsInput: string[]
  /** The room's active session is running: the windows get a scan line. */
  running: boolean
  /** Window kinds whose existing open flag is true. */
  open: Partial<Record<WindowKind, boolean>>
  /** Chat title (the active session's name). */
  title: string
  chat: ReactNode
  files: ReactNode | null
  git: ReactNode | null
  terminal: ReactNode | null
  browser: ReactNode | null
  tasks: ReactNode | null
  preview: ReactNode | null
  subagents: ReactNode | null
  onClose: (kind: WindowKind) => void
  onSelectSession: (id: string) => void
  onNewSession: () => void
  onRenameSession: (id: string, name: string) => void
  onDeleteSession: (id: string) => void
  onStopSession: (id: string) => void
}

interface Props {
  room: ShellRoomView
  state: RoomWindows | null
  area: WorkArea
  /** The room is the current one (its layer is visible and takes input). */
  active: boolean
  dispatch: (path: string, action: RoomAction) => void
  sync: (path: string, desired: WindowKind[]) => void
  onLaunch: (id: ShellAppId) => void
}

const ICONS: Record<WindowKind, ReactNode> = {
  chat: <MessagesSquare size={13} aria-hidden="true" />,
  terminal: <SquareTerminal size={13} aria-hidden="true" />,
  browser: <Globe size={13} aria-hidden="true" />,
  files: <Folder size={13} aria-hidden="true" />,
  preview: <FileText size={13} aria-hidden="true" />,
  tasks: <Activity size={13} aria-hidden="true" />,
  subagents: <ListTree size={13} aria-hidden="true" />,
  git: <GitBranch size={13} aria-hidden="true" />
}

/** Session-scoped windows show the scan line only while that session runs. */
const SESSION_WINDOWS: ReadonlySet<WindowKind> = new Set(['chat', 'terminal', 'browser', 'tasks', 'preview', 'subagents'])

export default function WindowLayer({ room, state, area, active, dispatch, sync, onLaunch }: Props) {
  const layerRef = useRef<HTMLDivElement>(null)
  const [snapPreview, setSnapPreview] = useState<SnapSide | null>(null)
  const [interactions, setInteractions] = useState<ReadonlySet<WindowKind>>(new Set())
  const animationTimers = useRef(new Map<WindowKind, number>())

  const handleInteraction = useCallback((kind: WindowKind, interacting: boolean) => {
    setInteractions(prev => {
      if (prev.has(kind) === interacting) return prev
      const next = new Set(prev)
      if (interacting) next.add(kind)
      else next.delete(kind)
      return next
    })
  }, [])

  // Keyboard snaps animate too; no ShellWindow pointer event to carry the signal.
  const animateWindow = useCallback((kind: WindowKind) => {
    handleInteraction(kind, true)
    const existing = animationTimers.current.get(kind)
    if (existing) window.clearTimeout(existing)
    animationTimers.current.set(kind, window.setTimeout(() => {
      animationTimers.current.delete(kind)
      handleInteraction(kind, false)
    }, 360))
  }, [handleInteraction])

  useEffect(() => () => {
    for (const timer of animationTimers.current.values()) window.clearTimeout(timer)
  }, [])

  const desiredKey = WINDOW_KINDS.filter(kind => kind === 'chat' || room.open[kind]).join(',')
  useEffect(() => {
    sync(room.path, desiredKey ? desiredKey.split(',') as WindowKind[] : [])
  }, [desiredKey, sync, room.path, state])

  // The native browser view paints above all HTML. It is hidden outright while
  // its window is minimized (a non-current room unmounts the view entirely, so it
  // needs no reason of its own) and frozen to an image while another window above
  // it overlaps it, or while the browser (or a window above it) is being dragged,
  // resized, snapped or maximized.
  const browserWin = state?.windows.browser ?? null
  const covered = Boolean(state && area.width > 0 && area.height > 0 && browserCovered(state, area))
  const interacting = Boolean(browserWin && [...interactions].some(kind => {
    if (kind === 'browser') return true
    const win = state?.windows[kind]
    return Boolean(win && win.z > browserWin.z)
  }))
  useBrowserOcclusion(active && Boolean(browserWin?.minimized), 'cover')
  useBrowserOcclusion(active && Boolean(browserWin) && (covered || interacting), 'overlay')

  const focusedKind = state?.focused ?? null
  const focusedMode = focusedKind ? state?.windows[focusedKind]?.mode ?? 'normal' : 'normal'
  const onKeyDown = useCallback((event: KeyboardEvent) => {
    if (!active || !event.ctrlKey || !event.altKey) return
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    if (!focusedKind) return
    event.preventDefault()
    const action: RoomAction = event.key === 'ArrowLeft'
      ? { type: 'snap', kind: focusedKind, side: 'left' }
      : event.key === 'ArrowRight'
        ? { type: 'snap', kind: focusedKind, side: 'right' }
        : event.key === 'ArrowUp'
          ? { type: 'snap', kind: focusedKind, side: 'max' }
          : focusedMode !== 'normal'
            ? { type: 'restore', kind: focusedKind }
            : { type: 'minimize', kind: focusedKind }
    if (action.type !== 'minimize') animateWindow(focusedKind)
    dispatch(room.path, action)
  }, [active, focusedKind, focusedMode, dispatch, room.path, animateWindow])

  useEffect(() => {
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onKeyDown])

  const content: Record<WindowKind, ReactNode | null> = {
    chat: (
      <div className="shell-chat">
        <aside className="shell-rail">
          <SessionList
            sessions={room.sessions}
            runtime={room.runtime}
            needsInput={room.needsInput}
            activeSessionId={room.activeSessionId === DRAFT_SESSION_ID ? null : room.activeSessionId}
            onSelectSession={room.onSelectSession}
            onRenameSession={room.onRenameSession}
            onDeleteSession={room.onDeleteSession}
            onStopSession={room.onStopSession}
            onNewSession={room.onNewSession}
          />
          {active && <RoomContext sessionId={room.activeSessionId} />}
        </aside>
        <div className="shell-chat-body">{room.chat}</div>
      </div>
    ),
    terminal: room.terminal,
    browser: room.browser,
    files: room.files,
    preview: room.preview,
    tasks: room.tasks,
    subagents: room.subagents,
    git: room.git
  }

  const titles: Record<WindowKind, { title: string; subtitle: string }> = {
    chat: { title: room.title, subtitle: room.name },
    terminal: { title: 'Terminal', subtitle: room.title },
    browser: { title: 'Browser', subtitle: room.title },
    files: { title: 'Files', subtitle: room.name },
    preview: { title: 'Preview', subtitle: room.title },
    tasks: { title: 'Tasks', subtitle: room.title },
    subagents: { title: 'Sub-agents', subtitle: room.name },
    git: { title: 'Git', subtitle: room.name }
  }

  const visible = state
    ? WINDOW_KINDS.filter(kind => state.windows[kind] && !state.windows[kind]!.minimized)
    : []

  return (
    <div
      ref={layerRef}
      className={`shell-room-layer${active ? '' : ' workspace-hidden'}`}
      data-room={room.path}
    >
      {state && area.width > 0 && area.height > 0 && WINDOW_KINDS.map(kind => {
        const win = state.windows[kind]
        const body = content[kind]
        if (!win || !body) return null
        return (
          <ShellWindow
            key={kind}
            kind={kind}
            title={titles[kind].title}
            subtitle={titles[kind].subtitle}
            icon={ICONS[kind]}
            state={win}
            focused={state.focused === kind}
            area={area}
            layerRef={layerRef}
            running={room.running && SESSION_WINDOWS.has(kind)}
            canClose={kind !== 'chat'}
            onAction={action => dispatch(room.path, action)}
            onClose={() => room.onClose(kind)}
            onSnapPreview={setSnapPreview}
            onInteraction={interactingNow => handleInteraction(kind, interactingNow)}
          >
            {body}
          </ShellWindow>
        )
      })}
      {snapPreview && <div className={`shell-snap-preview ${snapPreview}`} style={snapRect(snapPreview, area)} />}
      {active && state && area.width > 0 && visible.length === 0 && <EmptyRoom name={room.name} onLaunch={onLaunch} />}
    </div>
  )
}

function snapRect(side: SnapSide, area: WorkArea): { left: number; top: number; width: number; height: number } {
  const full = { left: 0, top: 0, width: area.width, height: area.height }
  if (side === 'max') return full
  if (side === 'left') return { ...full, width: area.width / 2 }
  return { ...full, left: area.width / 2, width: area.width / 2 }
}

function EmptyRoom({ name, onLaunch }: { name: string; onLaunch: (id: ShellAppId) => void }) {
  return (
    <div className="shell-empty-room">
      <h4>No windows in this project</h4>
      <p><b>{name}</b> has nothing open right now.</p>
      <div className="shell-empty-actions">
        <button type="button" className="btn primary" onClick={() => onLaunch('chat')}>Sessions</button>
        <button type="button" className="btn" onClick={() => onLaunch('terminal')}>Terminal</button>
        <button type="button" className="btn" onClick={() => onLaunch('files')}>Files</button>
      </div>
    </div>
  )
}

/** Context breakdown of the room's selected session, under the rail. */
function RoomContext({ sessionId }: { sessionId: string }) {
  const [info, setInfo] = useState<ContextInfo | null>(null)
  const load = useCallback(() => {
    if (sessionId === DRAFT_SESSION_ID) {
      setInfo(null)
      return
    }
    void window.api.getContextInfo(sessionId).then(setInfo).catch(() => {})
  }, [sessionId])
  useEffect(() => { load() }, [load])
  if (!info || sessionId === DRAFT_SESSION_ID) return null
  return (
    <div className="shell-rail-context">
      <ContextFooter
        tokens={null}
        limit={info.limit}
        compactThreshold={info.compactThreshold}
        cost={info.sessionCost}
        sections={info.sections}
        onOpen={load}
      />
    </div>
  )
}
