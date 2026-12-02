import { useEffect, useState, useSyncExternalStore } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import type { MeowSettings } from '@shared/types'
import BaseDropdown from '../components/common/BaseDropdown'
import { ACCENTS, getAccent, getTheme, setAccent, setTheme, subscribeTheme, type Accent } from '../theme'

interface Props {
  dnd: boolean
  onToggleDnd: () => void
  onOpenSettings: () => void
}

/** Top-bar quick settings: theme, accent, Do not disturb and a few real boolean
 *  settings, written through the same settings IPC the Settings dialog uses. */
export default function QuickSettings({ dnd, onToggleDnd, onOpenSettings }: Props) {
  const [open, setOpen] = useState(false)
  const [settings, setSettings] = useState<MeowSettings | null>(null)
  const [saving, setSaving] = useState(false)
  const theme = useSyncExternalStore(subscribeTheme, getTheme)
  const [accent, setAccentState] = useState<Accent>(() => getAccent())

  // Re-read on every open so a change made in the Settings dialog is reflected.
  useEffect(() => {
    if (!open) return
    void window.api.getSettings().then(setSettings).catch(() => {})
  }, [open])

  const save = (next: MeowSettings): void => {
    setSettings(next)
    setSaving(true)
    void window.api.saveSettings(next)
      .then(saved => setSettings(saved))
      .catch(() => {})
      .finally(() => setSaving(false))
  }

  const notifications = settings?.notifications ?? { needsInput: true, onDone: true }
  return (
    <BaseDropdown
      open={open}
      onOpenChange={setOpen}
      placement="bottom-end"
      menuClassName="quick-settings-menu"
      trigger={(
        <button type="button" className="shell-icon-btn" title="Quick settings" aria-label="Quick settings">
          <SlidersHorizontal size={15} aria-hidden="true" />
        </button>
      )}
    >
      <div className="qs">
        <div className="qs-head">
          Quick settings
          {saving && <span className="qs-saving">Saving…</span>}
        </div>

        <div className="qs-section">
          <div className="qs-label">Theme</div>
          <div className="qs-seg">
            <button type="button" className={theme === 'dark' ? 'on' : ''} onClick={() => setTheme('dark')}>Dark</button>
            <button type="button" className={theme === 'light' ? 'on' : ''} onClick={() => setTheme('light')}>Light</button>
          </div>
        </div>

        <div className="qs-section">
          <div className="qs-label">Accent</div>
          <div className="qs-swatches">
            {ACCENTS.map(option => (
              <button
                key={option.id}
                type="button"
                className={`qs-swatch${accent === option.id ? ' on' : ''}`}
                style={{ background: option.color }}
                title={option.label}
                aria-label={option.label}
                aria-pressed={accent === option.id}
                onClick={() => {
                  setAccentState(option.id)
                  setAccent(option.id)
                }}
              />
            ))}
          </div>
        </div>

        <SwitchRow
          label="Do not disturb"
          detail="Mutes toasts and stops the ticker"
          value={dnd}
          onClick={onToggleDnd}
        />

        <div className="qs-section">
          <div className="qs-label">Settings</div>
          {settings ? (
            <>
              <SwitchRow
                label="Notify when a session needs input"
                value={notifications.needsInput}
                onClick={() => save({ ...settings, notifications: { ...notifications, needsInput: !notifications.needsInput } })}
              />
              <SwitchRow
                label="Notify when a turn finishes"
                value={notifications.onDone}
                onClick={() => save({ ...settings, notifications: { ...notifications, onDone: !notifications.onDone } })}
              />
              <SwitchRow
                label="LSP diagnostics"
                value={settings.lsp.enabled}
                onClick={() => save({ ...settings, lsp: { ...settings.lsp, enabled: !settings.lsp.enabled } })}
              />
              <SwitchRow
                label="Auto compaction"
                value={settings.compaction.auto}
                onClick={() => save({ ...settings, compaction: { ...settings.compaction, auto: !settings.compaction.auto } })}
              />
            </>
          ) : (
            <div className="qs-loading">Loading…</div>
          )}
        </div>

        <button
          type="button"
          className="qs-footer"
          onClick={() => {
            setOpen(false)
            onOpenSettings()
          }}
        >
          All settings…
        </button>
      </div>
    </BaseDropdown>
  )
}

function SwitchRow({ label, detail, value, onClick }: {
  label: string
  detail?: string
  value: boolean
  onClick: () => void
}) {
  return (
    <button type="button" className={`qs-row${value ? ' on' : ''}`} role="switch" aria-checked={value} onClick={onClick}>
      <span className="qs-row-text">
        <b>{label}</b>
        {detail && <small>{detail}</small>}
      </span>
      <span className="qs-switch" aria-hidden="true" />
    </button>
  )
}
