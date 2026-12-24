import { useCallback, useEffect, useState } from 'react'
import type { BrowserStatusInfo, TrustedExtension } from '@shared/browser-types'
import type { MeowSettings } from '@shared/types'
import ConfirmDialog from '../ConfirmDialog'
import Switch from '../common/Switch'
import { useT } from '../../i18n'

type BrowserSettings = NonNullable<MeowSettings['browser']>

interface Props {
  settings: BrowserSettings
  onChange: (browser: BrowserSettings) => void
}

export default function BrowserTab({ settings, onChange }: Props) {
  const t = useT()
  const [status, setStatus] = useState<BrowserStatusInfo | null>(null)
  const [trusted, setTrusted] = useState<TrustedExtension[]>([])
  const [busy, setBusy] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [cleared, setCleared] = useState(false)
  const [error, setError] = useState('')

  const refreshTrusted = useCallback(async () => {
    setTrusted(await window.api.getBrowserTrustedExtensions())
  }, [])

  useEffect(() => {
    void window.api.getBrowserStatus().then(setStatus)
    void refreshTrusted()
    return window.api.onBrowserStatus(info => {
      setStatus(info)
      void refreshTrusted()
    })
  }, [refreshTrusted])

  const run = async (action: () => Promise<unknown>): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="settings-tab browser-settings">
      <p className="settings-hint">{t('The browser the agent opens and works in.')}</p>
      {error && <div className="settings-error" role="alert">{error}</div>}

      <section className="settings-card">
        <h3 className="settings-card-title">{t('Which browser should the agent use?')}</h3>
        <div className="settings-segment" role="group" aria-label={t('Default browser backend')}>
          {([
            { value: 'builtin', label: 'Built-in' },
            { value: 'chrome', label: 'My Chrome' }
          ] as const).map(option => (
            <button
              key={option.value}
              type="button"
              className={settings.backend === option.value ? 'active' : ''}
              aria-pressed={settings.backend === option.value}
              onClick={() => onChange({ ...settings, backend: option.value })}
            >
              {t(option.label)}
            </button>
          ))}
        </div>

        {settings.backend === 'builtin' ? (
          <>
            <label className="settings-item">
              <span className="settings-item-text">
                <span className="settings-item-title">{t('Ask before acting on a new site')}</span>
                <span className="settings-note">{t('When off, Meow can click and type on any site without asking.')}</span>
              </span>
              <Switch
                checked={settings.siteApproval !== 'off'}
                ariaLabel={t('Ask before acting on a new site')}
                onChange={on => onChange({ ...settings, siteApproval: on ? 'ask' : 'off' })}
              />
            </label>
            <div className="settings-item">
              <span className="settings-item-text">
                <span className="settings-item-title">{t('Browsing data')}</span>
                <span className="settings-note" role="status">
                  {cleared ? t('Browsing data cleared.') : t('Cookies, sign-ins and cache.')}
                </span>
              </span>
              <button type="button" className="btn danger" disabled={busy} onClick={() => setConfirmClear(true)}>
                {t('Clear browsing data')}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="settings-item">
              <span className="settings-item-text">
                <span className="settings-item-title">{t('Chrome extension')}</span>
                <span className="settings-note" role="status">
                  {status?.paired
                    ? t('Connected and ready.')
                    : t('Not connected. Install it once and it connects on its own next time.')}
                </span>
              </span>
              {!status?.paired && (
                <button type="button" className="btn primary" onClick={() => void window.api.openBrowserInstallGuide()}>
                  {t('Show install steps')}
                </button>
              )}
            </div>
            <div className="settings-item">
              <span className="settings-item-text">
                <span className="settings-item-title">{t('Extension Folder')}</span>
                <span className="settings-note">{t('Pick this folder when Chrome asks where the extension is.')}</span>
              </span>
              <button type="button" className="btn" onClick={() => void window.api.openBrowserExtensionFolder()}>
                {t('Open folder')}
              </button>
            </div>
          </>
        )}
      </section>

      {trusted.length > 0 && (
        <section className="settings-card">
          <div>
            <h3 className="settings-card-title">{t('Trusted extensions')}</h3>
            <p className="settings-hint">{t('These extension ids connect without asking. Revoking disconnects one immediately.')}</p>
          </div>
          {trusted.map(entry => (
            <div className="settings-item" key={entry.id}>
              <span className="settings-item-text settings-mono">{entry.id}</span>
              <button
                type="button"
                className="btn danger"
                disabled={busy}
                onClick={() => void run(async () => {
                  await window.api.revokeBrowserExtension(entry.id)
                  await refreshTrusted()
                })}
              >
                {t('Revoke')}
              </button>
            </div>
          ))}
        </section>
      )}

      {confirmClear && (
        <ConfirmDialog
          title={t('Clear browsing data')}
          message={t('Sign out of all sites in the built-in browser and delete its cookies, storage and cache? This cannot be undone. Open pages may need to be reloaded.')}
          confirmLabel={t('Clear browsing data')}
          onConfirm={() => {
            setConfirmClear(false)
            void run(async () => {
              await window.api.browserClearData()
              setCleared(true)
            })
          }}
          onCancel={() => setConfirmClear(false)}
        />
      )}
    </div>
  )
}
