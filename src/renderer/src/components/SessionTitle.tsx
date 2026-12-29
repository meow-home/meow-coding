import { useState } from 'react'
import { MoreVertical } from './icons'
import type { AgentState } from '@shared/types'
import { DRAFT_SESSION_ID } from '@shared/types'
import BaseDropdown from './common/BaseDropdown'
import ConfirmDialog from './ConfirmDialog'
import RemoteButton from './remote/RemoteButton'
import { useT } from '../i18n'

interface Props {
  agentId: string
  name: string
  state: AgentState
  /** A permission or question prompt is pending in this session. */
  waiting?: boolean
  cwd?: string
  onFork: () => void
  onRemove: () => void
  onOpenRemoteSettings: () => void
}

const STATUS_LABEL: Record<AgentState['status'], string> = {
  spawning: 'spawning', running: 'running', idle: 'idle',
  exited: 'exited', stopped: 'stopped', error: 'error'
}

/**
 * The active session's identity, seated in the window title bar: status dot, name and
 * the `⋮` menu. There is no separate pane header row — the chat pane starts right at
 * the top, and the title must ellipsize instead of pushing the tools off the bar.
 */
export default function SessionTitle({ agentId, name, state, waiting = false, cwd, onFork, onRemove, onOpenRemoteSettings }: Props) {
  const t = useT()
  const [menuOpen, setMenuOpen] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)

  const close = () => setMenuOpen(false)

  return (
    <div className="title-bar-session">
      <span
        className={`status-dot status-${waiting ? 'waiting' : state.status}`}
        role="img"
        aria-label={waiting ? t('waiting for you') : state.exitCode !== null
          ? t('{status} ({code})', { status: t(STATUS_LABEL[state.status]), code: state.exitCode })
          : t(STATUS_LABEL[state.status])}
      />
      <span className="title-bar-session-name" title={name}>{name}</span>
      <BaseDropdown
        open={menuOpen}
        onOpenChange={setMenuOpen}
        placement="bottom-end"
        menuClassName="sidebar-menu-dropdown pane-menu-dropdown"
        trigger={(
          <button
            className="icon-btn"
            title={t('Session menu')}
            aria-label={t('menu {name}', { name })}
          >
            <MoreVertical size={14} aria-hidden="true" />
          </button>
        )}
      >
        {cwd && (
          <>
            <button className="menu-item" onClick={() => { close(); void window.api.openFolder(cwd) }}>
              {t('Open Folder')}
            </button>
            <button className="menu-item" onClick={() => { close(); void window.api.openInEditor(cwd) }}>
              {t('Open in VS Code')}
            </button>
            <div className="menu-sep" aria-hidden="true" />
          </>
        )}
        {agentId !== DRAFT_SESSION_ID && (
          <button className="menu-item" onClick={() => { close(); onFork() }}>
            {t('Fork session')}
          </button>
        )}
        {agentId !== DRAFT_SESSION_ID && (
          <button
            className="menu-item"
            onClick={() => { close(); void navigator.clipboard.writeText(agentId).catch(() => {}) }}
          >
            {t('Copy session ID')}
          </button>
        )}
        <button className="menu-item danger" onClick={() => { close(); setConfirmRemove(true) }}>
          {t('Delete session')}
        </button>
      </BaseDropdown>
      <RemoteButton key={agentId} agentId={agentId} onOpenSettings={onOpenRemoteSettings} />
      {confirmRemove && (
        <ConfirmDialog
          title={t('Delete session')}
          message={t('Delete session "{name}"? This cannot be undone.', { name })}
          confirmLabel={t('Delete')}
          onConfirm={() => { setConfirmRemove(false); onRemove() }}
          onCancel={() => setConfirmRemove(false)}
        />
      )}
    </div>
  )
}
