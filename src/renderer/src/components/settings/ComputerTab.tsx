import { useEffect, useState } from 'react'
import type { ComputerAppList, ComputerSettings } from '@shared/types'
import { Ban, Eye, Plus, X } from '../icons'
import BaseDropdown from '../common/BaseDropdown'
import Switch from '../common/Switch'
import ConfirmDialog from '../ConfirmDialog'
import { useT } from '../../i18n'

interface Props {
  settings: ComputerSettings
  onChange(settings: ComputerSettings): void
}

export default function ComputerTab({ settings, onChange }: Props) {
  const t = useT()
  const { enabled, deniedApps, showPointer, mode, hideOtherApps } = settings
  const [confirming, setConfirming] = useState(false)
  const [list, setList] = useState<ComputerAppList | null>(null)
  const [adding, setAdding] = useState(false)
  const [search, setSearch] = useState('')

  useEffect(() => {
    if (!enabled) return
    let current = true
    setList(null)
    void window.api.listComputerApps()
      .catch((err: unknown): ComputerAppList => ({ apps: [], error: String(err) }))
      .then(next => { if (current) setList(next) })
    return () => { current = false }
  }, [enabled])

  const nameOf = (id: string): string => list?.apps.find(app => app.id === id)?.name ?? id
  const wanted = search.trim().toLowerCase()
  const choices = (list?.apps ?? []).filter(app => !deniedApps.includes(app.id) && app.name.toLowerCase().includes(wanted))

  return (
    <div className="personalize-tab computer-tab">
      <div className="personalize-card">
        <div className="personalize-card-head">
          <div className="context-icon-badge"><Eye size={18} /></div>
          <div className="context-title-group">
            <h4 className="context-card-title">{t('Computer use')}</h4>
            <p className="context-card-desc">
              {t('Let Meow see and use the desktop apps you approve, with your mouse and keyboard or in the background.')}
            </p>
          </div>
        </div>
        <div className="personalize-card-body">
          <label className="context-check-row">
            <div className="context-check-info">
              <span className="context-check-title">{t('Turn on computer use')}</span>
              <span className="context-check-desc">{t('Meow asks before each app it wants to use, in every session.')}</span>
            </div>
            <Switch
              checked={enabled}
              ariaLabel={t('Turn on computer use')}
              onChange={next => (next ? setConfirming(true) : onChange({ ...settings, enabled: false }))}
            />
          </label>
          {enabled && (
            <p className={list?.error ? 'settings-error' : 'settings-hint'} role="status">
              {!list ? t('Checking the helper…') : list.error ? t('The helper does not work: {reason}', { reason: list.error }) : t('The helper works.')}
            </p>
          )}
          {enabled && (
            <label className="context-check-row">
              <div className="context-check-info">
                <span className="context-check-title">{t('Work with my mouse and keyboard')}</span>
                <span className="context-check-desc">
                  {mode === 'full'
                    ? t('Meow moves your mouse and types, on the whole screen. It asks each time, and Esc stops it.')
                    : t('Meow works inside the windows of the apps, and you keep your mouse and keyboard. Some apps do not support it.')}
                </span>
              </div>
              <Switch
                checked={mode === 'full'}
                ariaLabel={t('Work with my mouse and keyboard')}
                onChange={next => onChange({ ...settings, mode: next ? 'full' : 'background' })}
              />
            </label>
          )}
          {enabled && (
            <label className="context-check-row">
              <div className="context-check-info">
                <span className="context-check-title">{t('Minimize other apps during full control')}</span>
                <span className="context-check-desc">{t('They come back afterwards. Meow never sees apps you have not approved.')}</span>
              </div>
              <Switch
                checked={hideOtherApps}
                ariaLabel={t('Minimize other apps during full control')}
                onChange={next => onChange({ ...settings, hideOtherApps: next })}
              />
            </label>
          )}
          {enabled && (
            <label className="context-check-row">
              <div className="context-check-info">
                <span className="context-check-title">{t('Show what Meow is doing in the background')}</span>
                <span className="context-check-desc">
                  {t('Draws a frame and Meow\'s own pointer over the window in use. Your mouse does not move. Actions take a little longer.')}
                </span>
              </div>
              <Switch
                checked={showPointer}
                ariaLabel={t('Show what Meow is doing in the background')}
                onChange={next => onChange({ ...settings, showPointer: next })}
              />
            </label>
          )}
        </div>
      </div>

      {enabled && (
        <div className="personalize-card">
          <div className="personalize-card-head">
            <div className="context-icon-badge"><Ban size={18} /></div>
            <div className="context-title-group">
              <h4 className="context-card-title">{t('Denied apps')}</h4>
              <p className="context-card-desc">{t('Requests for these apps are refused without asking you.')}</p>
            </div>
            <BaseDropdown
              open={adding}
              onOpenChange={next => {
                setAdding(next)
                setSearch('')
              }}
              placement="bottom-end"
              menuClassName="model-menu"
              trigger={(
                <button type="button" className="btn" disabled={!list || list.apps.length === 0} aria-haspopup="listbox" aria-expanded={adding}>
                  <Plus size={14} aria-hidden="true" /> {t('Add app')}
                </button>
              )}
            >
              <input
                autoFocus
                className="input model-search"
                placeholder={t('Search apps...')}
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
              <div className="model-list">
                {choices.length === 0 && <span className="model-empty">{t('No matching app')}</span>}
                {choices.map(app => (
                  <button
                    key={app.id}
                    type="button"
                    className="model-item"
                    title={app.id}
                    onClick={() => {
                      onChange({ ...settings, deniedApps: [...deniedApps, app.id] })
                      setAdding(false)
                    }}
                  >
                    <span className="menu-item-label">{app.name}</span>
                  </button>
                ))}
              </div>
            </BaseDropdown>
          </div>
          <div className="personalize-card-body">
            {deniedApps.length === 0 && <span className="settings-hint">{t('No denied apps')}</span>}
            {deniedApps.map(id => (
              <div key={id} className="computer-denied" title={id}>
                <span>{nameOf(id)}</span>
                <button
                  type="button"
                  className="btn"
                  aria-label={t('Remove {name}', { name: nameOf(id) })}
                  onClick={() => onChange({ ...settings, deniedApps: deniedApps.filter(other => other !== id) })}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {confirming && (
        <ConfirmDialog
          title={t('Turn on computer use?')}
          confirmLabel={t('Turn on')}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false)
            onChange({ ...settings, enabled: true })
          }}
          message={(
            <span className="computer-risks">
              <span>{t('Pictures and text of the apps you approve are sent to your model provider.')}</span>
              <span>{t('Text on the screen can try to mislead the model, more easily with a weaker one.')}</span>
              <span>{t('Password fields are recognized only when the app marks them.')}</span>
              <span>{t('Approvals limit mistakes; they are not a sandbox. An agent that may run commands can already control the computer.')}</span>
            </span>
          )}
        />
      )}
    </div>
  )
}
