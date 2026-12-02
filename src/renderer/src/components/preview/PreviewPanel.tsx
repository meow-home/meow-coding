import { useEffect, useRef } from 'react'
import { FolderOpen, PanelRight } from 'lucide-react'
import type { OpenTabsState } from '../files/open-tabs'
import FileIcon from '../files/file-icon'
import PanelHeader from '../common/PanelHeader'
import FileContentView from '../file-content/FileContentView'
import { relativePath } from '../files/file-path'

interface Props {
  tabs: OpenTabsState
  /** The session cwd: relative labels and markdown links resolve against it. */
  root: string
  agentId: string | null
  full: boolean
  onToggleFull: () => void
  onClose: () => void
  onActivate: (path: string) => void
  onCloseTab: (path: string) => void
  onOpenInFiles: (path: string) => void
}

// Read-only preview of files opened from the conversation. Editing lives in the
// Files panel: the bar hands the file over in one click.
export default function PreviewPanel({
  tabs, root, agentId, full, onToggleFull, onClose, onActivate, onCloseTab, onOpenInFiles
}: Props) {
  const activeTab = tabs.activeTab
  const sectionRef = useRef<HTMLElement>(null)

  // Escape closes the panel only while focus is inside it (the editor or a bar
  // button), so it never steals the shortcut from the chat.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      const el = sectionRef.current
      if (!el || !el.contains(document.activeElement)) return
      e.stopPropagation()
      onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <section ref={sectionRef} className={`preview-panel${full ? ' full' : ' docked'}`} aria-label="File preview">
      <PanelHeader
        ariaLabel="Preview tabs"
        tabs={tabs.tabs.map(tab => ({
          id: tab.path,
          label: tab.name,
          title: tab.path,
          lead: <FileIcon name={tab.name} size={13} />,
          closeLabel: `Close ${tab.name}`,
          onClose: () => onCloseTab(tab.path)
        }))}
        activeId={activeTab}
        onSelect={onActivate}
        full={full}
        onToggleFull={onToggleFull}
        closeLabel="Close preview"
        onClose={onClose}
      />
      {tabs.tabs.length === 0 ? (
        <div className="preview-empty">
          <FileIcon name="file" size={22} />
          <div className="preview-empty-title">No file open</div>
          <div className="preview-empty-hint">Click a file path in the conversation to preview it here.</div>
        </div>
      ) : (
        <div className="preview-body">
          {tabs.tabs.map(tab => (
            <div key={tab.path} className="preview-tab-pane" hidden={tab.path !== activeTab}>
              <FileContentView
                path={tab.path}
                root={root}
                active={tab.path === activeTab}
                readOnly
                pathLabel={relativePath(root, tab.path)}
                agentId={agentId}
                toolbarActions={(
                  <>
                    <button
                      className="btn small"
                      title="Open in the Files panel"
                      onClick={() => onOpenInFiles(tab.path)}
                    >
                      <PanelRight size={12} aria-hidden="true" />
                      <span>Edit</span>
                    </button>
                    <button
                      className="icon-btn"
                      title="Reveal in Folder"
                      aria-label="Reveal in Folder"
                      onClick={() => void window.api.showFileInFolder(tab.path)}
                    >
                      <FolderOpen size={14} aria-hidden="true" />
                    </button>
                  </>
                )}
              />
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
