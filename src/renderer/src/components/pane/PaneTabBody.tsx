import type { TerminalInfo } from '@shared/types'
import TerminalTabBody from '../terminal/TerminalTabBody'
import { tabKey, type PaneTabRef } from './pane-tabs'

interface Props {
  tab: PaneTabRef
  agentId: string | null
  projectPath: string
  terminals: TerminalInfo[]
  onOpenBrowser: (agentId: string, tabId: number) => void
  onError: (message: string) => void
}

/** Renders the body of the one active tab; every other tab is unmounted. */
export default function PaneTabBody({ tab, agentId, terminals, onOpenBrowser, onError }: Props) {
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
    default:
      return null
  }
}
