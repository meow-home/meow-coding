import { useCallback, useEffect, useState } from 'react'
import { Code, X } from '../icons'
import type { BrowserTabInfo } from '@shared/browser-types'
import PaneToolbar from '../pane/PaneToolbar'
import BrowserControlBanner from './BrowserControlBanner'
import BrowserDrawer from './BrowserDrawer'
import BrowserToolbar from './BrowserToolbar'
import BrowserViewport from './BrowserViewport'
import { t, useT } from '../../i18n'

interface Props {
  agentId: string
  tabId: number
  tab: BrowserTabInfo | null
}

/**
 * Body of the active browser tab. It is mounted only while that tab is active, the pane is shown and the
 * session is selected: unmounting detaches the native view (`BrowserViewport`), which is what keeps the
 * page from painting over any other tab, menu or session.
 */
export default function BrowserTabBody({ agentId, tabId, tab }: Props) {
  const t = useT()
  const [inlineError, setInlineError] = useState<string | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const onError = useCallback((message: string) => setInlineError(message), [])

  useEffect(() => {
    setInlineError(null)
    void window.api.browserTabActivate(agentId, tabId).catch(err => {
      onError(err instanceof Error ? err.message : String(err))
    })
  }, [agentId, tabId, onError])

  const run = useCallback((action: () => Promise<unknown>) => {
    setInlineError(null)
    void action().catch(err => onError(err instanceof Error ? err.message : String(err)))
  }, [onError])

  const locked = tab?.control === 'agent' || tab?.control === 'approval'

  return (
    <div className="browser-tab-body">
      <PaneToolbar>
        <BrowserToolbar
          tab={tab}
          locked={locked}
          onBack={() => run(() => window.api.browserTabHistory(tabId, 'back'))}
          onForward={() => run(() => window.api.browserTabHistory(tabId, 'forward'))}
          onReloadOrStop={() => run(() => window.api.browserTabHistory(tabId, tab?.loading ? 'stop' : 'reload'))}
          onNavigate={url => run(() => window.api.browserTabNavigate(tabId, url))}
          onError={onError}
        />
        <button
          className={`icon-btn${drawerOpen ? ' active' : ''}`}
          title={t('Console and network')}
          aria-label={t('Console and network')}
          aria-pressed={drawerOpen}
          onClick={() => setDrawerOpen(v => !v)}
        >
          <Code size={14} aria-hidden="true" />
        </button>
      </PaneToolbar>

      {tab && (
        <BrowserControlBanner
          control={tab.control}
          holdReason={tab.holdReason}
          onTakeOver={() => run(() => window.api.browserTakeOver(tabId))}
          onHandBack={() => run(() => window.api.browserHandBack(tabId))}
        />
      )}

      {inlineError && (
        <div className="terminal-error-bar" role="alert">
          <span className="terminal-error-text">{inlineError}</span>
          <button className="icon-btn" onClick={() => setInlineError(null)} aria-label={t('Dismiss error')}>
            <X size={12} aria-hidden="true" />
          </button>
        </div>
      )}

      <BrowserViewport
        agentId={agentId}
        tab={tab}
        locked={locked}
        onReload={() => run(() => window.api.browserTabHistory(tabId, 'reload'))}
        onNewTab={() => run(() => window.api.browserTabCreate(agentId))}
        onReloadCrash={() => {
          if (!tab) return
          // loadUrl is what re-enables the debugger after a crash; history reload is not enough.
          run(async () => {
            await window.api.browserTabNavigate(tab.id, tab.url)
            await window.api.browserPanelUnfreeze()
          })
        }}
        onError={onError}
      />

      {drawerOpen && <BrowserDrawer agentId={agentId} tab={tab} />}
    </div>
  )
}

export function browserTabTitle(tab: BrowserTabInfo | undefined): string {
  if (!tab) return t('Browser')
  if (tab.title) return tab.title
  try {
    return new URL(tab.url).host || t('New tab')
  } catch {
    return t('New tab')
  }
}
