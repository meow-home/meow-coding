import { useState } from 'react'
import { Maximize2, Minimize2, MoreHorizontal, PanelRight } from 'lucide-react'
import BaseDropdown from './common/BaseDropdown'
import { useT } from '../i18n'

interface Props {
  /** The active project's folder, when one is open. */
  projectPath: string | null
  paneOpen: boolean
  /** A project is open, so the pane has somewhere to live (drafts included). */
  paneAvailable: boolean
  /** The agent is using a browser tab; the dot shows on the pane toggle while the pane is hidden. */
  browserAgentActive: boolean
  /** The pane fills the window; the toggle sits next to the pane button. */
  paneMaximized: boolean
  onTogglePane: () => void
  onTogglePaneMaximize: () => void
}

/** The title bar's pane toggle and More menu. */
export default function PanelToolbar({
  projectPath, paneOpen, paneAvailable, browserAgentActive, paneMaximized, onTogglePane, onTogglePaneMaximize
}: Props) {
  const t = useT()
  const [menuOpen, setMenuOpen] = useState(false)
  const isMac = window.api.platform === 'darwin'
  const mod = isMac ? 'Cmd' : 'Ctrl'

  return (
    <div className="title-bar-tools" onDoubleClick={e => e.stopPropagation()}>
      {paneOpen && (
        <button
          className="icon-btn"
          title={paneMaximized ? t('Restore size') : t('Maximize')}
          aria-label={paneMaximized ? t('Restore size') : t('Maximize pane')}
          aria-pressed={paneMaximized}
          onClick={onTogglePaneMaximize}
        >
          {paneMaximized ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
        </button>
      )}
      <button
        className={`icon-btn pane-browser-toggle ${paneOpen ? 'active' : ''}`}
        title={t('Toggle pane ({mod}+\\)', { mod })}
        aria-label={t('Toggle pane')}
        aria-pressed={paneOpen}
        disabled={!paneAvailable}
        onClick={onTogglePane}
      >
        <PanelRight size={15} aria-hidden="true" />
        {browserAgentActive && !paneOpen && <span className="pane-browser-dot" aria-hidden="true" />}
      </button>
      <BaseDropdown
        open={menuOpen}
        onOpenChange={setMenuOpen}
        placement="bottom-end"
        menuClassName="sidebar-menu-dropdown"
        trigger={(
          <button className="icon-btn" title={t('More')} aria-label={t('More')} disabled={!projectPath}>
            <MoreHorizontal size={15} aria-hidden="true" />
          </button>
        )}
      >
        <button
          className="menu-item"
          onClick={() => {
            setMenuOpen(false)
            if (projectPath) void window.api.openFolder(projectPath)
          }}
        >
          {t('Open Folder')}
        </button>
        <button
          className="menu-item"
          onClick={() => {
            setMenuOpen(false)
            if (projectPath) void window.api.openInEditor(projectPath)
          }}
        >
          {t('Open in VS Code')}
        </button>
      </BaseDropdown>
    </div>
  )
}
