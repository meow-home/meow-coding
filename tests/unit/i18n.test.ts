import { readdirSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applyLanguage,
  getLanguage,
  interpolate,
  LANGUAGES,
  parseLanguage,
  setLanguage,
  t,
  LANGUAGE_STORAGE_KEY
} from '../../src/renderer/src/i18n'
import settings from '../../src/renderer/src/i18n/vi/settings'
import settingsTabs from '../../src/renderer/src/i18n/vi/settings-tabs'
import mcpProviders from '../../src/renderer/src/i18n/vi/mcp-providers'
import shell from '../../src/renderer/src/i18n/vi/shell'
import chat from '../../src/renderer/src/i18n/vi/chat'
import chatCards from '../../src/renderer/src/i18n/vi/chat-cards'
import common from '../../src/renderer/src/i18n/vi/common'
import browser from '../../src/renderer/src/i18n/vi/browser'
import pane from '../../src/renderer/src/i18n/vi/pane'
import files from '../../src/renderer/src/i18n/vi/files'
import git from '../../src/renderer/src/i18n/vi/git'
import tasksTerminal from '../../src/renderer/src/i18n/vi/tasks-terminal'
import toolSummary from '../../src/renderer/src/i18n/vi/tool-summary'
import remote from '../../src/renderer/src/i18n/vi/remote'
import { richParts } from '../../src/renderer/src/i18n/rich'

// Every `vi/*.ts` fragment must be listed here: a new surface added without
// updating this list would silently escape the integrity checks below.
const FRAGMENT_FILES = readdirSync(path.resolve(__dirname, '../../src/renderer/src/i18n/vi'))
  .filter(name => name.endsWith('.ts') && name !== 'index.ts')
  .map(name => name.replace(/\.ts$/, ''))
  .sort()

const FRAGMENTS: [string, Record<string, string>][] = [
  ['settings', settings],
  ['settings-tabs', settingsTabs],
  ['mcp-providers', mcpProviders],
  ['shell', shell],
  ['chat', chat],
  ['chat-cards', chatCards],
  ['common', common],
  ['browser', browser],
  ['pane', pane],
  ['files', files],
  ['git', git],
  ['tasks-terminal', tasksTerminal],
  ['tool-summary', toolSummary],
  ['remote', remote]
]

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort()
}

afterEach(() => {
  setLanguage('en')
})

describe('i18n core', () => {
  it('defaults to English and only accepts known language ids', () => {
    expect(parseLanguage(null)).toBe('en')
    expect(parseLanguage('')).toBe('en')
    expect(parseLanguage('fr')).toBe('en')
    expect(parseLanguage('vi')).toBe('vi')
    expect(getLanguage()).toBe('en')
  })

  it('fills {placeholders} and leaves unknown ones alone', () => {
    expect(interpolate('{n} files in {dir}', { n: 3, dir: 'src' })).toBe('3 files in src')
    expect(interpolate('{n} files', {})).toBe('{n} files')
    expect(interpolate('no params')).toBe('no params')
  })

  it('falls back to the English source text for untranslated keys', () => {
    expect(t('Settings')).toBe('Settings')
    expect(t('a key nobody translated')).toBe('a key nobody translated')
  })

  it('translates once a language is selected', () => {
    setLanguage('vi')
    expect(getLanguage()).toBe('vi')
    expect(t('Settings')).toBe('Cài đặt')
    expect(t('{n} files', { n: 2 })).toContain('2')
    setLanguage('en')
    expect(t('Settings')).toBe('Settings')
  })

  it('exposes every language self-labelled (never translated)', () => {
    expect(LANGUAGES.map(l => l.id)).toEqual(['en', 'vi'])
    expect(LANGUAGES.map(l => l.label)).toEqual(['English', 'Tiếng Việt'])
  })

  it('keeps the storage key stable and re-reads it on applyLanguage', () => {
    expect(LANGUAGE_STORAGE_KEY).toBe('meow.language')
    const store = new Map<string, string>([['meow.language', 'vi']])
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key)
    })
    try {
      expect(applyLanguage()).toBe('vi')
      setLanguage('en')
      expect(store.get('meow.language')).toBe('en')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('rich text', () => {
  it('keeps one sentence and swaps {placeholders} for nodes', () => {
    const parts = richParts('Click {action} below or open {url} in Chrome.', {
      action: 'ACTION',
      url: 'URL'
    })
    expect(parts).toEqual(['Click ', 'ACTION', ' below or open ', 'URL', ' in Chrome.'])
  })

  it('leaves unknown placeholders as text and handles edges', () => {
    expect(richParts('{missing} only', {})).toEqual(['{missing}', ' only'])
    expect(richParts('{a}', { a: 'A' })).toEqual(['A'])
    expect(richParts('plain text', {})).toEqual(['plain text'])
  })
})

describe('Vietnamese dictionary', () => {
  it('covers every fragment file', () => {
    expect(FRAGMENTS.map(([name]) => name).sort()).toEqual(FRAGMENT_FILES)
  })

  it('has no empty translations or whitespace-padded keys', () => {
    for (const [name, fragment] of FRAGMENTS) {
      for (const [key, value] of Object.entries(fragment)) {
        expect(value.trim(), `${name}: empty translation for "${key}"`).not.toBe('')
        expect(key, `${name}: padded key`).toBe(key.trim())
      }
    }
  })

  it('keeps the {placeholders} of every key in its translation', () => {
    for (const [name, fragment] of FRAGMENTS) {
      for (const [key, value] of Object.entries(fragment)) {
        expect(placeholders(value), `${name}: placeholder mismatch for "${key}"`).toEqual(placeholders(key))
      }
    }
  })

  it('never defines the same key twice with different text', () => {
    const seen = new Map<string, { fragment: string; value: string }>()
    for (const [name, fragment] of FRAGMENTS) {
      for (const [key, value] of Object.entries(fragment)) {
        const previous = seen.get(key)
        if (previous) {
          expect(value, `"${key}" differs between ${previous.fragment} and ${name}`).toBe(previous.value)
        } else {
          seen.set(key, { fragment: name, value })
        }
      }
    }
  })
})
