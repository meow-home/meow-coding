import { useEffect, useState } from 'react'
import type { UpdaterStatusEvent } from '@shared/types'
import MarkdownText from './chat/MarkdownText'
import BaseModal from './common/BaseModal'
import { useT } from '../i18n'

interface Props {
  status: UpdaterStatusEvent | null
  onClose: () => void
  onInstall: () => void
  onCancelInstall: () => void
}

export default function UpdateDialog({ status, onClose, onInstall, onCancelInstall }: Props) {
  const t = useT()
  const [meta, setMeta] = useState<{ version: string; currentVersion?: string; releaseNotes?: string } | null>(null)

  useEffect(() => {
    if (status?.type === 'update-available') {
      setMeta({ version: status.version, currentVersion: status.currentVersion, releaseNotes: status.releaseNotes })
    }
  }, [status])

  if (!status || (status.type !== 'update-available' && status.type !== 'downloaded' && status.type !== 'download-progress')) {
    return null
  }

  const downloading = status.type === 'download-progress'
  const ready = status.type === 'downloaded'
  const restartWhenReady = downloading && status.restartWhenReady
  const version = status.type === 'downloaded' ? status.version : status.type === 'update-available' ? status.version : meta?.version
  const currentVersion = status.type === 'update-available' ? status.currentVersion : meta?.currentVersion
  const releaseNotes = status.type === 'update-available' ? status.releaseNotes : meta?.releaseNotes

  const actionsNode = restartWhenReady ? (
    <>
      <button className="btn" onClick={onCancelInstall}>{t('Keep working')}</button>
      <button className="btn primary" disabled>{t('Restarting when ready…')}</button>
    </>
  ) : (
    <>
      <button className="btn" onClick={onClose}>{t('Later')}</button>
      <button className="btn primary" onClick={onInstall}>
        {ready ? t('Restart now') : t('Update & Restart')}
      </button>
    </>
  )

  return (
    <BaseModal
      title={ready ? t('Update ready') : downloading ? t('Downloading update') : t('Update available')}
      onClose={onClose}
      actions={actionsNode}
      size="lg"
      className="update-dialog"
    >
      {version && (
        <p className="update-version">
          {currentVersion ? `v${currentVersion} → v${version}` : `v${version}`}
        </p>
      )}
      {releaseNotes && (
        <div className="update-changelog">
          <MarkdownText text={releaseNotes} />
        </div>
      )}
      {downloading && (
        <>
          <div className="update-progress-track">
            <div className="update-progress-fill" style={{ width: `${status.percent}%` }} />
          </div>
          <div className="update-progress-label">
            {restartWhenReady
              ? t('{percent}% — restarting as soon as the download finishes.', { percent: status.percent })
              : t('{percent}% — downloading in the background, it installs when you quit.', { percent: status.percent })}
          </div>
        </>
      )}
      {status.type === 'update-available' && (
        <p className="settings-hint">
          {t('Downloading in the background — it installs when you quit. Restart when it is ready to apply it sooner.')}
        </p>
      )}
      {ready && (
        <p className="settings-hint">
          {t('Downloaded and ready — it installs when you quit. Restart now to apply it immediately.')}
        </p>
      )}
    </BaseModal>
  )
}
