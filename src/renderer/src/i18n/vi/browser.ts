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
  'Search Google or enter a URL': 'Tìm trên Google hoặc nhập URL',
  'Enter a valid URL or path.': 'Hãy nhập URL hoặc đường dẫn hợp lệ.',
  'Loading...': 'Đang tải...',

  // BrowserErrorPage
  "This site can't be reached": 'Không thể truy cập trang này',
  "This page isn't working": 'Trang này không hoạt động',
  "Your connection isn't private": 'Kết nối của bạn không riêng tư',
  'No internet': 'Không có kết nối mạng',
  'File not found': 'Không tìm thấy tệp',
  'Access denied': 'Không có quyền truy cập',
  '{host} did not provide a valid security certificate.': '{host} không cung cấp chứng chỉ bảo mật hợp lệ.',
  "{host}'s server address could not be found. Check the address for typos.":
    'Không tìm thấy địa chỉ máy chủ của {host}. Hãy kiểm tra xem có gõ nhầm không.',
  '{host} refused to connect.': '{host} đã từ chối kết nối.',
  '{host} took too long to respond.': '{host} mất quá nhiều thời gian để phản hồi.',
  '{host} closed the connection.': '{host} đã đóng kết nối.',
  'Check your network connection, then reload the page.': 'Kiểm tra kết nối mạng rồi tải lại trang.',
  'It may have been moved, renamed or deleted.': 'Tệp có thể đã bị di chuyển, đổi tên hoặc xóa.',
  'This file cannot be read.': 'Không đọc được tệp này.',
  '{host} redirected too many times.': '{host} đã chuyển hướng quá nhiều lần.',
  '{host} did not send any data.': '{host} không gửi dữ liệu nào.',
  '{host} returned an error with no page.': '{host} trả về lỗi mà không có nội dung trang.',
  'The page may be temporarily down or may have moved to a new address.':
    'Trang có thể đang tạm ngừng hoạt động hoặc đã chuyển sang địa chỉ mới.',

  // BrowserViewport
  'This tab crashed.': 'Tab này đã gặp sự cố.',
  'No open tabs': 'Không có tab nào đang mở',

  // Settings → Browser
  'The browser the agent opens and works in.': 'Trình duyệt mà agent dùng để mở và thao tác trang web.',
  'Which browser should the agent use?': 'Agent dùng trình duyệt nào?',
  'My Chrome': 'Chrome của tôi',
  'When off, Meow can click and type on any site without asking.':
    'Tắt đi thì Meow bấm và gõ trên mọi trang mà không hỏi.',
  'Cookies, sign-ins and cache.': 'Cookie, đăng nhập và bộ nhớ đệm.',
  'Chrome extension': 'Extension Chrome',
  'Connected and ready.': 'Đã kết nối và sẵn sàng.',
  'Not connected. Install it once and it connects on its own next time.':
    'Chưa kết nối. Cài một lần, lần sau tự kết nối.',
  'Show install steps': 'Xem cách cài',
  'Pick this folder when Chrome asks where the extension is.': 'Chọn thư mục này khi Chrome hỏi nơi tải extension.',
  'Open folder': 'Mở thư mục',

  // NoticeStack
  'Chrome wants to connect': 'Chrome muốn kết nối',
  'Allow it once and this extension connects on its own next time. ID: {id}':
    'Cho phép một lần, các lần sau extension này tự kết nối. ID: {id}',
  'The agent needs Chrome': 'Agent cần Chrome',
  'Chrome is the chosen browser, but its extension is not connected yet.':
    'Bạn đang chọn Chrome nhưng extension chưa kết nối.',
  'Open settings': 'Mở cài đặt',

  'Default browser backend': 'Backend trình duyệt mặc định',
  'Built-in': 'Tích hợp sẵn',
  'Ask before acting on a new site': 'Hỏi trước khi thao tác trên trang mới',
  'Meow can click and type on any site without asking.': 'Meow có thể nhấp và nhập trên mọi trang mà không hỏi.',
  'Browsing data': 'Dữ liệu duyệt web',
  'Clear browsing data': 'Xóa dữ liệu duyệt web',
  'Browsing data cleared.': 'Đã xóa dữ liệu duyệt web.',
  'Saving…': 'Đang lưu…',
  Allow: 'Cho phép',
  Deny: 'Từ chối',
  'Extension Folder': 'Thư mục extension',
  'Trusted extensions': 'Extension tin cậy',
  'These extension ids connect without asking. Revoking disconnects one immediately.':
    'Các extension id này kết nối mà không cần hỏi. Thu hồi sẽ ngắt kết nối ngay lập tức.',
  Revoke: 'Thu hồi',
  'Sign out of all sites in the built-in browser and delete its cookies, storage and cache? This cannot be undone. Open pages may need to be reloaded.':
    'Đăng xuất khỏi mọi trang trong trình duyệt tích hợp sẵn và xóa cookie, storage và cache của nó? Không thể hoàn tác. Các trang đang mở có thể cần được tải lại.'
}

export default viBrowser
