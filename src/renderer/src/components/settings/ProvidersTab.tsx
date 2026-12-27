import { useEffect, useRef, useState } from 'react'
import { Check, Plus, RefreshCw, ShieldCheck, Star, Trash2, X } from '../icons'
import type { CatalogProviderSummary, MeowSettings, ProviderSettings, ProviderTestResult } from '@shared/types'
import BaseSelect from '../common/BaseSelect'
import Switch from '../common/Switch'
import ProviderUsageCard from './ProviderUsageCard'
import { useT } from '../../i18n'

interface Props {
  settings: MeowSettings
  catalog: CatalogProviderSummary[]
  onChange: (patch: Partial<MeowSettings>) => void
  /** Notify the shell that a provider action persisted settings directly */
  onPersisted: (result: MeowSettings) => void
  /** Save pending edits first: provider actions start from the settings on disk. */
  onFlush: () => Promise<void>
}

const PROVIDER_TYPE_OPTIONS = [
  { value: '', label: 'Auto-detect (default)' },
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'google', label: 'Google Gemini' }
]

function ProviderTypeSelect({ value, disabled, onChange }: {
  value: string
  disabled?: boolean
  onChange: (value: string) => void
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const current = PROVIDER_TYPE_OPTIONS.find(o => o.value === value) ?? PROVIDER_TYPE_OPTIONS[0]
  return (
    <BaseSelect
      open={open}
      onToggle={() => { if (!disabled) setOpen(v => !v) }}
      onClose={() => setOpen(false)}
      title={t('API type')}
      className="provider-type-select"
      trigger={<span className="trigger-label">{t(current.label)}</span>}
    >
      <div>
        {PROVIDER_TYPE_OPTIONS.map(option => (
          <button
            key={option.value}
            type="button"
            className={`menu-item ${option.value === value ? 'active' : ''}`}
            role="option"
            aria-selected={option.value === value}
            onClick={() => {
              onChange(option.value)
              setOpen(false)
            }}
          >
            <span className="menu-item-label">{t(option.label)}</span>
            <span className="menu-item-check">{option.value === value && <Check size={14} aria-hidden="true" />}</span>
          </button>
        ))}
      </div>
    </BaseSelect>
  )
}

const errorText = (err: unknown): string => err instanceof Error ? err.message : String(err)

interface DetailProps extends Props {
  provider: ProviderSettings
  onRemoved: () => void
  notice: string
}

function ProviderDetail({ provider, settings, catalog, onChange, onPersisted, onFlush, onRemoved, notice }: DetailProps) {
  const t = useT()
  const { id } = provider
  const savedUrl = provider.baseUrl ?? ''
  const savedType = provider.providerType ?? ''
  const hasKey = !!provider.keyRef || !!provider.apiKey
  const [key, setKey] = useState('')
  const [editingKey, setEditingKey] = useState(false)
  const [url, setUrl] = useState(savedUrl)
  const [type, setType] = useState(savedType)
  const [busy, setBusy] = useState<'save' | 'test' | 'sync' | 'remove' | null>(null)
  const [test, setTest] = useState<ProviderTestResult | null>(null)
  const [status, setStatus] = useState(notice)
  const [error, setError] = useState('')
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [newModel, setNewModel] = useState('')
  const [savedCount, setSavedCount] = useState(0)

  const isDefault = settings.defaultProvider === id
  const catalogImages = catalog.find(c => c.id === id)?.imageModels ?? []
  const dirty = !!key.trim() || url.trim() !== savedUrl || type !== savedType

  const run = async (kind: NonNullable<typeof busy>, action: () => Promise<void>): Promise<void> => {
    if (busy) return
    setBusy(kind)
    setStatus('')
    setError('')
    try {
      await action()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(null)
    }
  }

  const patchProvider = (patch: Partial<ProviderSettings>): void => {
    onChange({ providers: settings.providers.map(p => p.id === id ? { ...p, ...patch } : p) })
  }

  const save = (): Promise<void> => run('save', async () => {
    await onFlush()
    const result = await window.api.connectProvider(id, key.trim(), url.trim() || undefined, provider.models, type)
    const saved = result.providers.find(p => p.id === id)
    setKey('')
    setEditingKey(false)
    setUrl(saved?.baseUrl ?? '')
    setType(saved?.providerType ?? '')
    onPersisted(result)
    setSavedCount(n => n + 1)
    setStatus(t('Saved.'))
  })

  const discard = (): void => {
    setKey('')
    setEditingKey(false)
    setUrl(savedUrl)
    setType(savedType)
    setTest(null)
    setError('')
  }

  const sync = (): Promise<void> => run('sync', async () => {
    await onFlush()
    const live = await window.api.fetchProviderModels(id)
    if (live.length === 0) {
      setStatus(t('This provider returned no model list. Add models by name.'))
      return
    }
    const fresh = await window.api.getSettings()
    onPersisted(await window.api.saveSettings({
      ...fresh,
      providers: fresh.providers.map(p => p.id === id ? { ...p, models: live } : p)
    }))
    setStatus(t('Synced {n} model(s).', { n: live.length }))
  })

  const remove = (): Promise<void> => run('remove', async () => {
    await onFlush()
    onPersisted(await window.api.disconnectProvider(id))
    onRemoved()
  })

  const addModel = (): void => {
    const name = newModel.trim()
    if (!name) return
    if (!provider.models.includes(name)) patchProvider({ models: [name, ...provider.models] })
    setNewModel('')
  }

  // Stored only where it differs from the catalog, so later catalog fixes apply.
  const setAcceptsImages = (model: string, accepts: boolean): void => {
    const { [model]: _previous, ...rest } = provider.imageModels ?? {}
    patchProvider({ imageModels: accepts === catalogImages.includes(model) ? rest : { ...rest, [model]: accepts } })
  }

  const testText = (result: ProviderTestResult): string => {
    switch (result.status) {
      case 'ok': return t('Connection works. {n} model(s) available.', { n: result.models })
      case 'no-key': return t('Add an API key first.')
      case 'rejected': return t('The server rejected this API key.')
      case 'http': return result.code === 404
        ? t('The server answered but has no model list here. Check the address.')
        : t('The server answered with error {code}.', { code: result.code })
      case 'unreachable': return t('Could not reach the server. Check the address and your network.')
    }
  }

  return (
    <div className="provider-detail">
      <div className="provider-detail-head">
        <h2 className="settings-page-title">{id}</h2>
        {isDefault && <span className="settings-pill badge-default">{t('Default')}</span>}
        <span className="provider-detail-gap" />
        {!isDefault && (
          <button type="button" className="btn" onClick={() => onChange({ defaultProvider: id })}>
            {t('Set Default')}
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          title={t('Disconnect provider')}
          aria-label={t('Disconnect provider')}
          onClick={() => setConfirmRemove(true)}
        >
          <Trash2 size={16} aria-hidden="true" />
        </button>
      </div>

      {confirmRemove && (
        <div className="settings-banner danger" role="alert">
          <span>{t('Disconnect {id}? Its saved API key will be deleted.', { id })}</span>
          <button type="button" className="btn" disabled={!!busy} onClick={() => setConfirmRemove(false)}>{t('Keep')}</button>
          <button type="button" className="btn danger" disabled={!!busy} onClick={() => void remove()}>{t('Disconnect')}</button>
        </div>
      )}
      {error && <div className="settings-error" role="alert">{error}</div>}
      {status && <div className="settings-status" role="status">{status}</div>}

      <section className="settings-card">
        <h3 className="settings-card-title">{t('Connection')}</h3>
        <div className="settings-field">
          <label className="settings-label" htmlFor="provider-key">{t('API Key')}</label>
          {hasKey && !editingKey ? (
            <div className="settings-item provider-key-saved">
              <ShieldCheck size={16} aria-hidden="true" />
              <span className="settings-item-text">
                {provider.keyRef ? t('Saved, encrypted on this machine') : t('Saved in the settings file')}
              </span>
              <button type="button" className="btn" onClick={() => setEditingKey(true)}>{t('Change key')}</button>
            </div>
          ) : (
            <div className="provider-inline">
              <input
                id="provider-key"
                type="password"
                className="input"
                autoFocus={editingKey}
                placeholder={hasKey ? t('Paste the new API key') : t('Enter your API key')}
                value={key}
                onChange={e => { setKey(e.target.value); setTest(null) }}
              />
              {hasKey && (
                <button type="button" className="btn" onClick={() => { setKey(''); setEditingKey(false); setTest(null) }}>
                  {t('Cancel')}
                </button>
              )}
            </div>
          )}
        </div>
        <div className="settings-field">
          <label className="settings-label" htmlFor="provider-url">{t('API address')}</label>
          <input
            id="provider-url"
            className="input settings-mono"
            placeholder={t("The provider's default")}
            value={url}
            onChange={e => { setUrl(e.target.value); setTest(null) }}
          />
        </div>
        <div className="settings-field">
          <span className="settings-label">{t('API type')}</span>
          <ProviderTypeSelect value={type} disabled={busy === 'save'} onChange={setType} />
        </div>
        <div className="provider-test">
          <button
            type="button"
            className="btn"
            disabled={!!busy}
            onClick={() => void run('test', async () => { setTest(await window.api.testProvider(id, key.trim(), url.trim())) })}
          >
            {t(busy === 'test' ? 'Checking...' : 'Test connection')}
          </button>
          {test && (
            <span className={`provider-test-result ${test.status === 'ok' ? 'ok' : 'err'}`} role="status">
              {test.status === 'ok' && <Check size={16} aria-hidden="true" />}
              {testText(test)}
            </span>
          )}
        </div>
        {dirty && (
          <div className="settings-banner">
            <span>{t('You have unsaved changes')}</span>
            <button type="button" className="btn" disabled={!!busy} onClick={discard}>{t('Discard')}</button>
            <button type="button" className="btn primary" disabled={!!busy} onClick={() => void save()}>
              {t(busy === 'save' ? 'Saving...' : 'Save')}
            </button>
          </div>
        )}
      </section>

      <ProviderUsageCard providerId={id} revision={savedCount} />

      <section className="settings-card">
        <div className="settings-card-head">
          <div>
            <h3 className="settings-card-title">{t('Models')}</h3>
            <p className="settings-hint">{t('Turn on for models that can read images returned by tools.')}</p>
          </div>
          <button type="button" className="btn" disabled={!!busy} onClick={() => void sync()}>
            <RefreshCw size={14} className={busy === 'sync' ? 'spin' : ''} aria-hidden="true" />
            {t(busy === 'sync' ? 'Syncing...' : 'Sync')}
          </button>
        </div>
        <form className="provider-inline" onSubmit={e => { e.preventDefault(); addModel() }}>
          <input
            className="input"
            aria-label={t('Model name to add')}
            placeholder={t('Type a model name, then press Add')}
            value={newModel}
            onChange={e => setNewModel(e.target.value)}
          />
          <button type="submit" className="btn" disabled={!newModel.trim()}>
            <Plus size={14} aria-hidden="true" />
            {t('Add')}
          </button>
        </form>
        <div className="provider-models">
          {provider.models.length === 0 && (
            <p className="settings-hint">{t('No models yet. Sync the list or add one by name.')}</p>
          )}
          {provider.models.map(model => (
            <div className="settings-item provider-model-row" key={model}>
              <span className="settings-item-text settings-mono" title={model}>{model}</span>
              <span className="settings-note">{t('Accepts images')}</span>
              <Switch
                checked={provider.imageModels?.[model] ?? catalogImages.includes(model)}
                onChange={on => setAcceptsImages(model, on)}
                ariaLabel={t('{model} accepts images', { model })}
              />
              <button
                type="button"
                className="icon-btn"
                title={t('Remove model')}
                aria-label={t('Remove {model}', { model })}
                onClick={() => patchProvider({ models: provider.models.filter(m => m !== model) })}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

interface AddProps {
  connected: ProviderSettings[]
  catalog: CatalogProviderSummary[]
  onFlush: () => Promise<void>
  onConnected: (id: string, result: MeowSettings) => void
  onCancel?: () => void
}

const CUSTOM = Symbol('custom')

/** Listed first; the catalog itself has over a hundred entries in no useful order. */
const POPULAR = ['openai', 'anthropic', 'google', 'deepseek', 'openrouter', 'ollama-cloud']
const rank = (id: string): number => {
  const index = POPULAR.indexOf(id)
  return index < 0 ? POPULAR.length : index
}

function AddProvider({ connected, catalog, onFlush, onConnected, onCancel }: AddProps) {
  const t = useT()
  const [search, setSearch] = useState('')
  const [choice, setChoice] = useState<string | typeof CUSTOM | null>(null)
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [key, setKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const keyStepRef = useRef<HTMLElement>(null)

  // The second step opens below the service list, so bring it and its buttons into view.
  useEffect(() => {
    if (choice === null) return
    keyStepRef.current?.nextElementSibling?.scrollIntoView?.({ block: 'end' })
    keyStepRef.current?.querySelector('input')?.focus({ preventScroll: true })
  }, [choice])

  const query = search.trim().toLowerCase()
  const presets = catalog.filter(c =>
    !connected.some(p => p.id === c.id) &&
    (!query || c.name.toLowerCase().includes(query) || c.id.toLowerCase().includes(query))
  ).sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name))
  const custom = choice === CUSTOM
  const id = custom ? name.trim() : typeof choice === 'string' ? choice : ''
  const taken = custom && connected.some(p => p.id === id)
  const ready = !!id && !taken && !!key.trim() && (!custom || !!url.trim())

  const connect = async (): Promise<void> => {
    if (!ready || saving) return
    setSaving(true)
    setError('')
    try {
      await onFlush()
      onConnected(id, await window.api.connectProvider(id, key.trim(), custom ? url.trim() : undefined))
    } catch (err) {
      setError(errorText(err))
      setSaving(false)
    }
  }

  return (
    <form className="provider-detail provider-add" onSubmit={e => { e.preventDefault(); void connect() }}>
      <div className="provider-detail-head">
        <h2 className="settings-page-title">{t('Add provider')}</h2>
      </div>
      <section className="settings-card">
        <h3 className="settings-card-title">{t('1. Choose a service')}</h3>
        <input
          className="input provider-search"
          aria-label={t('Find a service')}
          placeholder={t('Find OpenAI, Anthropic, DeepSeek...')}
          value={search}
          autoFocus
          onChange={e => setSearch(e.target.value)}
        />
        <div className="provider-presets">
          {presets.map(c => (
            <button
              type="button"
              className={`provider-preset ${choice === c.id ? 'active' : ''}`}
              aria-pressed={choice === c.id}
              title={c.id}
              key={c.id}
              onClick={() => setChoice(c.id)}
            >
              {c.name}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`provider-preset provider-custom ${custom ? 'active' : ''}`}
          aria-pressed={custom}
          onClick={() => setChoice(CUSTOM)}
        >
          {t('Your own address (Ollama, vLLM, LM Studio...)')}
        </button>
      </section>

      {choice !== null && (
        <section className="settings-card" ref={keyStepRef}>
          <h3 className="settings-card-title">{t('2. Paste the API key')}</h3>
          {custom && (
            <>
              <div className="settings-field">
                <label className="settings-label" htmlFor="provider-name">{t('Name')}</label>
                <input
                  id="provider-name"
                  className="input"
                  placeholder={t('e.g. local-llm')}
                  value={name}
                  onChange={e => setName(e.target.value)}
                />
                {taken && <span className="settings-error" role="alert">{t('A provider with this name is already connected.')}</span>}
              </div>
              <div className="settings-field">
                <label className="settings-label" htmlFor="provider-add-url">{t('API address')}</label>
                <input
                  id="provider-add-url"
                  className="input settings-mono"
                  placeholder="http://localhost:11434/v1"
                  value={url}
                  onChange={e => setUrl(e.target.value)}
                />
              </div>
            </>
          )}
          <div className="settings-field">
            <label className="settings-label" htmlFor="provider-add-key">{t('API Key')}</label>
            <input
              id="provider-add-key"
              type="password"
              className="input"
              placeholder={t('Enter your API key')}
              value={key}
              onChange={e => setKey(e.target.value)}
            />
            <span className="settings-note">
              {t('The key is encrypted in the OS keychain. The model list downloads by itself once connected.')}
              {custom && ` ${t('If the server needs no key, type anything.')}`}
            </span>
          </div>
          {error && <div className="settings-error" role="alert">{error}</div>}
        </section>
      )}
      <div className="provider-inline">
        {choice !== null && (
          <button type="submit" className="btn primary" disabled={!ready || saving}>
            {t(saving ? 'Connecting...' : 'Connect')}
          </button>
        )}
        {onCancel && <button type="button" className="btn" disabled={saving} onClick={onCancel}>{t('Cancel')}</button>}
      </div>
    </form>
  )
}

export default function ProvidersTab(props: Props) {
  const { settings, catalog, onPersisted, onFlush } = props
  const t = useT()
  const connected = settings.providers
  const [selected, setSelected] = useState(settings.defaultProvider || connected[0]?.id || '')
  const [adding, setAdding] = useState(false)
  const [notice, setNotice] = useState('')
  const current = connected.find(p => p.id === selected) ?? connected[0]
  const showAdd = adding || !current

  useEffect(() => {
    if (current && current.id !== selected) setSelected(current.id)
  }, [current, selected])

  return (
    <div className="settings-tab providers-tab">
      {connected.length > 0 && (
        <div className="provider-side">
          <button type="button" className="btn primary" onClick={() => setAdding(true)}>
            <Plus size={14} aria-hidden="true" />
            {t('Add provider')}
          </button>
          <div className="provider-list">
            {connected.map(p => {
              const active = !showAdd && p.id === current?.id
              return (
                <button
                  type="button"
                  key={p.id}
                  className={`provider-list-item ${active ? 'active' : ''}`}
                  aria-current={active}
                  onClick={() => {
                    setSelected(p.id)
                    setAdding(false)
                    setNotice('')
                  }}
                >
                  <span className="provider-list-text">
                    <span className="provider-list-name">{p.id}</span>
                    <span className="settings-note">
                      {t(p.models.length === 1 ? '{n} model' : '{n} models', { n: p.models.length })}
                    </span>
                  </span>
                  {settings.defaultProvider === p.id && (
                    <span title={t('Default')} aria-label={t('Default')} role="img"><Star size={14} aria-hidden="true" /></span>
                  )}
                </button>
              )
            })}
          </div>
        </div>
      )}
      {showAdd ? (
        <AddProvider
          connected={connected}
          catalog={catalog}
          onFlush={onFlush}
          onCancel={connected.length > 0 ? () => setAdding(false) : undefined}
          onConnected={(id, result) => {
            const count = result.providers.find(p => p.id === id)?.models.length ?? 0
            onPersisted(result)
            setNotice(count > 0
              ? t('Connected. {n} model(s) synced.', { n: count })
              : t('Connected, but no model list came back. Add models by name.'))
            setSelected(id)
            setAdding(false)
          }}
        />
      ) : (
        <ProviderDetail
          {...props}
          key={current.id}
          provider={current}
          notice={notice}
          onRemoved={() => { setNotice(''); setSelected('') }}
        />
      )}
    </div>
  )
}
