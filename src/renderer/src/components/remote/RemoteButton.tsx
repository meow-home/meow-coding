import { useEffect, useState } from 'react'
import type { RemoteSessionInfo } from '@shared/remote-types'
import { DRAFT_SESSION_ID } from '@shared/types'
import BaseDropdown from '../common/BaseDropdown'
import Switch from '../common/Switch'
import { Smartphone } from '../icons'
import { useT } from '../../i18n'
import { useRemoteStatus } from './useRemoteStatus'

/** The remote control switch of one session, in the title bar. */
export default function RemoteButton({ agentId, onOpenSettings }: { agentId: string; onOpenSettings: () => void }) {
  const t = useT()
  const { status, busy, failed, run } = useRemoteStatus()
  const [open, setOpen] = useState(false)
  const [info, setInfo] = useState<RemoteSessionInfo | null>(null)
  const [copied, setCopied] = useState(false)
  const [refused, setRefused] = useState(false)

  const linked = status !== null && status.state !== 'unlinked'
  const on = linked && status.sessions.some(s => s.id === agentId)
  const online = status?.state === 'online'
  const host = status?.host ?? ''
  const screens = status?.watching[agentId] ?? 0
  const draft = agentId === DRAFT_SESSION_ID

  useEffect(() => {
    setInfo(null)
    setCopied(false)
    if (!open || !linked) return
    let live = true
    void window.api.getRemoteSessionInfo(agentId).then(next => { if (live) setInfo(next) }).catch(() => undefined)
    return () => { live = false }
  }, [open, linked, on, agentId])

  const toggle = async (next: boolean): Promise<void> => {
    setRefused(false)
    const after = await run(() => window.api.setRemoteSession(agentId, next))
    if (after && after.sessions.some(s => s.id === agentId) !== next) setRefused(true)
  }

  const copyLink = async (link: string): Promise<void> => {
    await navigator.clipboard.writeText(link)
    setCopied(true)
  }

  const label = on ? (online ? t('Remote control is on') : t('Remote control is on, not connected')) : t('Remote control')

  return (
    <BaseDropdown
      open={open && !draft}
      onOpenChange={next => { setRefused(false); setOpen(next && !draft) }}
      placement="bottom-start"
      menuClassName="sidebar-menu-dropdown remote-menu"
      trigger={(
        <button
          className={`icon-btn remote-btn${on ? (online ? ' on' : ' waiting') : ''}`}
          disabled={draft}
          title={draft ? t('Send a message first') : label}
          aria-label={label}
          aria-expanded={open && !draft}
        >
          <Smartphone size={14} aria-hidden="true" />
          {on && <span>{t('Remote')}</span>}
        </button>
      )}
    >
      {!linked ? (
        <div className="remote-menu-body">
          <strong>{t('Link this computer first')}</strong>
          <p>{t('Then you can open chosen sessions from your phone or another browser.')}</p>
          <button className="btn small primary" onClick={() => { setOpen(false); onOpenSettings() }}>{t('Link…')}</button>
        </div>
      ) : (
        <div className="remote-menu-body">
          <label className="remote-menu-switch">
            <span>
              <strong>{t('Remote control')}</strong>
              <span>{t('Only this session will be visible on {host}.', { host })}</span>
            </span>
            <Switch checked={on} disabled={busy} ariaLabel={t('Remote control for this session')} onChange={next => void toggle(next)} />
          </label>
          {info?.bashAllowed && (
            <p className="remote-menu-warning">{t('Your rules let this project run commands without asking. That also applies to remote messages.')}</p>
          )}
          {on && (
            <div className="remote-menu-state" role="status">
              <span className={`remote-dot${online ? ' online' : ''}`} aria-hidden="true" />
              {online
                ? screens > 0 ? t('Connected · screens watching: {n}', { n: screens }) : t('Connected')
                : status.state === 'outdated' ? t('This version is too old for the server. Update Meow Coding.')
                  : status.state === 'replaced' ? t('Another copy of this computer is connected.')
                    : t('Reconnecting…')}
            </div>
          )}
          {on && online && <p>{t('You can answer prompts remotely, but only allow once.')}</p>}
          {on && !online && <p>{t('Meow keeps working. The remote screen updates when the connection returns.')}</p>}
          {(failed || refused) && <p className="settings-error" role="alert">{t('Could not change remote control for this session.')}</p>}
          {on && (
            <div className="remote-menu-actions">
              {info?.link && <button className="btn small" onClick={() => void copyLink(info.link!)}>{copied ? t('Copied!') : t('Copy link')}</button>}
              {!online && <button className="btn small" disabled={busy} onClick={() => void run(() => window.api.reconnectRemote())}>{t('Reconnect')}</button>}
            </div>
          )}
        </div>
      )}
    </BaseDropdown>
  )
}
