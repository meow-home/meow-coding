import { useSyncExternalStore } from 'react'
import type { AppLanguage } from '@shared/types'
import vi from './vi'

export type { AppLanguage }

export type TranslationParams = Record<string, string | number>
export type TranslateFn = (key: string, params?: TranslationParams) => string

/**
 * English is the source language: the key *is* the English text, so an
 * untranslated key still renders correctly and a partial dictionary never
 * breaks the UI. Only the other languages ship a dictionary.
 */
const DICTIONARIES: Record<AppLanguage, Record<string, string>> = { en: {}, vi }

export const LANGUAGE_STORAGE_KEY = 'meow.language'

/** Language names are self-labelled: they are never translated. */
export const LANGUAGES: { id: AppLanguage; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'vi', label: 'Tiếng Việt' }
]

export function parseLanguage(raw: string | null): AppLanguage {
  return raw === 'vi' ? 'vi' : 'en'
}

export function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (
    params[key] === undefined ? match : String(params[key])
  ))
}

function read(): AppLanguage {
  if (typeof localStorage === 'undefined') return 'en'
  return parseLanguage(localStorage.getItem(LANGUAGE_STORAGE_KEY))
}

let current: AppLanguage = read()
const listeners = new Set<() => void>()

export function getLanguage(): AppLanguage {
  return current
}

function applyDocumentLanguage(): void {
  if (typeof document !== 'undefined') document.documentElement.lang = current
}

function commit(next: AppLanguage, persist: boolean): void {
  if (persist && typeof localStorage !== 'undefined') localStorage.setItem(LANGUAGE_STORAGE_KEY, next)
  if (next === current) return
  current = next
  applyDocumentLanguage()
  for (const listener of listeners) listener()
}

/** Persist the choice and re-render every subscriber. */
export function setLanguage(next: AppLanguage): void {
  commit(parseLanguage(next), true)
}

/** Re-read the stored value (startup, or another window changed it). */
export function applyLanguage(): AppLanguage {
  commit(read(), false)
  applyDocumentLanguage()
  return current
}

/** Re-apply on `storage` events so two windows never disagree. */
export function watchLanguage(onChange?: (language: AppLanguage) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onStorage = (e: StorageEvent): void => {
    if (e.key !== LANGUAGE_STORAGE_KEY) return
    applyLanguage()
    onChange?.(current)
  }
  window.addEventListener('storage', onStorage)
  return () => window.removeEventListener('storage', onStorage)
}

/** Translate a key for the current language; `{name}` placeholders are filled from `params`. */
export function t(key: string, params?: TranslationParams): string {
  return interpolate(DICTIONARIES[current][key] ?? key, params)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * `t` bound to the language store: components that render text must call this
 * once so a language switch re-renders them.
 */
export function useT(): TranslateFn {
  useSyncExternalStore(subscribe, getLanguage, getLanguage)
  return t
}

/** The language picker's own label for a language id. */
export function languageLabel(language: AppLanguage): string {
  return LANGUAGES.find(l => l.id === language)?.label ?? LANGUAGES[0].label
}
