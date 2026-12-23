/** Tasks panel and the session terminal tab. */
const viTasksTerminal: Record<string, string> = {
  // Tasks panel: row identity badges
  'Sub-session': 'Session con',
  'sub-session': 'session con',
  'Meow session': 'Session Meow',
  'Background shell': 'Shell nền',
  'Polled command': 'Lệnh poll',
  'Delegation': 'Ủy thác',

  // Tasks panel: state chips and age
  starting: 'đang khởi động',
  running: 'đang chạy',
  'waiting for you': 'đang chờ bạn',
  error: 'lỗi',
  'stopped · exit {code}': 'đã dừng · mã thoát {code}',
  stopped: 'đã dừng',
  'exited · {code}': 'đã thoát · {code}',
  exited: 'đã thoát',
  waiting: 'đang chờ',
  done: 'xong',
  'active {ago}': 'hoạt động {ago}',
  '{n}s ago': '{n} giây trước',
  '{n}m ago': '{n} phút trước',
  '{n}h ago': '{n} giờ trước',
  '{n}d ago': '{n} ngày trước',

  // Tasks panel: session card body
  'default model': 'model mặc định',
  'Last messages': 'Tin nhắn gần đây',
  'Loading…': 'Đang tải…',
  'No messages yet.': 'Chưa có tin nhắn nào.',
  you: 'bạn',
  'Open session': 'Mở session',
  'Open transcript': 'Mở bản ghi',
  Stop: 'Dừng',
  Delete: 'Xóa',
  'Stop session': 'Dừng session',
  'Kill process': 'Dừng process',
  'Stop watching': 'Dừng theo dõi',

  // Tasks panel: shell card body
  Command: 'Lệnh',
  Started: 'Bắt đầu',
  Output: 'Đầu ra',
  live: 'trực tiếp',
  Copy: 'Sao chép',
  '(no output yet)': '(chưa có đầu ra)',

  // Tasks panel: monitor card body
  Kind: 'Loại',
  'antigravity delegation': 'ủy thác Antigravity',
  'polled command': 'lệnh poll',
  delegation: 'ủy thác',
  'background shell': 'shell nền',
  Until: 'Đến',
  Finished: 'Đã xong',
  Result: 'Kết quả',
  Dismiss: 'Ẩn',

  // Tasks panel: toolbar, groups, empty state, delete confirmation
  Tasks: 'Công việc',
  task: 'tác vụ',
  tasks: 'tác vụ',
  'No tasks — background shells, polls, delegations and background sessions show up here.':
    'Chưa có tác vụ — shell nền, poll, ủy thác và session chạy nền sẽ hiện ở đây.',
  Active: 'Đang hoạt động',
  'Running': 'Đang chạy',
  'Done': 'Đã hoàn tất',
  'Stop all': 'Dừng tất cả',
  'Stop sub-agent': 'Dừng sub-agent',
  'View transcript': 'Mở hội thoại',
  '{count} earlier step(s)': '{count} bước trước đó',
  '{m}m {s}s': '{m} phút {s} giây',
  '{s}s': '{s} giây',
  '{h}h {m}m': '{h} giờ {m} phút',
  'Nothing runs in the background — sub-agents, shells, polls and sessions show up here.':
    'Không có gì chạy nền — sub-agent, shell, poll và phiên nền sẽ hiện ở đây.',
  'Delete session': 'Xóa session',
  'Delete session "{name}"? This cannot be undone.': 'Xóa session "{name}"? Không thể hoàn tác.',

  // Terminal tab
  'exited ({code})': 'đã thoát ({code})',
  'Restart terminal': 'Khởi động lại terminal',

  // Terminal context menu
  'Send selection to chat': 'Gửi phần đã chọn vào chat',
  'Send last 100 lines to chat': 'Gửi 100 dòng cuối vào chat',
  Paste: 'Dán',
  'Clear scrollback': 'Xóa scrollback'
}

export default viTasksTerminal
