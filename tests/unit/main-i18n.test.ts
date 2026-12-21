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

  it('translates notifications and fills their placeholders', () => {
    setMainLanguage('vi')
    expect(t('[meow] Done')).toBe('[meow] Xong')
    expect(t('[meow] Input needed')).toBe('[meow] Cần bạn phản hồi')
    expect(t('{name} needs you: {reason}', { name: 'meow', reason: 'bash' })).toBe('meow cần bạn: bash')
    expect(t('[meow] File not found: {path}', { path: 'a.ts' })).toBe('[meow] Không tìm thấy tệp: a.ts')
    expect(t('code {code}', { code: 2 })).toBe('mã 2')
    expect(t('[meow] Command "{name}" not found.', { name: 'lint' })).toBe('[meow] Không tìm thấy lệnh "lint".')
    expect(t('[meow] Nothing to compact yet.')).toBe('[meow] Chưa có gì để nén.')
  })

  it('translates the Chrome control overlay labels', () => {
    setMainLanguage('vi')
    expect(t('Meow is controlling this tab')).toBe('Meow đang điều khiển tab này')
    expect(t('Waiting for your approval in chat')).toBe('Đang chờ bạn duyệt trong chat')
    expect(t('Stop')).toBe('Dừng')
    expect(t('Resume')).toBe('Tiếp tục')
  })

  it('treats an unknown or missing language as English', () => {
    setMainLanguage('vi')
    setMainLanguage(undefined)
    expect(getMainLanguage()).toBe('en')
    expect(t('Exit')).toBe('Exit')
  })
})
