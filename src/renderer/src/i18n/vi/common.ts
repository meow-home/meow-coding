/** Shared dialogs and panels: confirm/update/install dialogs, empty state, menus, right panel. */
const viCommon: Record<string, string> = {
  // App-level dialogs and the shared modal shell
  'Discard unsaved changes': 'Bỏ thay đổi chưa lưu',
  'This session has files with unsaved changes. Delete it and discard them?':
    'Session này có tệp còn thay đổi chưa lưu. Xóa session và bỏ các thay đổi đó?',
  'Some open files have unsaved changes. Close them and discard the changes?':
    'Một số tệp đang mở có thay đổi chưa lưu. Đóng chúng và bỏ các thay đổi đó?',
  Discard: 'Bỏ thay đổi',
  Update: 'Cập nhật',
  'This is the latest version{version}.': 'Đây là phiên bản mới nhất{version}.',
  Close: 'Đóng',
  // Confirm dialog
  Confirm: 'Xác nhận',
  Cancel: 'Hủy',

  // Update dialog
  'Keep working': 'Tiếp tục làm việc',
  'Restarting when ready…': 'Sẽ khởi động lại khi sẵn sàng…',
  Later: 'Để sau',
  'Restart now': 'Khởi động lại ngay',
  'Update & Restart': 'Cập nhật & khởi động lại',
  'Update ready': 'Cập nhật đã sẵn sàng',
  'Downloading update': 'Đang tải cập nhật',
  'Update available': 'Có bản cập nhật',
  '{percent}% — restarting as soon as the download finishes.':
    '{percent}% — sẽ khởi động lại ngay khi tải xong.',
  '{percent}% — downloading in the background, it installs when you quit.':
    '{percent}% — đang tải ở chế độ nền, bản cập nhật sẽ được cài khi bạn thoát ứng dụng.',
  'Downloading in the background — it installs when you quit. Restart when it is ready to apply it sooner.':
    'Đang tải ở chế độ nền — bản cập nhật sẽ được cài khi bạn thoát ứng dụng. Khởi động lại khi bản cập nhật sẵn sàng để áp dụng sớm hơn.',
  'Downloaded and ready — it installs when you quit. Restart now to apply it immediately.':
    'Đã tải xong và sẵn sàng — bản cập nhật sẽ được cài khi bạn thoát ứng dụng. Khởi động lại ngay để áp dụng luôn.',

  // Update toast
  'Show update details': 'Xem chi tiết cập nhật',
  'v{version} is ready': 'v{version} đã sẵn sàng',
  'Installs when you quit.': 'Sẽ cài khi bạn thoát ứng dụng.',
  'Dismiss update notice': 'Bỏ qua thông báo cập nhật',

  // Empty state
  'A workspace is open but has no sessions yet. Use "+" in the sidebar to add one.':
    'Workspace đang mở nhưng chưa có session nào. Dùng "+" ở thanh bên để thêm session.',
  'Select a project in the sidebar, or add a new project to get started.':
    'Chọn một dự án ở thanh bên, hoặc thêm dự án mới để bắt đầu.',

  // File context menu
  'Copy path': 'Sao chép đường dẫn',
  'Open in VS Code': 'Mở trong VS Code',
  'Reveal in Folder': 'Hiện trong thư mục',

  // Browser Bridge install guide
  'Install Meow Browser Bridge': 'Cài Meow Browser Bridge',
  'Open chrome://extensions': 'Mở chrome://extensions',
  'Extension Folder': 'Thư mục extension',
  'Open Chrome Extensions Page': 'Mở trang tiện ích của Chrome',
  'Click {action} below or navigate to {url} in Chrome.':
    'Nhấn {action} bên dưới, hoặc mở {url} trong Chrome.',
  'Enable Developer Mode': 'Bật Developer mode',
  "Toggle on {mode} using the switch in the top-right corner of Chrome's Extensions page.":
    'Bật {mode} bằng công tắc ở góc trên bên phải trang Extensions của Chrome.',
  'Load Unpacked Extension': 'Tải tiện ích chưa đóng gói',
  'Click {action} in the top toolbar and select the directory below:':
    'Nhấn {action} trên thanh công cụ phía trên và chọn thư mục bên dưới:',
  'Approve Extension': 'Phê duyệt tiện ích',
  'Open the Browser Bridge dialog in Meow. When the extension connects it asks once — click {action}. Later connections from that extension are trusted automatically.':
    'Mở hộp thoại Browser Bridge trong Meow. Khi tiện ích kết nối, Meow sẽ hỏi một lần — hãy nhấn {action}. Những lần kết nối sau của tiện ích đó sẽ được tin cậy tự động.',
  'The extension only connects to Meow on this machine ({host}) and must be approved in Meow before it can drive Chrome.':
    'Tiện ích chỉ kết nối tới Meow trên máy này ({host}) và phải được phê duyệt trong Meow trước khi có thể điều khiển Chrome.',

  // Right panel tabs
  'Right panel tabs': 'Các tab của panel bên phải',
  'Directory Tree': 'Cây thư mục',
  Artifacts: 'Artifact',

  // Artifacts panel
  'just now': 'vừa xong',
  '{n}m ago': '{n} phút trước',
  '{n}h ago': '{n} giờ trước',
  '{n}d ago': '{n} ngày trước',
  'Clear artifacts': 'Xóa artifact',
  Clear: 'Xóa',
  'No artifacts yet': 'Chưa có artifact nào',

  // Directory tree
  'No project open': 'Chưa mở dự án nào',
  'Loading…': 'Đang tải…',
  Explorer: 'Explorer',
  Refresh: 'Làm mới',

  // Background pane
  'click to open': 'nhấn để mở'
}

export default viCommon
