import type { AppLanguage } from '../shared/types'

/**
 * Main-process localization. Only chrome the user reads outside the renderer
 * (tray menu) goes through here; `[meow]`-prefixed system notices, logs and
 * agent-facing text stay English by convention.
 *
 * The renderer keeps its own runtime (`src/renderer/src/i18n`); both read the
 * same `meow.json` `language` value, so they never disagree.
 */
const DICTIONARIES: Record<AppLanguage, Record<string, string>> = {
  en: {},
  vi: {
    'Show Meow Coding': 'Mở Meow Coding',
    Exit: 'Thoát'
  }
}

let language: AppLanguage = 'en'

export function setMainLanguage(next: AppLanguage | undefined): void {
  language = next === 'vi' ? 'vi' : 'en'
}

export function getMainLanguage(): AppLanguage {
  return language
}

export function t(key: string): string {
  return DICTIONARIES[language][key] ?? key
}
