/** Browser dialog and the browser panel (toolbar, drawer, banner). */
const viBrowser: Record<string, string> = {
  // BrowserControlBanner
  'Meow is waiting for your approval in chat.': 'Meow đang chờ bạn phê duyệt trong chat.',
  'You have control. Meow is paused on this tab.': 'Bạn đang điều khiển. Meow tạm dừng trên tab này.',
  "I'm signed in": 'Tôi đã đăng nhập',
  'Hand back': 'Trả lại quyền',
  'Meow is using this tab': 'Meow đang dùng tab này',
  'Take over': 'Tiếp quản',

  // BrowserDrawer
  'No console messages': 'Không có thông báo console',
  'No requests': 'Không có request',
  'Console and network': 'Console và network',
  'Send to chat': 'Gửi vào chat',

  // BrowserTabBody
  'Dismiss error': 'Đóng lỗi',
  Browser: 'Trình duyệt',
  'New tab': 'Tab mới',

  // BrowserToolbar
  Back: 'Quay lại',
  Forward: 'Tiến tới',
  Stop: 'Dừng',
  Reload: 'Tải lại',
  Address: 'Địa chỉ',
  'Enter a URL or file path': 'Nhập URL hoặc đường dẫn tệp',
  'Enter a valid URL or path.': 'Hãy nhập URL hoặc đường dẫn hợp lệ.',
  'Loading...': 'Đang tải...',

  // BrowserViewport
  'This tab crashed.': 'Tab này đã gặp sự cố.',
  'No open tabs': 'Không có tab nào đang mở',

  // BrowserDialog: status pill
  'Paired (Port {port})': 'Đã kết nối (Port {port})',
  Paired: 'Đã kết nối',
  'Approval needed': 'Cần phê duyệt',
  'Waiting for extension': 'Đang chờ extension',
  Idle: 'Không hoạt động',

  // BrowserDialog: agent browser card
  'Agent browser': 'Trình duyệt của agent',
  'Which browser the agent drives by default.': 'Trình duyệt mà agent điều khiển mặc định.',
  'Default browser backend': 'Backend trình duyệt mặc định',
  'Built-in': 'Tích hợp sẵn',
  'Chrome: your real Chrome profile through the extension.': 'Chrome: profile Chrome thật của bạn thông qua extension.',
  'Built-in: runs in the Browser panel with its own sign-ins.': 'Tích hợp sẵn: chạy trong panel Browser với phiên đăng nhập riêng.',
  'Site approval': 'Phê duyệt trang',
  'Ask first': 'Hỏi trước',
  "Don't ask": 'Không hỏi',
  'Ask before acting on a new site': 'Hỏi trước khi thao tác trên trang mới',
  'Meow can click and type on any site without asking.': 'Meow có thể nhấp và nhập trên mọi trang mà không hỏi.',
  'Browsing data': 'Dữ liệu duyệt web',
  'Clear browsing data': 'Xóa dữ liệu duyệt web',
  'Browsing data cleared.': 'Đã xóa dữ liệu duyệt web.',
  'Saving…': 'Đang lưu…',

  // BrowserDialog: extension approval / connection cards
  'Extension wants to connect': 'Extension muốn kết nối',
  'Approve it once — later connections from this extension id are trusted automatically.':
    'Phê duyệt một lần — các kết nối sau từ extension id này sẽ được tin cậy tự động.',
  'Version {version}': 'Phiên bản {version}',
  Allow: 'Cho phép',
  Deny: 'Từ chối',
  'Active Connection': 'Kết nối đang hoạt động',
  'Chrome Extension is connected and ready for browser automation.':
    'Chrome Extension đã kết nối và sẵn sàng cho tự động hóa trình duyệt.',
  'Bridge Ready': 'Bridge sẵn sàng',
  'Connected via local loopback on port {port}.': 'Kết nối qua loopback cục bộ trên cổng {port}.',
  'Extension Folder': 'Thư mục extension',
  'Extension Setup': 'Thiết lập extension',
  'Install the Meow extension in Chrome. It asks for approval here the first time it connects.':
    'Cài extension Meow trong Chrome. Extension sẽ yêu cầu phê duyệt ở đây trong lần kết nối đầu tiên.',
  'Open Install Guide': 'Mở hướng dẫn cài đặt',

  // BrowserDialog: trusted extensions
  'Trusted extensions': 'Extension tin cậy',
  'These extension ids connect without asking. Revoking disconnects one immediately.':
    'Các extension id này kết nối mà không cần hỏi. Thu hồi sẽ ngắt kết nối ngay lập tức.',
  Revoke: 'Thu hồi',

  // BrowserDialog: clear-data confirmation
  'Sign out of all sites in the built-in browser and delete its cookies, storage and cache? This cannot be undone. Open pages may need to be reloaded.':
    'Đăng xuất khỏi mọi trang trong trình duyệt tích hợp sẵn và xóa cookie, storage và cache của nó? Không thể hoàn tác. Các trang đang mở có thể cần được tải lại.'
}

export default viBrowser
