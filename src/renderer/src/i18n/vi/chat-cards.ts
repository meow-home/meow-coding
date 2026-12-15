/** Chat cards: context footer, tool/todo/background cards, sub-agent overlay, lightbox, pet. */
const viChatCards: Record<string, string> = {
  // Context footer (ring, popover, breakdown)
  'Context usage': 'Mức dùng ngữ cảnh',
  'Context {percent}% remaining': 'Ngữ cảnh còn {percent}%',
  'Context composition': 'Thành phần ngữ cảnh',
  'context': 'ngữ cảnh',
  '({percent}% left)': '(còn {percent}%)',
  'tokens': 'token',
  '{input} in / {output} out': '{input} vào / {output} ra',
  'cost': 'chi phí',
  'breakdown': 'phân bổ',
  '{tokens} estimated': 'ước tính {tokens}',
  'Free space': 'Chỗ trống',

  // Tool call card / cluster
  'running…': 'đang chạy…',
  'thought': 'suy nghĩ',
  'Thinking…': 'Đang suy nghĩ…',
  'Open the Git changes': 'Mở thay đổi Git',
  '{count} failed': '{count} thất bại',

  // Todo card
  'Tasks': 'Công việc',

  // Background tasks card
  'Background tasks': 'Tác vụ nền',
  '{count} running': '{count} đang chạy',
  '{count} done': '{count} xong',
  'Open pane': 'Mở pane',
  'Open pane →': 'Mở pane →',
  'Expand': 'Mở rộng',
  'Collapse': 'Thu gọn',
  'Expand background tasks': 'Mở rộng tác vụ nền',
  'Collapse background tasks': 'Thu gọn tác vụ nền',
  'waiting': 'đang chờ',
  'done': 'xong',
  'Stop watching': 'Dừng theo dõi',
  'Stop watching {label}': 'Dừng theo dõi {label}',
  'Dismiss': 'Ẩn',
  'Dismiss {label}': 'Ẩn {label}',
  '{n}s ago': '{n} giây trước',
  '{n}m ago': '{n} phút trước',
  '{n}h ago': '{n} giờ trước',
  "Updates live · outside this turn's steps": 'Cập nhật trực tiếp · ngoài các bước của lượt này',

  // Image lightbox
  'Image preview': 'Xem trước ảnh',
  'Close (Esc)': 'Đóng (Esc)',
  'Close image': 'Đóng ảnh',
  'Image zoom': 'Thu phóng ảnh',
  'Zoom in': 'Phóng to',
  'Zoom in (+)': 'Phóng to (+)',
  'Zoom out': 'Thu nhỏ',
  'Zoom out (−)': 'Thu nhỏ (−)',
  'Reset to fit': 'Đặt lại cho vừa khung',
  'Zoom {percent}%, reset to fit': 'Thu phóng {percent}%, đặt lại cho vừa khung',
  'Fit to window': 'Vừa cửa sổ',
  'Fit to window (0)': 'Vừa cửa sổ (0)',
  'Actual size (100%)': 'Kích thước thật (100%)',

  // Markdown command box
  'Run in terminal': 'Chạy trong terminal',
  'Copy command': 'Sao chép lệnh',

  // Sub-agent overlay
  'running': 'đang chạy',
  'completed': 'hoàn tất',
  'cancelled': 'đã hủy',
  'error': 'lỗi',
  'background': 'chạy nền',
  'Task Metadata': 'Thông tin tác vụ',
  'Task ID': 'ID tác vụ',
  'Click to copy full Task ID': 'Bấm để sao chép toàn bộ ID tác vụ',
  'Mode': 'Chế độ',
  'Background': 'Chạy nền',
  'Foreground': 'Chạy trực tiếp',
  'Total Tools': 'Tổng số công cụ',
  'Executed Tools': 'Công cụ đã chạy',
  'No tool executions yet': 'Chưa chạy công cụ nào',
  'Output Stream': 'Luồng đầu ra',
  'Agent is running…': 'Agent đang chạy…',
  '(No output recorded)': '(Không có đầu ra được ghi lại)',
  'Task Result': 'Kết quả tác vụ'
}

export default viChatCards
