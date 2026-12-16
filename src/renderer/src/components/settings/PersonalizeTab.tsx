import { useState } from 'react'
import { Type, Sparkles, Check, Moon, Sun, Zap, Palette, Languages } from 'lucide-react'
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
      {/* Card 1: Language */}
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

      {/* Card 2: Appearance & Theme */}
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
              {t('Eleven themes: the two original palettes plus nine structural skins — mono, editorial, glass, sticker, cobalt, the two macOS materials and the two Kuromi skins.')}
            </p>
          </div>
        </div>

        <div className="personalize-card-body">
          <div className="theme-grid">
            {THEME_OPTIONS.map(option => {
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

      {/* Card 3: Font Size & Typography */}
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
    </div>
  )
}
