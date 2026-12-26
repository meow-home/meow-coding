import { useState, useEffect, useRef } from 'react'
import { ArrowLeft, ArrowRight, RotateCw, Square, Loader2 } from '../icons'
import type { BrowserTabInfo } from '@shared/browser-types'
import { normalizeUrlInput } from './normalizeUrlInput'
import { useT } from '../../i18n'

interface Props {
  tab: BrowserTabInfo | null
  /** The agent owns the tab: navigation controls are disabled. */
  locked: boolean
  onBack: () => void
  onForward: () => void
  onReloadOrStop: () => void
  onNavigate: (url: string) => void
  onError: (message: string) => void
}

export default function BrowserToolbar({
  tab, locked, onBack, onForward, onReloadOrStop, onNavigate, onError
}: Props) {
  const t = useT()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const url = tab?.url ?? ''

  useEffect(() => {
    if (!editing) setDraft(url)
  }, [url, editing])

  // Ctrl/Cmd+L from a focused page: main already moved OS focus to the renderer.
  useEffect(() => window.api.onBrowserShortcut(({ action }) => {
    if (action !== 'focus-url') return
    const input = inputRef.current
    if (!input || input.disabled) return
    input.focus()
    input.select()
  }), [])

  const submit = (): void => {
    const normalized = normalizeUrlInput(draft)
    setEditing(false)
    if (!normalized) {
      setDraft(url)
      if (!draft.trim()) return
      onError(t('Enter a valid URL or path.'))
      return
    }
    onNavigate(normalized)
  }

  return (
    <div className="browser-toolbar" style={{ position: 'relative' }}>
      <button
        className="icon-btn"
        title={t('Back')}
        aria-label={t('Back')}
        disabled={!tab || locked || !tab.canGoBack}
        onClick={onBack}
      >
        <ArrowLeft size={14} aria-hidden="true" />
      </button>
      <button
        className="icon-btn"
        title={t('Forward')}
        aria-label={t('Forward')}
        disabled={!tab || locked || !tab.canGoForward}
        onClick={onForward}
      >
        <ArrowRight size={14} aria-hidden="true" />
      </button>
      <button
        className="icon-btn"
        title={tab?.loading ? t('Stop') : t('Reload')}
        aria-label={tab?.loading ? t('Stop') : t('Reload')}
        disabled={!tab || locked}
        onClick={onReloadOrStop}
      >
        {tab?.loading ? <Square size={13} aria-hidden="true" /> : <RotateCw size={14} aria-hidden="true" />}
      </button>
      <div style={{ position: 'relative', flex: 1, display: 'flex', alignItems: 'center' }}>
        <input
          ref={inputRef}
          className="browser-url-input"
          type="text"
          spellCheck={false}
          aria-label={t('Address')}
          placeholder={t('Search Google or enter a URL')}
          title={t('Address')}
          disabled={!tab || locked}
          value={editing ? draft : url}
          onFocus={() => {
            setEditing(true)
            setDraft(url)
          }}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit()
            else if (e.key === 'Escape') {
              setEditing(false)
              setDraft(url)
              inputRef.current?.blur()
            }
          }}
          onBlur={() => {
            setEditing(false)
            setDraft(url)
          }}
        />
        {tab?.loading && (
          <span className="browser-input-spinner" title={t('Loading...')}>
            <Loader2 size={13} className="browser-spinner" aria-hidden="true" />
          </span>
        )}
      </div>
      {tab?.loading && <div className="browser-loading-bar" />}
    </div>
  )
}
