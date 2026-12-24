/** Settings tabs: context, permissions, updates, external delegation, commands, CLI. */
const viSettingsTabs: Record<string, string> = {
  // Context tab
  'Manage agent context limits, auto-compaction boundaries, tool result previews, and desktop notifications.':
    'Quản lý giới hạn ngữ cảnh của agent, mốc tự động nén, bản xem trước kết quả công cụ và thông báo trên desktop.',
  'Session & Compaction Limits': 'Giới hạn session & nén ngữ cảnh',
  'Configure tool execution steps and token thresholds for active sessions.':
    'Thiết lập số bước chạy công cụ và ngưỡng token cho các session đang hoạt động.',
  'Max steps per turn': 'Số bước tối đa mỗi lượt',
  unlimited: 'không giới hạn',
  'Empty = unlimited; loops are stopped by the stuck detector.':
    'Để trống = không giới hạn; bộ phát hiện kẹt sẽ dừng các vòng lặp.',
  'MCP output max tokens': 'Token tối đa cho đầu ra MCP',
  'Tool results above limit write to file preview. Empty = 25000.':
    'Kết quả công cụ vượt ngưỡng sẽ được ghi ra tệp xem trước. Để trống = 25000.',
  'Auto-compact context': 'Tự động nén ngữ cảnh',
  'Automatically summarize older context when the context limit is approached.':
    'Tự động tóm tắt ngữ cảnh cũ khi gần chạm giới hạn ngữ cảnh.',
  Notifications: 'Thông báo',
  'Choose when desktop alerts appear for background agent activity.':
    'Chọn thời điểm hiện cảnh báo desktop cho hoạt động của agent chạy nền.',
  'Notify when input is required': 'Thông báo khi cần nhập liệu',
  'Trigger notification when an agent pauses for user confirmation or input.':
    'Gửi thông báo khi agent tạm dừng để chờ bạn xác nhận hoặc nhập liệu.',
  'Notify on completion or error': 'Thông báo khi hoàn tất hoặc gặp lỗi',
  'Send alert when an agent finishes running or encounters an unhandled error.':
    'Gửi cảnh báo khi agent chạy xong hoặc gặp lỗi chưa được xử lý.',
  'Advanced Compaction Tuning': 'Tinh chỉnh nén nâng cao',
  Optional: 'Tùy chọn',
  'Fine-tune buffer allocations, tail turns, and tool result truncations (empty = auto).':
    'Tinh chỉnh vùng đệm, số lượt cuối và mức cắt kết quả công cụ (để trống = tự động).',
  'Toggle advanced settings': 'Mở/đóng thiết lập nâng cao',
  'Buffer (tokens)': 'Vùng đệm (token)',
  'Tokens reserved before compaction triggers.': 'Số token dự trữ trước khi kích hoạt nén.',
  'Keep recent tokens': 'Giữ lại token gần đây',
  'Recent tokens kept verbatim during compaction.': 'Số token gần đây được giữ nguyên khi nén.',
  'Tail turns': 'Số lượt cuối',
  'Recent turns kept verbatim during compaction.': 'Số lượt gần đây được giữ nguyên khi nén.',
  'Tool output max chars': 'Ký tự tối đa của đầu ra công cụ',
  'Tool results are cut to this length in the text that compaction summarizes.':
    'Kết quả công cụ bị cắt còn số ký tự này trong phần văn bản mà bước nén tóm tắt.',
  'Tool output max bytes': 'Byte tối đa của đầu ra công cụ',
  'Threshold for writing tool output preview file.': 'Ngưỡng để ghi tệp xem trước đầu ra công cụ.',
  'Tool output max lines': 'Dòng tối đa của đầu ra công cụ',
  'Maximum lines kept in tool-result preview.':
    'Số dòng tối đa giữ lại trong bản xem trước kết quả công cụ.',
  'auto ≈ {n} tokens': 'tự động ≈ {n} token',
  auto: 'tự động',

  // Permissions tab
  'Configure safety rules for agent tools. Plan mode is strictly read-only; these policies apply during build execution mode.':
    'Thiết lập quy tắc an toàn cho các công cụ của agent. Chế độ Plan chỉ đọc tuyệt đối; các quy tắc này áp dụng khi chạy ở chế độ Build.',
  '{n} Allowed': '{n} cho phép',
  '{n} Prompt': '{n} hỏi xác nhận',
  '{n} Denied': '{n} từ chối',
  Allow: 'Cho phép',
  'Always run automatically': 'Luôn chạy tự động',
  Ask: 'Hỏi',
  'Prompt for confirmation': 'Hỏi để xác nhận',
  Deny: 'Từ chối',
  'Block execution completely': 'Chặn hoàn toàn việc thực thi',
  'Read file contents from workspace': 'Đọc nội dung tệp trong workspace',
  'Create new files or overwrite existing files': 'Tạo tệp mới hoặc ghi đè tệp đã có',
  'Modify specific content inside files': 'Sửa nội dung cụ thể bên trong tệp',
  'Find files matching pattern paths': 'Tìm tệp khớp với đường dẫn mẫu',
  'Search codebase using regular expressions': 'Tìm trong codebase bằng biểu thức chính quy',
  'Apply unified diff patches to files': 'Áp dụng patch unified diff vào tệp',
  'Create and update session task checklist': 'Tạo và cập nhật danh sách việc của session',
  'Ask interactive questions with form options': 'Đặt câu hỏi tương tác kèm lựa chọn',
  'Fetch and parse text content from web URLs': 'Tải và phân tích nội dung văn bản từ URL',
  'Search web for documentation and answers': 'Tìm trên web tài liệu và câu trả lời',
  'Execute shell commands in terminal': 'Chạy lệnh shell trong terminal',
  'Load reusable subagent skill instructions': 'Nạp hướng dẫn skill tái sử dụng cho subagent',
  'Execute git version control commands': 'Chạy lệnh quản lý phiên bản Git',
  'Spawn background subagent execution tasks': 'Chạy tác vụ subagent ở chế độ nền',
  'Undo session file changes': 'Hoàn tác thay đổi tệp của session',
  // Computer use
  'Desktop apps, when computer use is on; you still approve each app': 'Ứng dụng trên máy, khi đã bật điều khiển máy tính; bạn vẫn duyệt từng ứng dụng',
  'Computer use': 'Điều khiển máy tính',
  'Let Meow see and use the desktop apps you approve, with your mouse and keyboard or in the background.':
    'Cho Meow xem và dùng các ứng dụng bạn đã duyệt, bằng chuột và bàn phím của bạn hoặc ở chế độ nền.',
  'Work with my mouse and keyboard': 'Làm việc bằng chuột và bàn phím của tôi',
  'Meow moves your mouse and types, on the whole screen. It asks each time, and Esc stops it.':
    'Meow di chuột và gõ phím trên toàn màn hình. Meow hỏi trước mỗi lần, và bạn nhấn Esc để dừng.',
  'Meow works inside the windows of the apps, and you keep your mouse and keyboard. Some apps do not support it.':
    'Meow làm việc bên trong cửa sổ ứng dụng, bạn vẫn dùng chuột và bàn phím như thường. Một số ứng dụng không hỗ trợ.',
  'Minimize other apps during full control': 'Thu nhỏ ứng dụng khác khi điều khiển toàn màn hình',
  'They come back afterwards. Meow never sees apps you have not approved.':
    'Các ứng dụng đó được mở lại sau khi xong. Meow không bao giờ thấy ứng dụng bạn chưa duyệt.',
  'Turn on computer use': 'Bật điều khiển máy tính',
  'Meow asks before each app it wants to use, in every session.': 'Meow hỏi trước khi dùng mỗi ứng dụng, trong từng session.',
  'Checking the helper…': 'Đang kiểm tra trình trợ giúp…',
  'The helper does not work: {reason}': 'Trình trợ giúp không hoạt động: {reason}',
  'The helper works.': 'Trình trợ giúp hoạt động tốt.',
  'Show what Meow is doing in the background': 'Hiện việc Meow đang làm ở chế độ nền',
  'Draws a frame and Meow\'s own pointer over the window in use. Your mouse does not move. Actions take a little longer.':
    'Vẽ viền và con trỏ riêng của Meow trên cửa sổ đang dùng. Chuột của bạn không di chuyển. Mỗi thao tác sẽ lâu hơn một chút.',
  'Denied apps': 'Ứng dụng bị chặn',
  'Requests for these apps are refused without asking you.': 'Yêu cầu dùng các ứng dụng này bị từ chối mà không hỏi bạn.',
  'Add app': 'Thêm ứng dụng',
  'Search apps...': 'Tìm ứng dụng...',
  'No matching app': 'Không có ứng dụng phù hợp',
  'No denied apps': 'Chưa chặn ứng dụng nào',
  'Remove {name}': 'Bỏ {name}',
  'Turn on computer use?': 'Bật điều khiển máy tính?',
  'Turn on': 'Bật',
  'Pictures and text of the apps you approve are sent to your model provider.': 'Hình ảnh và nội dung của ứng dụng bạn duyệt sẽ được gửi tới nhà cung cấp model.',
  'Text on the screen can try to mislead the model, more easily with a weaker one.': 'Chữ trên màn hình có thể tìm cách đánh lừa model, model yếu càng dễ bị lừa.',
  'Password fields are recognized only when the app marks them.': 'Ô mật khẩu chỉ được nhận ra khi ứng dụng có đánh dấu.',
  'Approvals limit mistakes; they are not a sandbox. An agent that may run commands can already control the computer.':
    'Việc duyệt giúp hạn chế sai sót chứ không cách ly hoàn toàn. Agent được phép chạy lệnh vốn đã có thể điều khiển máy tính.',
  'All browser tools; script and site prompts follow the per-tool rules below':
    'Tất cả công cụ trình duyệt; prompt chạy script và thao tác trên trang theo quy tắc từng công cụ bên dưới',
  'Run scripts in the page with your signed-in session':
    'Chạy script trong trang bằng phiên đăng nhập của bạn',
  'Click on a non-loopback site in the browser':
    'Bấm vào trang web không phải loopback trong trình duyệt',
  'Type into a non-loopback site in the browser':
    'Nhập văn bản vào trang web không phải loopback trong trình duyệt',
  'Select an option on a non-loopback site in the browser':
    'Chọn một mục trong trang web không phải loopback trong trình duyệt',

  // Updates tab
  'Software Updates': 'Cập nhật phần mềm',
  'Meow checks GitHub Releases on startup and downloads new versions in the background. The update installs silently when you quit — restart now to apply it sooner.':
    'Meow kiểm tra GitHub Releases khi khởi động và tải bản mới trong nền. Bản cập nhật được cài âm thầm khi bạn thoát — khởi động lại ngay để áp dụng sớm hơn.',
  "You're on the latest version": 'Bạn đang dùng phiên bản mới nhất',
  'Running version v{version}.': 'Đang chạy phiên bản v{version}.',
  'No updates pending.': 'Không có bản cập nhật nào đang chờ.',
  'Checking for updates…': 'Đang kiểm tra cập nhật…',
  'Querying GitHub Releases for new updates.': 'Đang truy vấn GitHub Releases để tìm bản mới.',
  'Version v{version} is available': 'Đã có phiên bản v{version}',
  'Downloading in the background — it installs when you quit Meow.':
    'Đang tải trong nền — bản cập nhật sẽ được cài khi bạn thoát Meow.',
  'Update & Restart': 'Cập nhật & khởi động lại',
  'Downloading update… ({percent}%) — restarting when it finishes':
    'Đang tải bản cập nhật… ({percent}%) — sẽ khởi động lại khi tải xong',
  'Downloading update… ({percent}%)': 'Đang tải bản cập nhật… ({percent}%)',
  'Fetching release package from GitHub.': 'Đang lấy gói phát hành từ GitHub.',
  'Keep Working': 'Tiếp tục làm việc',
  'Download complete': 'Tải xong',
  'Installs silently when you quit Meow — or restart now to apply it.':
    'Bản cập nhật được cài âm thầm khi bạn thoát Meow — hoặc khởi động lại ngay để áp dụng.',
  'Restart Now': 'Khởi động lại ngay',
  'Update check failed': 'Kiểm tra cập nhật thất bại',
  'Updates not supported': 'Không hỗ trợ cập nhật',
  'Checking…': 'Đang kiểm tra…',
  'Check for Updates': 'Kiểm tra cập nhật',

  // External delegation tab
  'Loading…': 'Đang tải…',
  Disabled: 'Đã tắt',
  'Listening on 127.0.0.1:{port}': 'Đang lắng nghe trên 127.0.0.1:{port}',
  'Not listening': 'Không lắng nghe',
  'Not listening — {error}': 'Không lắng nghe — {error}',
  'Lets a local coding agent such as Claude Code delegate plan tasks to Meow through a loopback API. Requests need the token stored in the config file below.':
    'Cho phép một coding agent cục bộ như Claude Code ủy thác tác vụ lập kế hoạch cho Meow qua API loopback. Mỗi yêu cầu cần token lưu trong tệp cấu hình bên dưới.',
  'Allow external delegation': 'Cho phép ủy thác bên ngoài',
  Disable: 'Tắt',
  Enable: 'Bật',
  Status: 'Trạng thái',
  'Config file': 'Tệp cấu hình',
  'Copy token': 'Sao chép token',
  'Token copied to clipboard.': 'Đã sao chép token vào clipboard.',
  'Regenerate token': 'Tạo lại token',
  'Token regenerated at {time}. The CLI picks it up automatically; the old token is rejected.':
    'Đã tạo lại token lúc {time}. CLI sẽ tự động nhận token mới; token cũ bị từ chối.',
  'Install Claude skill': 'Cài Claude skill',
  'Installed to': 'Đã cài vào',

  // Commands tab
  'Slash commands expand into a prompt sent to the session. Template variables: {range}, {arguments}, {path} file refs, and {cmd} shell output.':
    'Lệnh slash được mở rộng thành prompt gửi cho session. Các biến mẫu: {range}, {arguments}, {path} tham chiếu tệp, và {cmd} kết quả shell.',
  '+ Add command': '+ Thêm lệnh',
  Edit: 'Sửa',
  Remove: 'Xóa',
  'Command "{name}" saved.': 'Đã lưu lệnh "{name}".',
  'Remove Command': 'Xóa lệnh',
  'Are you sure you want to remove slash command "/{name}"?':
    'Bạn có chắc muốn xóa lệnh slash "/{name}"?',
  'Edit /{name}': 'Sửa /{name}',
  'Add command': 'Thêm lệnh',
  Save: 'Lưu',
  Add: 'Thêm',
  'name (e.g. lint)': 'tên (ví dụ: lint)',
  description: 'mô tả',
  'template — e.g. Run the linter and fix any errors ($1 = path)':
    'template — ví dụ: Chạy linter và sửa mọi lỗi ($1 = đường dẫn)',

  // CLI agents tab
  Installed: 'Đã cài đặt',
  'agy was not found on this machine.': 'Không tìm thấy agy trên máy này.',
  Version: 'Phiên bản',
  '{version} (needs {min} or newer)': '{version} (cần {min} trở lên)',
  'Needs {min} or newer.': 'Cần {min} trở lên.',
  'Test run': 'Chạy thử',
  'Running a one-line prompt…': 'Đang chạy prompt một dòng…',
  'Not run yet. It confirms that agy is signed in and can answer.':
    'Chưa chạy. Bước này xác nhận agy đã đăng nhập và có thể trả lời.',
  'Passed in {seconds}s': 'Thành công sau {seconds}s',
  'Failed. See the output below.': 'Thất bại. Xem kết quả bên dưới.',
  'Uses the agy install and sign-in already on this machine':
    'Dùng bản cài và phiên đăng nhập agy có sẵn trên máy này',
  Ready: 'Sẵn sàng',
  'Not ready': 'Chưa sẵn sàng',
  'If the output mentions signing in, run {command} once in a terminal, sign in there, then run the test again.':
    'Nếu kết quả nhắc đến việc đăng nhập, hãy chạy {command} một lần trong terminal, đăng nhập ở đó rồi chạy lại bài kiểm tra.',
  'Check again': 'Kiểm tra lại',
  'Testing…': 'Đang chạy thử…',
  'Run test': 'Chạy thử',
  'CLI docs': 'Tài liệu CLI',
  'Install it by running this in a terminal, then click Check again:':
    'Cài đặt bằng cách chạy lệnh này trong terminal, rồi bấm Kiểm tra lại:',
  Copied: 'Đã sao chép',
  Copy: 'Sao chép',
  'Meow can hand a task to the Antigravity CLI with the {tool} tool, the same way it delegates to another session: just ask for it in chat. There is nothing to configure here. This page only checks that this machine is ready.':
    'Meow có thể giao việc cho Antigravity CLI bằng công cụ {tool}, giống như khi ủy thác cho một session khác: chỉ cần yêu cầu trong chat. Không có gì cần thiết lập ở đây. Trang này chỉ kiểm tra xem máy đã sẵn sàng chưa.'
}

export default viSettingsTabs
