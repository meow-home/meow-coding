import { useEffect, useMemo, useRef } from 'react'
import type { Extension } from '@codemirror/state'
import FileContentView from '../file-content/FileContentView'
import type { FileBuffer } from '../pane/file-buffers'
import type { FileView } from '../pane/pane-tabs'
import { projectRelativePath } from './git-decorations'
import { languageLabel, lineSendGutter } from './line-send-gutter'

interface Props {
  projectPath: string
  path: string
  view: FileView
  onViewChange: (view: FileView) => void
  buffer: FileBuffer | undefined
  onBufferChange: (buffer: FileBuffer) => void
  /** The session that owns the pane; null in a draft, where no composer can receive a line. */
  agentId: string | null
}

export default function FileTabBody({ projectPath, path, view, onViewChange, buffer, onBufferChange, agentId }: Props) {
  // The send-line gutter reads its target on click, so a session change never rebuilds the editor.
  const target = useRef({ agentId, projectPath })
  useEffect(() => { target.current = { agentId, projectPath } }, [agentId, projectPath])
  const extensions = useMemo<Extension[] | undefined>(() => {
    if (!agentId) return undefined
    return [lineSendGutter(() => {
      const current = target.current
      if (!current.agentId) return null
      return {
        agentId: current.agentId,
        relPath: projectRelativePath(current.projectPath, path),
        lang: languageLabel(path)
      }
    })]
  }, [Boolean(agentId), path])

  return (
    <div className="files-tab-pane">
      <FileContentView
        path={path}
        root={projectPath}
        view={view}
        onViewChange={onViewChange}
        buffer={buffer}
        onBufferChange={onBufferChange}
        extraExtensions={extensions}
        agentId={agentId}
      />
    </div>
  )
}
