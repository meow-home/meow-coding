import type { ReactNode } from 'react'
import { Activity, Folder, GitBranch, Globe, SquareTerminal } from '../icons'
import { useT } from '../../i18n'

export type PaneLauncherAction = 'changes' | 'browser' | 'files' | 'terminal' | 'tasks'

interface Item {
  action: PaneLauncherAction
  label: string
  icon: ReactNode
  /** Keys after the platform modifier; none for items without a shortcut. */
  keys?: string
}

const ITEMS: Item[] = [
  { action: 'changes', label: 'Changes', icon: <GitBranch size={15} aria-hidden="true" />, keys: 'Shift+D' },
  { action: 'browser', label: 'Browser', icon: <Globe size={15} aria-hidden="true" />, keys: 'Shift+B' },
  { action: 'files', label: 'Files', icon: <Folder size={15} aria-hidden="true" />, keys: 'Shift+F' },
  { action: 'terminal', label: 'Terminal', icon: <SquareTerminal size={15} aria-hidden="true" />, keys: '`' },
  { action: 'tasks', label: 'Background tasks', icon: <Activity size={15} aria-hidden="true" /> }
]

interface Props {
  /** Why an action is unavailable (draft sessions); absent means available. */
  disabled?: Partial<Record<PaneLauncherAction, string>>
  onAction: (action: PaneLauncherAction) => void
}

/** What an empty pane shows: one row per view it can open, with its shortcut. */
export default function PaneLauncher({ disabled = {}, onAction }: Props) {
  const t = useT()
  const mod = window.api.platform === 'darwin' ? 'Cmd' : 'Ctrl'
  return (
    <div className="pane-empty">
      <ul className="pane-launcher" aria-label={t('Open in pane')}>
        {ITEMS.map(item => (
          <li key={item.action}>
            <button
              type="button"
              className="pane-launcher-item"
              disabled={!!disabled[item.action]}
              title={disabled[item.action]}
              onClick={() => onAction(item.action)}
            >
              <span className="pane-launcher-icon">{item.icon}</span>
              <span className="pane-launcher-label">{t(item.label)}</span>
              {item.keys && <kbd className="pane-launcher-keys">{`${mod}+${item.keys}`}</kbd>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
