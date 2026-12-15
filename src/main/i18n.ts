import type { AppLanguage } from '../shared/types'
import { interpolate } from '../shared/text'

/**
 * Main-process localization: everything the user reads outside the renderer —
 * the tray menu and the native OS notifications. The `[meow]` prefix stays as
 * the system marker, its text is translated.
 *
 * The renderer keeps its own runtime (`src/renderer/src/i18n`); both read the
 * same `meow.json` `language` value, so they never disagree.
 */
const DICTIONARIES: Record<AppLanguage, Record<string, string>> = {
  en: {},
  vi: {
    // Tray
    'Show Meow Coding': 'Mở Meow Coding',
    Exit: 'Thoát',
    '[meow] Meow Coding is still running in the background. Click the tray icon to reopen it.':
      '[meow] Meow Coding vẫn đang chạy ở nền. Bấm biểu tượng tray để mở lại.',

    // Desktop notifications
    '[meow] Done': '[meow] Xong',
    '[meow] Error': '[meow] Lỗi',
    '[meow] Input needed': '[meow] Cần bạn phản hồi',
    '[meow] Monitor resolved': '[meow] Monitor đã xong',
    '[meow] Background task finished': '[meow] Tác vụ nền đã xong',
    '{name} needs you: {reason}': '{name} cần bạn: {reason}',
    '{name} is waiting...': '{name} đang chờ...',
    '[meow] v{version} is ready and will install when you quit. Click to restart now.':
      '[meow] v{version} đã sẵn sàng và sẽ được cài khi bạn thoát. Bấm để khởi động lại ngay.',
    '[meow] File not found: {path}': '[meow] Không tìm thấy tệp: {path}',
    stopped: 'đã dừng',
    'code {code}': 'mã {code}'
  }
}

let language: AppLanguage = 'en'

export function setMainLanguage(next: AppLanguage | undefined): void {
  language = next === 'vi' ? 'vi' : 'en'
}

export function getMainLanguage(): AppLanguage {
  return language
}

export function t(key: string, params?: Record<string, string | number>): string {
  return interpolate(DICTIONARIES[language][key] ?? key, params)
}
