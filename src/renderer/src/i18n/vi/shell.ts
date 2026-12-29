/** App shell: title bar, session title, panel toolbar, sidebar, branch chip. */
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
  'Copy session ID': 'Sao chép ID session',
  'Fork session': 'Rẽ nhánh session',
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

  // Branch chip under the composer
  'open the Git view': 'mở khung Git',
  '{count} file changed': '{count} tệp đổi',
  '{count} files changed': '{count} tệp đổi',
  'not published (no upstream branch)': 'chưa publish (branch chưa có upstream)',
  '{ahead} not pushed, {behind} behind {upstream}': '{ahead} chưa push, {behind} phía sau {upstream}',
  '{count} commit(s) not pushed to {upstream}': '{count} commit chưa push lên {upstream}',
  '{count} commit(s) behind {upstream}': '{count} commit phía sau {upstream}',
  'up to date with {upstream}': 'đã đồng bộ với {upstream}',
  '{count} changed file(s)': '{count} tệp đã thay đổi',
  '{count} commit(s) not pushed': '{count} commit chưa push',
  Folder: 'Thư mục',
  'Update available': 'Có bản cập nhật'
}

export default viShell
