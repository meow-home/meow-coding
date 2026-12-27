import type { ProviderBalance, ProviderUsageLimit, ProviderUsageResult } from '@shared/types'
import { getLanguage, useT, type TranslateFn } from '../../i18n'

const LABELS: Record<ProviderUsageLimit['kind'], string> = {
  rolling: '5-hour limit',
  weekly: 'Weekly limit',
  monthly: 'Monthly limit'
}

export function usageLevel(limit: ProviderUsageLimit): 'normal' | 'warn' | 'danger' {
  if (limit.limited || limit.percent >= 95) return 'danger'
  return limit.percent >= 80 ? 'warn' : 'normal'
}

/** "2h 15m" within a day, otherwise the local date and time. */
export function formatReset(resetsAt: string, now: number, t: TranslateFn): string {
  const at = new Date(resetsAt)
  const minutes = Math.ceil((at.getTime() - now) / 60_000)
  if (minutes <= 0) return t('Resets soon')
  if (minutes < 60) return t('Resets in {m}m', { m: minutes })
  if (minutes < 24 * 60) return t('Resets in {h}h {m}m', { h: Math.floor(minutes / 60), m: minutes % 60 })
  return t('Resets {date}', {
    date: at.toLocaleString(getLanguage(), { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })
  })
}

export const formatUsd = (usd: number): string =>
  usd.toLocaleString('en-US', { style: 'currency', currency: 'USD' })

export function usageErrorText(result: Exclude<ProviderUsageResult, { status: 'ok' | 'unsupported' }>, t: TranslateFn): string {
  switch (result.status) {
    case 'no-key': return t('Add an API key first.')
    case 'rejected': return t('The server rejected this API key.')
    case 'no-plan': return t('This key has no active OpenCode Go plan.')
    case 'http': return t('The server answered with error {code}.', { code: result.code })
    case 'unreachable': return t('Could not read the usage. Try again later.')
  }
}

export default function UsageLimits({ limits, balance }: { limits: ProviderUsageLimit[]; balance: ProviderBalance }) {
  const t = useT()
  const now = Date.now()
  return (
    <div className="usage-limits">
      {limits.map(limit => (
        <div key={limit.kind} className={`usage-limit ${usageLevel(limit)}`}>
          <div className="usage-limit-head">
            <span>{t(LABELS[limit.kind])}</span>
            <span className="usage-limit-percent">{t('{percent}% used', { percent: limit.percent })}</span>
          </div>
          <div
            className="usage-limit-bar"
            role="progressbar"
            aria-label={t(LABELS[limit.kind])}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={limit.percent}
          >
            <span style={{ width: `${limit.percent}%` }} />
          </div>
          {limit.resetsAt && <span className="usage-limit-reset">{formatReset(limit.resetsAt, now, t)}</span>}
        </div>
      ))}
      <div className="usage-balance">
        <div className="usage-limit-head">
          <span>{t('Credits left')}</span>
          {balance.status === 'ok'
            ? <span className="usage-balance-amount">{formatUsd(balance.usd)}</span>
            : <span className="usage-limit-reset">
                {balance.status === 'forbidden' ? t('This key cannot read it') : t('Not available right now')}
              </span>}
        </div>
        {balance.status === 'ok' && balance.spentUsd !== null && (
          <div className="usage-limit-head usage-limit-reset">
            <span>{t('Credits used in 30 days')}</span>
            <span>{formatUsd(balance.spentUsd)}</span>
          </div>
        )}
      </div>
    </div>
  )
}
