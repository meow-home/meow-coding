import { useState } from 'react'
import { Type, Sparkles, Check, Moon, Sun, Zap, Palette, Languages } from '../icons'
import type { AppLanguage } from '@shared/types'
import { getFontSize, setFontSize } from '../../font'
import { applyTheme, getTheme, themeOption, THEME_OPTIONS, THEME_STORAGE_KEY, type Theme } from '../../theme'
import { LANGUAGES, languageLabel, setLanguage, useT } from '../../i18n'

const PRESETS = [
  { label: 'Compact', size: 10 },
  { label: 'Small', size: 12 },
  { label: 'Default', size: 13 },
  { label: 'Medium', size: 14 },
  { label: 'Large', size: 16 },
  { label: 'Extra Large', size: 18 },
  { label: 'Huge', size: 20 }
]

interface PreviewPalette {
  canvas: string
  panel: string
  card: string
  control: string
  accent: string
  soft: string
  ink: string
  faint: string
}

/** The themes shown as large preview cards; the preview paints the theme's own colors, not the live ones. */
const FEATURED: Partial<Record<Theme, PreviewPalette>> = {
  'bento-light': {
    canvas: '#eceef2', panel: '#ffffff', card: '#f1f3f7', control: '#e0e4eb',
    accent: '#1d56d0', soft: '#e4ecfc', ink: '#15171c', faint: '#4a515c'
  },
  'bento-dark': {
    canvas: '#0b0c0f', panel: '#15171c', card: '#21242b', control: '#30343e',
    accent: '#2b69ec', soft: '#23407f', ink: '#f4f5f8', faint: '#b9bfcb'
  }
}

function ThemePreview({ palette: p }: { palette: PreviewPalette }) {
  return (
    <svg className="theme-feature-preview" viewBox="0 0 240 104" aria-hidden="true" style={{ background: p.canvas }}>
      <rect x="10" y="12" width="56" height="80" rx="12" fill={p.panel} />
      <rect x="17" y="20" width="42" height="11" rx="5.5" fill={p.accent} />
      <rect x="17" y="39" width="42" height="9" rx="4.5" fill={p.soft} />
      <rect x="17" y="54" width="30" height="5" rx="2.5" fill={p.control} />
      <rect x="17" y="65" width="36" height="5" rx="2.5" fill={p.control} />
      <rect x="72" y="12" width="158" height="80" rx="12" fill={p.panel} />
      <rect x="156" y="20" width="64" height="14" rx="7" fill={p.accent} />
      <rect x="82" y="40" width="96" height="6" rx="3" fill={p.ink} />
      <rect x="82" y="51" width="70" height="6" rx="3" fill={p.faint} />
      <rect x="82" y="66" width="138" height="18" rx="9" fill={p.card} />
      <circle cx="210" cy="75" r="6" fill={p.accent} />
    </svg>
  )
}

interface Props {
  language: AppLanguage
  onLanguageChange: (language: AppLanguage) => void
}

