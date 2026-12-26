import { useState, type FormEvent, type ReactNode } from 'react'
import type { RemoteStatus } from '@shared/remote-types'
import Switch from '../common/Switch'
import ConfirmDialog from '../ConfirmDialog'
import { useRemoteStatus } from '../remote/useRemoteStatus'
import { useT } from '../../i18n'

const STATE_LABEL: Record<RemoteStatus['state'], string> = {
  unlinked: 'Not linked',
  connecting: 'Connecting…',
  online: 'Connected',
  offline: 'Not connected',
  outdated: 'Update needed',
  replaced: 'Another copy is connected'
}

function Card({ title, desc, children }: { title: string; desc?: string; children: ReactNode }) {
  return (
    <div className="personalize-card">
      <div className="personalize-card-head">
        <div className="context-title-group">
          <h4 className="context-card-title">{title}</h4>
          {desc && <p className="context-card-desc">{desc}</p>}
        </div>
      </div>
      <div className="personalize-card-body">{children}</div>
    </div>
  )
}

export default function RemoteTab() {
  const t = useT()
  const { status, busy, failed, run } = useRemoteStatus()
  const [server, setServer] = useState('')
  const [unlinking, setUnlinking] = useState(false)

  if (!status) return <div className="personalize-tab">{t('Loading…')}</div>

  const { pairing, account, host = '' } = status
  const error = failed || status.error
  const link = (e: FormEvent): void => {
    e.preventDefault()
    void run(() => window.api.startRemoteLink(server))
  }

  return (
    <div className="personalize-tab remote-tab">
      {status.state === 'unlinked' && !pairing && (
        <Card title={t('Link this computer')} desc={t('Use chosen sessions from your phone or another browser through your own Meow ChatUI server. Linking alone shares nothing.')}>
          <form className="remote-link-form" onSubmit={link}>
            <label className="settings-field">
              <span>{t('Meow ChatUI address')}</span>
              <input className="input" value={server} onChange={e => setServer(e.target.value)} placeholder="https://chat.example.com" spellCheck={false} autoComplete="off" />
            </label>
            <button className="btn primary" disabled={busy || !server.trim()}>{busy ? t('Connecting…') : t('Link')}</button>
          </form>
        </Card>
      )}

      {pairing?.step === 'waiting' && (
        <Card title={t('Approve in the browser')} desc={t('Check that the browser shows this code.')}>
          <div className="remote-code">{pairing.code}</div>
          <p className="settings-hint" role="status">{t('Valid for 10 minutes. Waiting for approval…')}</p>
          <div className="remote-actions">
            <a className="btn" href={pairing.url} target="_blank" rel="noreferrer">{t('Open the page again')}</a>
            <button className="btn" onClick={() => void run(() => window.api.cancelRemoteLink())}>{t('Cancel')}</button>
          </div>
        </Card>
      )}

      {pairing?.step === 'confirm' && (
        <Card title={t('Confirm the account')} desc={t('No session is shared until you switch it on.')}>
          <p>{t('Link this computer to {name} ({email}) on {host}?', { name: pairing.account.name, email: pairing.account.email, host: pairing.host })}</p>
          <div className="remote-actions">
            <button className="btn" onClick={() => void run(() => window.api.confirmRemoteLink(false))}>{t('Not my account')}</button>
            <button className="btn primary" onClick={() => void run(() => window.api.confirmRemoteLink(true))}>{t('Link')}</button>
          </div>
        </Card>
      )}

      {status.state !== 'unlinked' && (
        <>
          <Card title={t('This computer')} desc={t('Your server can read a shared session while a remote screen has it open.')}>
            <div className="remote-row">
              <div>
                <strong>{host}</strong>
                <span>{t('Linked to {name} · {email}', { name: account?.name ?? '', email: account?.email ?? '' })}</span>
              </div>
              <span className="remote-menu-state" role="status">
                <span className={`remote-dot${status.state === 'online' ? ' online' : ''}`} aria-hidden="true" />
                {t(STATE_LABEL[status.state])}
              </span>
            </div>
            <div className="remote-actions">
              {status.state !== 'online' && (
                <button className="btn" disabled={busy} onClick={() => void run(() => window.api.reconnectRemote())}>{t('Reconnect')}</button>
              )}
              <button className="btn danger" disabled={busy} onClick={() => setUnlinking(true)}>{t('Unlink this computer')}</button>
            </div>
          </Card>
          <Card title={t('Shared sessions')} desc={t('Switch a session on with the phone button next to its name.')}>
            {status.sessions.length === 0 && <p className="settings-hint">{t('No session is shared.')}</p>}
            {status.sessions.map(s => (
              <label className="remote-row" key={s.id}>
                <div>
                  <strong>{s.name}</strong>
                  <span>{status.watching[s.id] ? t('{project} · screens watching: {n}', { project: s.project, n: status.watching[s.id] }) : s.project}</span>
                </div>
                <Switch checked disabled={busy} ariaLabel={t('Share {name}', { name: s.name })} onChange={() => void run(() => window.api.setRemoteSession(s.id, false))} />
              </label>
            ))}
            {status.sessions.length > 1 && (
              <div className="remote-actions">
                <button className="btn" disabled={busy} onClick={() => void run(() => window.api.stopAllRemote())}>{t('Stop sharing all')}</button>
              </div>
            )}
          </Card>
        </>
      )}

      {error && <p className="settings-error" role="alert">{error}</p>}
      {unlinking && (
        <ConfirmDialog
          title={t('Unlink this computer')}
          message={t('All sessions stop being shared. If the server cannot be reached now, also remove this computer in the settings of the web app.')}
          confirmLabel={t('Unlink')}
          onConfirm={() => { setUnlinking(false); void run(() => window.api.unlinkRemote()) }}
          onCancel={() => setUnlinking(false)}
        />
      )}
    </div>
  )
}
