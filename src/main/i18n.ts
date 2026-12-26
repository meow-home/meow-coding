import type { AppLanguage } from '../shared/types'
import { interpolate } from '../shared/text'

/**
 * Main-process localization: everything the user reads that main produces — the
 * tray menu, the native OS notifications and the `[meow]` notices/errors shown in
 * the chat feed. The `[meow]` prefix stays as the system marker, its text is
 * translated; logs, agent-facing text and technical diagnostics (provider/API
 * errors) stay English.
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
    '[meow] Queue is full (max 5 messages). Wait for the current turn to finish or remove a queued message.':
      '[meow] Hàng đợi đã đầy (tối đa 5 tin nhắn). Hãy chờ lượt hiện tại xong hoặc xóa bớt tin nhắn trong hàng đợi.',
    '[meow] Command "{name}" not found.': '[meow] Không tìm thấy lệnh "{name}".',
    '[meow] Nothing to compact yet.': '[meow] Chưa có gì để nén.',
    '[meow] Compaction saved little context — the recent steps are most of it.':
      '[meow] Nén không tiết kiệm được nhiều ngữ cảnh — phần lớn nội dung nằm ở các bước gần đây.',
    '[meow] Compaction already in progress.': '[meow] Đang nén ngữ cảnh rồi.',
    stopped: 'đã dừng',

    // Storage failures at startup
    'Meow Coding database was damaged': 'Cơ sở dữ liệu của Meow Coding bị hỏng',
    'A new database was created. Data from before the database was introduced has been imported again; newer changes may be missing. The damaged file was kept next to {path}.':
      'Đã tạo cơ sở dữ liệu mới. Dữ liệu có từ trước khi dùng cơ sở dữ liệu đã được nhập lại; các thay đổi mới hơn có thể bị thiếu. Tệp hỏng được giữ lại bên cạnh {path}.',
    'Meow Coding cannot open its database': 'Meow Coding không mở được cơ sở dữ liệu',
    'The app will close and your data was not changed.\n\nFile: {path}\nReason: {reason}':
      'Ứng dụng sẽ đóng và dữ liệu của bạn không bị thay đổi.\n\nTệp: {path}\nLý do: {reason}',

    'code {code}': 'mã {code}',

    // Remote control
    'Could not reach the server. Check the address and your connection.':
      'Không kết nối được tới máy chủ. Hãy kiểm tra địa chỉ và mạng.',
    'Too many attempts. Try again in a few minutes.':
      'Bạn thử quá nhiều lần. Hãy thử lại sau vài phút.',
    'This server does not support remote control.':
      'Máy chủ này chưa hỗ trợ điều khiển từ xa.',
    'The request was denied in the browser.':
      'Yêu cầu đã bị từ chối trên trình duyệt.',
    'The code has expired. Start again.':
      'Mã đã hết hạn. Hãy bắt đầu lại.',
    'The saved link could not be read. Link this computer again.':
      'Không đọc được liên kết đã lưu. Hãy liên kết lại máy này.',
    'Enter the address of your server, starting with https://':
      'Nhập địa chỉ máy chủ của bạn, bắt đầu bằng https://',
    'This computer cannot store the link securely, so it was not linked.':
      'Máy này không lưu liên kết một cách an toàn được, nên chưa liên kết.',
    'Unlinked here, but the server could not be told. Also remove this computer in the settings of the web app.':
      'Đã gỡ liên kết ở đây nhưng không báo được cho máy chủ. Hãy gỡ máy này cả trong phần cài đặt trên web.',
    'This computer was unlinked from the web app.':
      'Máy này đã bị gỡ liên kết từ web.',

    // Label over a desktop app in use
    'Meow is using {app}': 'Meow đang dùng {app}',
    // Label at the top of the screen during full control
    'Meow is using your computer': 'Meow đang điều khiển máy',
    'Press Esc to stop': 'Nhấn Esc để dừng',

    // Chrome control overlay (content script strings sent with bridge commands)
    'Meow is controlling this tab': 'Meow đang điều khiển tab này',
    'Waiting for your approval in chat': 'Đang chờ bạn duyệt trong chat',
    Stop: 'Dừng',
    'Meow stopped controlling this tab': 'Meow đã dừng điều khiển tab này',
    Resume: 'Tiếp tục'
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
