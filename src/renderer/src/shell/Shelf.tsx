import { useState, type CSSProperties, type ReactNode } from 'react'
import {
  Activity, Folder, GitBranch, Globe, LayoutDashboard, MessagesSquare, RefreshCw, Server, Settings, SquareTerminal
} from 'lucide-react'
import BaseDropdown from '../components/common/BaseDropdown'
import logoMark from '../assets/logo-mark.png'
import type { ShellApp, ShellAppId, ShellProps } from './ShellRoot'

const LAUNCHER_ICONS: Record<ShellAppId, ReactNode> = {
  chat: <MessagesSquare size={18} aria-hidden="true" />,
  terminal: <SquareTerminal size={18} aria-hidden="true" />,
  browser: <Globe size={18} aria-hidden="true" />,
  files: <Folder size={18} aria-hidden="true" />,
  git: <GitBranch size={18} aria-hidden="true" />,
  tasks: <Activity size={18} aria-hidden="true" />
}

export interface ShelfLauncher extends ShellApp {
  open: boolean
  active: boolean
}

export default function Shelf({ shell, apps, onLaunch, onJump }: {
  shell: ShellProps
  apps: ShelfLauncher[]
  onLaunch: (id: ShellAppId) => void
  onJump: (item: { projectPath: string; agentId: string }) => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)

  return (
    <aside className="shell-shelf">
      <div className="shell-logo" title="Meow Coding">
        <img src={logoMark} alt="" />
      </div>

      <div className="shell-launchers">
        {apps.map(app => (
          <button
            key={app.id}
            type="button"
            className={[
              'shell-launcher',
              `app-${app.id}`,
              app.open ? 'running' : '',
              app.active ? 'active' : ''
            ].filter(Boolean).join(' ')}
            title={app.label}
            aria-label={app.label}
            aria-pressed={app.open}
            onClick={() => onLaunch(app.id)}
          >
            <span className="shell-launcher-icon">{LAUNCHER_ICONS[app.id]}</span>
          </button>
        ))}
      </div>

      <div className="shell-shelf-cap">Sessions</div>
      <div className="shell-shelf-sessions">
        {shell.avatars.map(avatar => (
          <button
            key={avatar.agentId}
            type="button"
            className={`shell-avatar ${avatar.status}`}
            style={{
              '--p': avatar.progress ?? 100,
              '--c': avatar.color
            } as CSSProperties}
            title={`${avatar.title}
${avatar.projectName} · ${avatar.status === 'done' ? 'finished' : avatar.status === 'waiting' ? 'needs your reply' : 'running'}`}
            aria-label={`${avatar.title} — ${avatar.status}`}
            onClick={() => onJump(avatar)}
          >
            <span className="shell-avatar-code">{avatar.code}</span>
            {avatar.status === 'waiting' && <em className="shell-avatar-badge ask">!</em>}
            {avatar.status === 'done' && <em className="shell-avatar-badge ok">✓</em>}
          </button>
        ))}
        {shell.avatarOverflow > 0 && shell.avatarOverflowFirst && (
          <button
            type="button"
            className="shell-avatar-more"
            title={`${shell.avatarOverflow} more session${shell.avatarOverflow === 1 ? '' : 's'}`}
            aria-label={`${shell.avatarOverflow} more sessions`}
            onClick={() => onJump(shell.avatarOverflowFirst!)}
          >
            +{shell.avatarOverflow}
          </button>
        )}
      </div>

      <div className="shell-shelf-grow" />

      <BaseDropdown
        open={menuOpen}
        onOpenChange={setMenuOpen}
        placement="top-start"
        menuClassName="sidebar-menu-dropdown sidebar-footer-dropdown"
        trigger={(
          <button type="button" className="shell-me" title="Menu" aria-label="Menu">
            M
          </button>
        )}
      >
        <button className="menu-item" onClick={() => { setMenuOpen(false); shell.onOpenSettings() }}>
          <Settings size={16} aria-hidden="true" />
          Settings
        </button>
        <button className="menu-item" onClick={() => { setMenuOpen(false); shell.onOpenProviders() }}>
          <Server size={16} aria-hidden="true" />
          Providers
        </button>
        <div className="menu-sep" aria-hidden="true" />
        <button
          className="menu-item"
          disabled={shell.updateChecking}
          onClick={() => { setMenuOpen(false); shell.onCheckUpdate() }}
        >
          <RefreshCw size={16} aria-hidden="true" className={shell.updateChecking ? 'spin' : undefined} />
          {shell.updateChecking ? 'Checking…' : 'Check for updates'}
        </button>
        <div className="menu-sep" aria-hidden="true" />
        <button className="menu-item" onClick={() => { setMenuOpen(false); shell.onSwitchToClassic() }}>
          <LayoutDashboard size={16} aria-hidden="true" />
          Layout → Classic
        </button>
      </BaseDropdown>
    </aside>
  )
}
