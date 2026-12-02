import { useState } from 'react'
import { CornerDownRight, MoreVertical, Pencil, Plus, Square, Trash2 } from 'lucide-react'
import type { WorkspaceRuntime } from '@shared/types'
import { DRAFT_SESSION_ID } from '@shared/types'
import BaseDropdown from './common/BaseDropdown'
import ConfirmDialog from './ConfirmDialog'

type SessionStatus = 'running' | 'waiting' | 'idle'

export interface SessionListEntry {
  id: string
  name: string
  parentAgentId?: string
}

interface Props {
  sessions: SessionListEntry[]
  /** The project's mounted runtime — drives each row's status dot. */
  runtime?: WorkspaceRuntime
  /** Session ids waiting on a permission/question prompt. */
  needsInput?: string[]
  /** The row that is showing in this project (null = none, e.g. another project). */
  activeSessionId: string | null
  onSelectSession: (id: string) => void
  onRenameSession: (id: string, name: string) => void
  onDeleteSession: (id: string) => void
  onStopSession: (id: string) => void
  /** The shell rail shows its own "New session" row above the list; the sidebar does not. */
  onNewSession?: () => void
}

export default function SessionList({
  sessions, runtime, needsInput = [], activeSessionId,
  onSelectSession, onRenameSession, onDeleteSession, onStopSession, onNewSession
}: Props) {
  const isSessionRunning = (id: string): boolean =>
    runtime?.agents.find(agent => agent.agentId === id)?.status === 'running'

  // A session is "waiting" when it has a pending permission/question prompt,
  // "running" while a turn is in flight, and "idle" otherwise. Waiting wins over
  // running: a blocked session's `AgentState.status` stays 'running' for the whole
  // turn, so testing running first would make the yellow dot unreachable.
  const sessionStatus = (id: string): SessionStatus => {
    if (needsInput.includes(id)) return 'waiting'
    if (isSessionRunning(id)) return 'running'
    return 'idle'
  }

  return (
    <>
      {onNewSession && (
        <button type="button" className="shell-new-session" onClick={onNewSession}>
          <Plus size={13} aria-hidden="true" />
          New session
        </button>
      )}
      <ul className="session-list">
        {sessions.filter(session => session.id !== DRAFT_SESSION_ID).map(session => {
          const status = sessionStatus(session.id)
          const running = isSessionRunning(session.id)
          const activeSession = activeSessionId === session.id
          const parent = session.parentAgentId
            ? sessions.find(candidate => candidate.id === session.parentAgentId)
            : undefined
          return (
            <li
              key={session.id}
              className={`session-row ${activeSession ? 'active' : ''}${session.parentAgentId ? ' sub-session' : ''}`}
              title={parent ? `Sub-session of ${parent.name}` : undefined}
              onClick={() => onSelectSession(session.id)}
            >
              {session.parentAgentId && (
                <CornerDownRight className="session-sub-icon" size={12} aria-hidden="true" />
              )}
              <span className="session-name">{session.name}</span>
              <span className={`session-dot session-status-${status}`} aria-label={status} />
              <SessionRowMenu
                running={running}
                onRename={name => onRenameSession(session.id, name)}
                onDelete={() => onDeleteSession(session.id)}
                onStop={() => onStopSession(session.id)}
              />
            </li>
          )
        })}
      </ul>
    </>
  )
}

/**
 * Per-session `...` menu: Rename (inline input), Delete (always) and Stop (only
 * while running). Owns its own outside-click handling — `open` is local state,
 * so the list's document listener cannot close it.
 */
function SessionRowMenu({ running, onRename, onDelete, onStop }: {
  running: boolean
  onRename: (name: string) => void
  onDelete: () => void
  onStop: () => void
}) {
  const [open, setOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [name, setName] = useState('')

  return (
    <span className="session-menu" onClick={e => e.stopPropagation()}>
      <BaseDropdown
        open={open}
        onOpenChange={setOpen}
        placement="bottom-end"
        menuClassName="sidebar-menu-dropdown session-menu-dropdown"
        trigger={(
          <button
            className="icon-btn"
            title="Session menu"
            aria-label="Session menu"
          >
            <MoreVertical size={13} aria-hidden="true" />
          </button>
        )}
      >
        <button className="menu-item" onClick={() => { setOpen(false); setRenaming(true) }}>
          <Pencil size={16} aria-hidden="true" />
          Rename
        </button>
        {running && (
          <button className="menu-item" onClick={() => { setOpen(false); onStop() }}>
            <Square size={16} aria-hidden="true" />
            Stop
          </button>
        )}
        <div className="menu-sep" aria-hidden="true" />
        <button className="menu-item danger" onClick={() => { setOpen(false); setConfirmDelete(true) }}>
          <Trash2 size={16} aria-hidden="true" />
          Delete
        </button>
      </BaseDropdown>
      {renaming && (
        <input
          className="input session-rename-input"
          autoFocus
          placeholder="Session name"
          value={name}
          onChange={e => setName(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && name.trim()) { onRename(name.trim()); setRenaming(false); setName('') }
            if (e.key === 'Escape') { setRenaming(false); setName('') }
          }}
          onBlur={() => { setRenaming(false); setName('') }}
        />
      )}
      {confirmDelete && (
        <ConfirmDialog
          title="Delete session"
          message="Are you sure you want to delete this session? This action cannot be undone."
          confirmLabel="Delete"
          onConfirm={() => {
            setConfirmDelete(false)
            onDelete()
          }}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
    </span>
  )
}
