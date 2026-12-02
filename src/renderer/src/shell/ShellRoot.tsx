import type { ReactNode } from 'react'
import type { BrowserStatusInfo } from '@shared/browser-types'
import type { GitStatus, UpdaterStatusEvent } from '@shared/types'
import TopBar from './TopBar'
import Shelf from './Shelf'
import Wallpaper from './Wallpaper'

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
  open: boolean
  active: boolean
}

/**
 * Everything the shell needs from `App`, grouped so `App` builds it once and the
 * shell components take one object instead of ~25 props. The body (the project's
 * panes) is passed as `children`.
 */
export interface ShellProps {
  rooms: ShellRoom[]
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
  onToggleApp: (id: ShellAppId) => void
  onOpenBrowserDialog: () => void
  onOpenUpdate: () => void
  onOpenSettings: () => void
  onOpenProviders: () => void
  onCheckUpdate: () => void
  onSwitchToClassic: () => void
}

export default function ShellRoot({ shell, children }: { shell: ShellProps; children: ReactNode }) {
  const activeIndex = shell.rooms.findIndex(room => room.path === shell.activePath)
  const activeRoom = activeIndex >= 0 ? shell.rooms[activeIndex] : null
  return (
    <div className="shell">
      <Wallpaper color={activeRoom?.color ?? null} index={Math.max(activeIndex, 0)} />
      <TopBar shell={shell} />
      <div className="shell-body">
        <Shelf shell={shell} />
        <main className="shell-main">
          <div className="main-panes">{children}</div>
        </main>
      </div>
    </div>
  )
}
