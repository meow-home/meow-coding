import { useCallback, useEffect, useRef, useState } from 'react'
import type { ProviderUsageResult } from '@shared/types'
import { ExternalLink, RefreshCw } from '../icons'
import UsageLimits, { usageErrorText } from '../common/UsageLimits'
import { useT } from '../../i18n'

const CONSOLE_URL = 'https://opencode.ai/console'

/** `revision` changes when the saved connection does, so a new key is read at once. */
export default function ProviderUsageCard({ providerId, revision }: { providerId: string; revision: string | number }) {
  const t = useT()
  const [usage, setUsage] = useState<ProviderUsageResult | null>(null)
  const [busy, setBusy] = useState(false)
  const latest = useRef(0)

  const load = useCallback(async (force: boolean) => {
    const request = ++latest.current
    setBusy(true)
    const result = await window.api.getProviderUsage(providerId, force)
      .catch((): ProviderUsageResult => ({ status: 'unreachable' }))
    if (request !== latest.current) return
    setUsage(result)
    setBusy(false)
  }, [providerId])

  useEffect(() => {
    void load(false)
    return () => { latest.current++ }
  }, [load, revision])

  if (!usage || usage.status === 'unsupported') return null
  return (
    <section className="settings-card">
      <div className="settings-card-head">
        <div>
          <h3 className="settings-card-title">{t('Usage')}</h3>
        </div>
        <button type="button" className="btn" disabled={busy} onClick={() => void load(true)}>
          <RefreshCw size={14} className={busy ? 'spin' : ''} aria-hidden="true" />
          {t('Refresh')}
        </button>
      </div>
      {usage.status === 'ok'
        ? <UsageLimits limits={usage.limits} balance={usage.balance} />
        : <p className="settings-hint" role="status">{usageErrorText(usage, t)}</p>}
      {usage.status === 'ok' && usage.balance.status === 'forbidden' && (
        <p className="settings-hint">
          {t('To see your credits, a workspace owner or admin creates a Custom key in the OpenCode Console with Models: Request, Billing: Read and Usage: Read. Then use Change key above.')}
        </p>
      )}
      <div className="provider-test">
        <a className="btn" href={CONSOLE_URL} target="_blank" rel="noreferrer">
          <ExternalLink size={14} aria-hidden="true" />
          {t('Open OpenCode Console')}
        </a>
        <span className="settings-hint">{t('Top up or turn Use balance on and off there.')}</span>
      </div>
    </section>
  )
}
