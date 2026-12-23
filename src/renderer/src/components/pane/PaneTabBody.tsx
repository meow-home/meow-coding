import type { ReactNode } from 'react'
import type { TerminalInfo } from '@shared/types'
import type { BrowserTabInfo } from '@shared/browser-types'
import BrowserTabBody from '../browser/BrowserTabBody'
import { onDemand } from '../common/onDemand'
import GitPanel from '../git/GitPanel'
import { SubagentDetails } from '../chat/SubagentOverlay'
import { useSubagent } from '../chat/subagentStore'
import type { FileBuffer } from './file-buffers'
import type { FileView } from './pane-tabs'
import { tabKey, type PaneTabRef } from './pane-tabs'

// CodeMirror and xterm are only needed once such a tab is open, so they stay out of the startup bundle.
const FileTabBody = onDemand(() => import('../files/FileTabBody'))
const TerminalTabBody = onDemand(() => import('../terminal/TerminalTabBody'))

interface Props {
  tab: PaneTabRef
  agentId: string | null
  projectPath: string
  terminals: TerminalInfo[]
  browserTabs: BrowserTabInfo[]
  /** The Tasks body, built by `App` because it needs the project's sessions. */
  tasks: ReactNode
  fileBuffers: Record<string, FileBuffer>
  onBufferChange: (path: string, buffer: FileBuffer) => void
  onViewChange: (path: string, view: FileView) => void
  onOpenBrowser: (agentId: string, tabId: number) => void
  onError: (message: string) => void
  onRunCommand?: (command: string) => void
}

/** Renders the body of the one active tab; every other tab is unmounted. */
export default function PaneTabBody({
  tab, agentId, projectPath, terminals, browserTabs, tasks, fileBuffers, onBufferChange, onViewChange, onOpenBrowser, onError, onRunCommand
}: Props) {
  const subagent = useSubagent(tab.kind === 'subagent' ? tab.taskId : '')
  switch (tab.kind) {
    case 'terminal':
      if (!agentId) return null
      return (
        <TerminalTabBody
          key={tabKey(tab)}
          agentId={agentId}
          terminalId={tab.id}
          terminal={terminals.find(t => t.id === tab.id)}
          onOpenBrowser={onOpenBrowser}
          onError={onError}
        />
      )
    case 'browser':
      if (!agentId) return null
      return (
        <BrowserTabBody
          key={`browser:${agentId}`}
          agentId={agentId}
          tabId={tab.id}
          tab={browserTabs.find(t => t.id === tab.id) ?? null}
        />
      )
    case 'file':
      return (
        <FileTabBody
          key={tabKey(tab)}
          projectPath={projectPath}
          path={tab.path}
          view={tab.view}
          onViewChange={view => onViewChange(tab.path, view)}
          buffer={fileBuffers[tab.path]}
          onBufferChange={buffer => onBufferChange(tab.path, buffer)}
          agentId={agentId}
        />
      )
    case 'tasks':
      return <>{tasks}</>
    case 'git':
      return <GitPanel key={projectPath} projectPath={projectPath} />
    case 'subagent':
      return subagent
        ? <SubagentDetails key={subagent.taskId} item={subagent} cwd={projectPath} onRunCommand={onRunCommand} />
        : null
  }
}
