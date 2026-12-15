/** App shell: title bar, session title, panel toolbar, sidebar, status bar. */
const viShell: Record<string, string> = {
  // Title bar (window chrome + sidebar toggle)
  'Expand sidebar': 'Mở rộng thanh bên',
  'Collapse sidebar': 'Thu gọn thanh bên',
  Minimize: 'Thu nhỏ',
  Restore: 'Khôi phục',
  Maximize: 'Phóng to',
  Close: 'Đóng',

  // Session title: status dot labels, menu and delete confirmation
  spawning: 'đang khởi tạo',
  running: 'đang chạy',
  idle: 'rảnh',
  exited: 'đã thoát',
  stopped: 'đã dừng',
  error: 'lỗi',
  waiting: 'đang chờ',
  'Session menu': 'Menu session',
  'menu {name}': 'menu {name}',
  'Open Folder': 'Mở thư mục',
  'Open in VS Code': 'Mở trong VS Code',
  'Delete session': 'Xóa session',
  'Delete session "{name}"? This cannot be undone.': 'Xóa session "{name}"? Không thể hoàn tác.',
  Delete: 'Xóa',

  // Panel toolbar (pane toggle + More menu)
  'Toggle pane ({mod}+\\)': 'Bật/tắt pane ({mod}+\\)',
  'Toggle pane': 'Bật/tắt pane',
  More: 'Thêm',

  // Sidebar: header, project rows, session rows, footer
  'New session': 'Session mới',
  '{name} — needs your reply/approval': '{name} — cần bạn trả lời/phê duyệt',
  Collapse: 'Thu gọn',
  Expand: 'Mở rộng',
  '{count} session(s) need your reply/approval': '{count} session cần bạn trả lời/phê duyệt',
  'new session {name}': 'session mới {name}',
  'Project menu': 'Menu dự án',
  Open: 'Mở',
  'Open Terminal': 'Mở Terminal',
  Remove: 'Xóa',
  'Sub-session of {name}': 'Session con của {name}',
  Theme: 'Giao diện',
  'Remove Project': 'Loại bỏ dự án',
  'Are you sure you want to remove "{name}" from the sidebar? (Files on disk will not be deleted).':
    'Bạn có chắc muốn loại bỏ "{name}" khỏi thanh bên? (Tệp trên đĩa sẽ không bị xóa).',
  Rename: 'Đổi tên',
  Stop: 'Dừng',
  'Session name': 'Tên session',
  'Are you sure you want to delete this session? This action cannot be undone.':
    'Bạn có chắc muốn xóa session này? Không thể hoàn tác.',

  // Status bar: git pill tooltips
  'not published (no upstream branch)': 'chưa publish (branch chưa có upstream)',
  '{ahead} not pushed, {behind} behind {upstream}': '{ahead} chưa push, {behind} phía sau {upstream}',
  '{count} commit(s) not pushed to {upstream}': '{count} commit chưa push lên {upstream}',
  '{count} commit(s) behind {upstream}': '{count} commit phía sau {upstream}',
  'up to date with {upstream}': 'đã đồng bộ với {upstream}',
  '{count} changed file(s)': '{count} tệp đã thay đổi',
  '{count} commit(s) not pushed': '{count} commit chưa push',
  '{count} commit(s) behind the remote': '{count} commit phía sau remote',
  '{count} modified file(s)': '{count} tệp đã sửa',

  // Status bar: workspace, actions, sessions and the browser pill
  'Meow Engine Active': 'Meow Engine đang hoạt động',
  'Current Workspace: {name} ({path})': 'Workspace hiện tại: {name} ({path})',
  'Current Workspace: {name}': 'Workspace hiện tại: {name}',
  'Open project folder in File Explorer': 'Mở thư mục dự án trong File Explorer',
  Folder: 'Thư mục',
  'Open project in VS Code': 'Mở dự án trong VS Code',
  '{count} active session(s)': '{count} session đang hoạt động',
  '0 active': '0 hoạt động',
  '{count} running': '{count} đang chạy',
  'Open browser settings, status and extension approval': 'Mở cài đặt trình duyệt, trạng thái và phê duyệt tiện ích',
  'browser: built-in': 'browser: tích hợp',
  'browser: approval needed': 'browser: cần phê duyệt',
  'browser: paired': 'browser: đã kết nối',
  'browser: waiting': 'browser: đang chờ',
  'browser: off': 'browser: tắt',

  // Status bar: update pill
  'Restart to update': 'Khởi động lại để cập nhật',
  'Updating {percent}%': 'Đang cập nhật {percent}%',
  'Update available': 'Có bản cập nhật',
  'v{version} is downloaded — click to restart and apply it':
    'v{version} đã tải xong — bấm để khởi động lại và áp dụng',
  'Downloading v{version} in the background ({percent}%) — click for details':
    'Đang tải v{version} trong nền ({percent}%) — bấm để xem chi tiết',
  'Downloading the update in the background ({percent}%) — click for details':
    'Đang tải bản cập nhật trong nền ({percent}%) — bấm để xem chi tiết',
  'v{version} is available — downloading in the background. Click for details':
    'Đã có v{version} — đang tải trong nền. Bấm để xem chi tiết'
}

export default viShell
