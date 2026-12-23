/** Git panel: changes, history and diff views. */
const viGit: Record<string, string> = {
  // Panel toolbar: tabs, branch chip tooltip, refresh and error banner
  'Git views': 'Chế độ xem Git',
  Changes: 'Thay đổi',
  History: 'Lịch sử',
  'Working tree changes': 'Thay đổi trong working tree',
  'Commit history': 'Lịch sử commit',
  '{name} is not published — no upstream branch': '{name} chưa publish — chưa có branch upstream',
  // Singular/plural pairs: English keeps both forms, Vietnamese reuses one text.
  '{ahead} commit not pushed, {behind} behind {upstream}':
    '{ahead} commit chưa push, {behind} phía sau {upstream}',
  '{ahead} commits not pushed, {behind} behind {upstream}':
    '{ahead} commit chưa push, {behind} phía sau {upstream}',
  '{ahead} commit not pushed to {upstream}': '{ahead} commit chưa push lên {upstream}',
  '{ahead} commits not pushed to {upstream}': '{ahead} commit chưa push lên {upstream}',
  '{behind} commit behind {upstream}': '{behind} commit phía sau {upstream}',
  '{behind} commits behind {upstream}': '{behind} commit phía sau {upstream}',
  'Up to date with {upstream}': 'Đã đồng bộ với {upstream}',
  '{ahead} commit not pushed': '{ahead} commit chưa push',
  '{ahead} commits not pushed': '{ahead} commit chưa push',
  '{behind} commit behind': '{behind} commit phía sau',
  '{behind} commits behind': '{behind} commit phía sau',
  Refresh: 'Làm mới',
  'Refresh Git status': 'Làm mới trạng thái Git',
  Dismiss: 'Ẩn',
  'Loading Git status…': 'Đang tải trạng thái Git…',
  'Not a Git repository': 'Không phải Git repository',
  'Open a folder that is tracked by Git to see its changes.':
    'Mở một thư mục được Git theo dõi để xem các thay đổi.',

  // Changes tab: file status tooltips, empty states and the diff pane
  Added: 'Đã thêm',
  Deleted: 'Đã xóa',
  Renamed: 'Đã đổi tên',
  Untracked: 'Chưa theo dõi',
  'Type changed': 'Đã đổi loại',
  Modified: 'Đã sửa',
  'Working tree clean': 'Working tree sạch',
  'No uncommitted changes.': 'Không có thay đổi nào chưa commit.',
  'working tree': 'working tree',
  'Hide changed files': 'Ẩn danh sách tệp đã thay đổi',
  'Show changed files': 'Hiện danh sách tệp đã thay đổi',
  'Toggle changed files': 'Bật/tắt danh sách tệp đã thay đổi',
  'Select a file': 'Chọn một tệp',
  'Pick a changed file to read its diff here.': 'Chọn một tệp đã thay đổi để xem diff tại đây.',
  'Loading diff…': 'Đang tải diff…',
  'Resize changed files': 'Đổi kích thước danh sách tệp đã thay đổi',
  Staged: 'Đã stage',

  // History tab: relative times, filter, empty states and the commit detail
  'just now': 'vừa xong',
  '{n}m ago': '{n} phút trước',
  '{n}h ago': '{n} giờ trước',
  yesterday: 'hôm qua',
  '{n}d ago': '{n} ngày trước',
  '{n} file': '{n} tệp',
  '{n} files': '{n} tệp',
  'Loading changes…': 'Đang tải thay đổi…',
  'No file changes.': 'Không có thay đổi tệp.',
  'Filter commits': 'Lọc commit',
  'Not pushed to {upstream}': 'Chưa push lên {upstream}',
  'Not pushed yet': 'Chưa push',
  'No commits yet': 'Chưa có commit nào',
  'No matching commits': 'Không có commit phù hợp',
  'Commits appear here once the repository has one.':
    'Commit sẽ xuất hiện ở đây khi repository có commit đầu tiên.',
  'Loading commits…': 'Đang tải commit…',
  'Load more': 'Tải thêm',
  Today: 'Hôm nay',
  Yesterday: 'Hôm qua',
  'All files': 'Tất cả tệp',

  // Diff view: empty state, folded hunk and the gap between hunks
  'No changes to display': 'Không có thay đổi để hiển thị',
  'The file content matches between the compared states.':
    'Nội dung tệp giống nhau giữa hai trạng thái được so sánh.',
  'Show {n} more line': 'Hiện thêm {n} dòng',
  'Show {n} more lines': 'Hiện thêm {n} dòng',
  '{n} unmodified line': '{n} dòng không đổi',
  '{n} unmodified lines': '{n} dòng không đổi'
}

export default viGit
