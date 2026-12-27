import { useCallback, useEffect, useRef, useState } from 'react'
import type { ProviderUsageLimit, ProviderUsageResult } from '@shared/types'
import BaseDropdown from '../common/BaseDropdown'
import UsageLimits, { formatUsd, usageLevel } from '../common/UsageLimits'
import { useT } from '../../i18n'

type Usage = Extract<ProviderUsageResult, { status: 'ok' }>

const REFRESH_MS = 5 * 60_000

const SHORT_LABELS: Record<ProviderUsageLimit['kind'], string> = {
  rolling: '5h {percent}%',
  weekly: 'Week {percent}%',
  monthly: 'Month {percent}%'
}

/** The 5-hour limit, unless another one is closer to running out. */
export function headlineLimit(limits: ProviderUsageLimit[]): ProviderUsageLimit | undefined {
  const tight = limits.filter(limit => usageLevel(limit) !== 'normal')
    .sort((a, b) => Number(b.limited) - Number(a.limited) || b.percent - a.percent)
  return tight[0] ?? limits[0]
}

/** Plan usage of the session's provider, or its balance when it has no limits; nothing when it reports neither. */
export default function ProviderUsageChip({ agentId, running }: { agentId: string; running: boolean }) {
  const t = useT()
  const [usage, setUsage] = useState<Usage | null>(null)
  const latest = useRef(0)
  const shownProvider = useRef<string | null>(null)

  const load = useCallback(async (force = false) => {
    const request = ++latest.current
    try {
      const provider = (await window.api.getAgentModel(agentId))?.provider ?? null
      const result = provider ? await window.api.getProviderUsage(provider, force) : null
      if (request !== latest.current) return
      if (result?.status === 'ok') setUsage(result)
      // A network hiccup keeps the last numbers of the same provider.
      else if (result?.status !== 'unreachable' || provider !== shownProvider.current) setUsage(null)
      shownProvider.current = provider
    } catch {
      // Keep the last numbers; the next refresh tries again.
    }
  }, [agentId])

  useEffect(() => {
    void load()
    return () => { latest.current++ }
  }, [load, running])

  useEffect(() => {
    const onModelChanged = (event: Event): void => {
      if ((event as CustomEvent<{ agentId?: string }>).detail?.agentId === agentId) void load()
    }
    const timer = setInterval(() => { if (!document.hidden) void load() }, REFRESH_MS)
    window.addEventListener('meow:model-changed', onModelChanged)
    return () => {
      clearInterval(timer)
      window.removeEventListener('meow:model-changed', onModelChanged)
    }
  }, [agentId, load])

  if (!usage) return null
  const headline = headlineLimit(usage.limits)
  const credits = usage.balance.status === 'ok' ? formatUsd(usage.balance.usd) : null
  // Past a limit the balance is what may still pay for requests, so it joins the limit.
  const label = [
    headline && t(SHORT_LABELS[headline.kind], { percent: headline.percent }),
    (!headline || headline.limited) && credits
  ].filter(Boolean).join(' · ')
  if (!label) return null
  return (
    <BaseDropdown
      placement="top-end"
      offset={8}
      menuClassName="context-panel"
      onOpenChange={open => { if (open) void load(true) }}
      trigger={({ open, toggle }) => (
        <button
          type="button"
          className={`usage-chip ${headline ? usageLevel(headline) : 'normal'}`}
          title={t('OpenCode usage')}
          aria-expanded={open}
          onClick={toggle}
        >
          {label}
        </button>
      )}
    >
      <UsageLimits limits={usage.limits} balance={usage.balance} />
    </BaseDropdown>
  )
}
