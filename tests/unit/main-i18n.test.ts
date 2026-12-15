import { afterEach, describe, expect, it } from 'vitest'
import { getMainLanguage, setMainLanguage, t } from '../../src/main/i18n'

afterEach(() => {
  setMainLanguage('en')
})

describe('main-process i18n', () => {
  it('defaults to English and falls back to the source text', () => {
    expect(getMainLanguage()).toBe('en')
    expect(t('Exit')).toBe('Exit')
    expect(t('a key nobody translated')).toBe('a key nobody translated')
  })

  it('translates the tray chrome once Vietnamese is selected', () => {
    setMainLanguage('vi')
    expect(getMainLanguage()).toBe('vi')
    expect(t('Exit')).toBe('Thoát')
    expect(t('Show Meow Coding')).toBe('Mở Meow Coding')
  })

  it('treats an unknown or missing language as English', () => {
    setMainLanguage('vi')
    setMainLanguage(undefined)
    expect(getMainLanguage()).toBe('en')
    expect(t('Exit')).toBe('Exit')
  })
})
