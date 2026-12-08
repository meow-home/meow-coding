import { useState } from 'react'
import { Code, FolderSymlink, MoreHorizontal, PanelRight } from 'lucide-react'
import BaseDropdown from './common/BaseDropdown'

interface Props {
  /** The active project's folder, when one is open. */
  projectPath: string | null
  paneOpen: boolean
  /** A project is open, so the pane has somewhere to live (drafts included). */
  paneAvailable: boolean
  /** The agent is using a browser tab; the dot shows on the pane toggle while the pane is hidden. */
  browserAgentActive: boolean
  onTogglePane: () => void
}

/** The title bar's pane toggle and More menu. */
export default function PanelToolbar({
  projectPath, paneOpen, paneAvailable, browserAgentActive, onTogglePane
}: Props) {
  const [menuOpen, setMenuOpen] = useState(false)
  const isMac = window.api.platform === 'darwin'
  const mod = isMac ? 'Cmd' : 'Ctrl'

  return (
    <div className="title-bar-tools" onDoubleClick={e => e.stopPropagation()}>
      <button
        className={`icon-btn pane-browser-toggle ${paneOpen ? 'active' : ''}`}
        title={`Toggle pane (${mod}+\\)`}
        aria-label="Toggle pane"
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
          <button className="icon-btn" title="More" aria-label="More" disabled={!projectPath}>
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
          <FolderSymlink size={16} aria-hidden="true" />
          Open Folder
        </button>
        <button
          className="menu-item"
          onClick={() => {
            setMenuOpen(false)
            if (projectPath) void window.api.openInEditor(projectPath)
          }}
        >
          <Code size={16} aria-hidden="true" />
          Open in VS Code
        </button>
      </BaseDropdown>
    </div>
  )
}
