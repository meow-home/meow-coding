import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import type { ModelRef } from '@shared/types'
import { DRAFT_SESSION_ID } from '@shared/types'
import { useT } from '../../i18n'
import BaseDropdown from '../common/BaseDropdown'

interface Props {
  agentId: string
}

interface Group {
  key: string
  label: string
  models: ModelRef[]
}

export default function ModelPicker({ agentId }: Props) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState<ModelRef | null>(null)
  const [models, setModels] = useState<ModelRef[]>([])
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')

  const refresh = useCallback(() => {
    void window.api.getAgentModel(agentId).then(setCurrent)
    Promise.all([
      window.api.getProviderModels(),
      window.api.getConnectionModels().catch(() => [])
    ]).then(([providerModels, connectionModels]) => {
      setModels([...providerModels, ...connectionModels])
      setError('')
    }).catch(err => {
      setError(String(err))
    })
  }, [agentId])

  useEffect(() => {
    refresh()
  }, [refresh])

  useEffect(() => {
    if (open) refresh()
  }, [open, refresh])

  const groups = useMemo(() => {
    const q = search.trim().toLowerCase()
    const byKey = new Map<string, Group>()
    for (const m of models) {
      if (q && !m.model.toLowerCase().includes(q) && !m.provider.toLowerCase().includes(q)) continue
      // Account-scoped models (e.g. Codex) group under the owning account label.
      const key = m.accountId ? `${m.provider}:${m.accountId}` : m.provider
      const existing = byKey.get(key)
      if (existing) {
        if (!existing.models.some(x => x.model === m.model && x.accountId === m.accountId)) existing.models.push(m)
      } else {
        byKey.set(key, {
          key,
          label: m.accountId && m.accountLabel ? `${m.accountLabel} (${m.provider})` : m.provider,
          models: [m]
        })
      }
    }
    return [...byKey.values()]
  }, [models, search])

  const label = current?.model ?? t('no model')

  const pick = (m: ModelRef) => {
    setOpen(false)
    setCurrent(m)
    void window.api.setAgentModel(agentId, m)
    window.dispatchEvent(new CustomEvent('meow:model-changed', { detail: { agentId } }))
  }

  return (
    <BaseDropdown
      open={open}
      onOpenChange={next => {
        setOpen(next)
        if (next) {
          refresh()
          setSearch('')
        }
      }}
      placement="bottom-start"
      containerClassName="model-picker"
      menuClassName="model-menu"
      trigger={(
        <button
          className="model-trigger"
          title={t('Switch model')}
          aria-haspopup="listbox"
          aria-expanded={open}
        >
          <span className="model-label">{label}</span>
          <ChevronDown size={14} className="dropdown-caret" aria-hidden="true" />
        </button>
      )}
    >
      <input
        className="input model-search"
        placeholder={t('Search model...')}
        value={search}
        onChange={e => setSearch(e.target.value)}
      />
      <div className="model-list">
        {groups.length === 0 && !error && <span className="model-empty">{t('No providers configured')}</span>}
        {error && <span className="model-error">{error}</span>}
        {groups.map(group => (
          <div key={group.key} className="model-group">
            <div className="model-group-head">{group.label}</div>
            {group.models.map(m => (
              <button
                key={group.key + '/' + m.model}
                className={`model-item ${current?.provider === m.provider && current?.model === m.model && current?.accountId === m.accountId ? 'active' : ''}`}
                onClick={() => pick(m)}
              >
                <span className="menu-item-label">{m.model}</span>
                <span className="menu-item-check">
                  {current?.provider === m.provider &&
                    current?.model === m.model &&
                    current?.accountId === m.accountId && <Check size={16} aria-hidden="true" />}
                </span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </BaseDropdown>
  )
}
