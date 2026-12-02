import { useState, type ReactNode } from 'react'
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

export default function Shelf({ shell, apps, onLaunch }: {
  shell: ShellProps
  apps: ShelfLauncher[]
  onLaunch: (id: ShellAppId) => void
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
      {/* Running-session avatars land here in a later task. */}
      <div className="shell-shelf-sessions" aria-hidden="true" />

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
