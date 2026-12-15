import { RotateCw } from 'lucide-react'
import type { TerminalInfo } from '@shared/types'
import PaneToolbar from '../pane/PaneToolbar'
import TerminalView from './TerminalView'
import { useT } from '../../i18n'

interface Props {
  agentId: string
  terminal: TerminalInfo | undefined
  terminalId: string
  onOpenBrowser: (agentId: string, tabId: number) => void
  onError?: (message: string) => void
}

export default function TerminalTabBody({ agentId, terminal, terminalId, onOpenBrowser, onError }: Props) {
  const t = useT()
  const report = (message: string) => onError?.(message)
  const exited = terminal?.status === 'exited'

  return (
    <>
      <PaneToolbar>
        <span
          className={`terminal-tab-dot${exited ? '' : ' running'}`}
          role="img"
          aria-label={exited ? t('exited ({code})', { code: terminal?.exitCode ?? 0 }) : t('running')}
        />
        <span className="pane-toolbar-title">
          {terminal?.userTitle || terminal?.title || 'Terminal'}
          {exited && terminal?.exitCode !== undefined && (
            <span className="terminal-tab-exit-code"> ({terminal.exitCode})</span>
          )}
        </span>
        {exited && (
          <button
            className="icon-btn terminal-restart-btn"
            title={t('Restart terminal')}
            aria-label={t('Restart terminal')}
            onClick={() => void window.api.terminalRestart(terminalId).catch(err => report(err instanceof Error ? err.message : String(err)))}
          >
            <RotateCw size={14} aria-hidden="true" />
          </button>
        )}
      </PaneToolbar>
      <div className="terminal-overlay-body">
        <TerminalView
          key={terminalId}
          terminalId={terminalId}
          agentId={agentId}
          onOpenBrowser={onOpenBrowser}
          onError={report}
        />
      </div>
    </>
  )
}