export default function PersonalizeTab({ language, onLanguageChange }: Props) {
  const t = useT()
  const [size, setSize] = useState<number>(() => getFontSize())
  const [theme, setThemeState] = useState<Theme>(() => getTheme())

  const applyFont = (newSize: number) => {
    const resolved = setFontSize(newSize)
    setSize(resolved)
  }

  const applyColorTheme = (t2: Theme) => {
    setThemeState(t2)
    localStorage.setItem(THEME_STORAGE_KEY, t2)
    applyTheme(t2)
  }
  const activeTheme = themeOption(theme)

  // Applied at once (the store notifies every subscriber), then persisted through
  // the settings draft like every other setting.
  const applyLanguage = (next: AppLanguage) => {
    setLanguage(next)
    onLanguageChange(next)
  }

  return (
    <div className="personalize-tab">
      {/* Card 1: Appearance & Theme */}
      <div className="personalize-card">
        <div className="personalize-card-head">
          <div className="context-icon-badge">
            <Palette size={18} />
          </div>
          <div className="context-title-group">
            <div className="context-title-row">
              <h4 className="context-card-title">{t('Color Theme & Appearance')}</h4>
              <span className="context-tag">{activeTheme.label}</span>
            </div>
            <p className="context-card-desc">
              {t('Thirteen themes: the rounded Bento pair, the two original palettes and nine structural skins — mono, editorial, glass, sticker, cobalt, the two macOS materials and the two Kuromi skins.')}
            </p>
          </div>
        </div>

        <div className="personalize-card-body">
          <div className="theme-features">
            {THEME_OPTIONS.map(option => {
              const palette = FEATURED[option.id]
              if (!palette) return null
              const isActive = theme === option.id
              const Icon = option.kind === 'light' ? Sun : Moon
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={isActive}
                  className={`theme-feature ${isActive ? 'active' : ''}`}
                  onClick={() => applyColorTheme(option.id)}
                >
                  <ThemePreview palette={palette} />
                  <span className="theme-feature-info">
                    <Icon size={16} aria-hidden="true" />
                    <span className="theme-feature-title">{option.label}</span>
                    <span className="theme-feature-desc">{t(option.description)}</span>
                    {isActive && <Check size={16} aria-hidden="true" />}
                  </span>
                </button>
              )
            })}
          </div>
          <div className="theme-grid">
            {THEME_OPTIONS.filter(option => !FEATURED[option.id]).map(option => {
              const Icon = option.kind === 'light' ? Sun : option.id === 'dark' ? Moon : Zap
              return (
                <button
                  key={option.id}
                  type="button"
                  className={`theme-card-btn ${theme === option.id ? 'active' : ''}`}
                  onClick={() => applyColorTheme(option.id)}
                >
                  <div className="theme-card-icon">
                    <Icon size={20} />
                  </div>
                  <div className="theme-card-info">
                    <span className="theme-card-title">{option.label}</span>
                    <span className="theme-card-desc">{t(option.description)}</span>
                    <span className="theme-card-swatches" aria-hidden="true">
                      {option.swatches.map(color => (
                        <span key={color} className="theme-swatch" style={{ background: color }} />
                      ))}
                    </span>
                  </div>
                  {theme === option.id && <Check size={16} className="theme-check" />}
                </button>
              )
            })}
          </div>
        </div>
      </div>

      {/* Card 2: Font Size & Typography */}
      <div className="personalize-card">
        <div className="personalize-card-head">
          <div className="context-icon-badge">
            <Type size={18} />
          </div>
          <div className="context-title-group">
            <div className="context-title-row">
              <h4 className="context-card-title">{t('Font Size & Typography')}</h4>
              <span className="context-tag">{size}px</span>
            </div>
            <p className="context-card-desc">
              {t('Select base text sizing across the editor, chat feeds, overlay panels, and dialogs.')}
            </p>
          </div>
        </div>

        <div className="personalize-card-body">
          <div className="context-field-item">
            <label className="context-field-label">{t('Font Presets')}</label>
            <div className="font-preset-group">
              {PRESETS.map(p => {
                const isActive = size === p.size
                return (
                  <button
                    key={p.size}
                    type="button"
                    className={`font-preset-btn ${isActive ? 'active' : ''}`}
                    onClick={() => applyFont(p.size)}
                  >
                    {isActive && <Check size={13} />}
                    <span>{p.size}px — {t(p.label)}</span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="personalize-preview-box">
            <div className="personalize-preview-title">
              <Sparkles size={13} style={{ color: 'var(--accent)' }} />
              {t('Live Text Preview')}
            </div>
            <div className="personalize-preview-text">
              {t('Meow Coding — AI Assistant session with instant live reflow.')}
            </div>
            <div className="personalize-preview-code">
              <code>const activeFontSize = getFontSize(); // {size}px</code>
            </div>
          </div>
        </div>
      </div>

      {/* Card 3: Language */}
      <div className="personalize-card">
        <div className="personalize-card-head">
          <div className="context-icon-badge">
            <Languages size={18} />
          </div>
          <div className="context-title-group">
            <div className="context-title-row">
              <h4 className="context-card-title">{t('Language')}</h4>
              <span className="context-tag">{languageLabel(language)}</span>
            </div>
            <p className="context-card-desc">
              {t('Language of the Meow Coding interface and of the agent\'s replies. Code, file paths and repository files stay English.')}
            </p>
          </div>
        </div>

        <div className="personalize-card-body">
          <div className="context-field-item">
            <label className="context-field-label">{t('Interface language')}</label>
            <div className="font-preset-group">
              {LANGUAGES.map(lang => {
                const isActive = language === lang.id
                return (
                  <button
                    key={lang.id}
                    type="button"
                    className={`font-preset-btn ${isActive ? 'active' : ''}`}
                    onClick={() => applyLanguage(lang.id)}
                  >
                    {isActive && <Check size={13} />}
                    <span>{lang.label}</span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="personalize-preview-box">
            <div className="personalize-preview-title">
              <Sparkles size={13} style={{ color: 'var(--accent)' }} />
              {t('Live preview')}
            </div>
            <div className="personalize-preview-text">
              {t('Meow Coding — every label you see is rendered through the selected language.')}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
