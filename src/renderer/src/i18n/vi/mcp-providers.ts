/** Settings → Providers and MCP tabs. */
const viMcpProviders: Record<string, string> = {
  // ── Providers tab ────────────────────────────────────────────────────────
  'Configure AI provider connections, API keys, and custom endpoints. API keys are stored encrypted in the OS keychain.':
    'Cấu hình kết nối provider AI, API key và endpoint tùy chỉnh. API key được lưu mã hóa trong keychain của hệ điều hành.',
  'Connect Provider': 'Kết nối provider',
  'Connect your first provider': 'Kết nối provider đầu tiên',
  'No Providers Connected': 'Chưa kết nối provider nào',
  'Connect OpenAI, Anthropic, DeepSeek, or any custom OpenAI-compatible API to power agent sessions.':
    'Kết nối OpenAI, Anthropic, DeepSeek hoặc bất kỳ API tương thích OpenAI nào để chạy các session agent.',
  Default: 'Mặc định',
  'Key stored encrypted in OS keychain': 'Key được lưu mã hóa trong keychain của hệ điều hành',
  'OS Vaulted': 'Lưu trong keychain',
  'Key stored in settings': 'Key được lưu trong cài đặt',
  'key {key}': 'khóa {key}',
  'Standard API': 'API chuẩn',
  '{n} model': '{n} model',
  '{n} models': '{n} model',
  'Set as default provider for new sessions': 'Đặt làm provider mặc định cho session mới',
  'Set Default': 'Đặt mặc định',
  'Syncing...': 'Đang đồng bộ...',
  Sync: 'Đồng bộ',
  Edit: 'Sửa',
  'Disconnect provider': 'Ngắt kết nối provider',
  'Hide Synced Models': 'Ẩn model đã đồng bộ',
  'View Synced Models': 'Xem model đã đồng bộ',
  'Loading models...': 'Đang tải model...',
  'Accepts images': 'Nhận ảnh',
  '{model} accepts images': '{model} nhận ảnh',
  'Turn on for models that can read images returned by tools.': 'Bật cho model đọc được ảnh do công cụ trả về.',
  'No models available. Click "Sync" or add them in Edit.':
    'Chưa có model nào. Nhấn "Đồng bộ" hoặc thêm trong mục Sửa.',
  'Saved {id}. API key updated.': 'Đã lưu {id}. Đã cập nhật API key.',
  'Saved {id}. API key kept.': 'Đã lưu {id}. Giữ nguyên API key.',
  'Connected {id}. {n} model(s) synced.': 'Đã kết nối {id}. Đã đồng bộ {n} model.',
  'Connected {id}. Add models in the modal or they will sync when models.dev is reachable.':
    'Đã kết nối {id}. Hãy thêm model trong hộp thoại, hoặc chúng sẽ tự đồng bộ khi truy cập được models.dev.',
  'Disconnected {id}.': 'Đã ngắt kết nối {id}.',
  'Synced {id}. {n} model(s).': 'Đã đồng bộ {id}. {n} model.',
  'No models for {id}. Add them manually in Edit.':
    'Không có model nào cho {id}. Hãy thêm thủ công trong mục Sửa.',
  'Edit {id}': 'Chỉnh sửa {id}',
  'Connect {id}': 'Kết nối {id}',
  'Connect Custom Endpoint': 'Kết nối endpoint tùy chỉnh',
  'Search preset providers (OpenAI, Anthropic, DeepSeek...)':
    'Tìm provider có sẵn (OpenAI, Anthropic, DeepSeek...)',
  '{n} models available': '{n} model khả dụng',
  OR: 'HOẶC',
  'Custom OpenAI-compatible Endpoint': 'Endpoint tùy chỉnh tương thích OpenAI',
  'Connect Ollama, vLLM, LMStudio, LocalAI, or custom proxy':
    'Kết nối Ollama, vLLM, LMStudio, LocalAI hoặc proxy tùy chỉnh',
  '← Back to Provider Presets': '← Quay lại danh sách provider',
  'API Key': 'API key',
  'API key (leave blank to keep current key)': 'API key (để trống để giữ key hiện tại)',
  'Enter your API key': 'Nhập API key của bạn',
  'Stored encrypted in the OS keychain. Never displayed in plain text again.':
    'Được lưu mã hóa trong keychain của hệ điều hành. Sẽ không bao giờ hiển thị lại dưới dạng văn bản thuần.',
  'Base URL (Optional)': 'Base URL (tùy chọn)',
  'Provider ID': 'ID provider',
  'Provider Type': 'Loại provider',
  'Auto-detect (default)': 'Tự động nhận diện (mặc định)',
  'Automatically infer provider features': 'Tự động suy ra tính năng của provider',
  'Requires reasoning_content echo': 'Cần echo reasoning_content',
  'Standard OpenAI chat completions API': 'API chat completions chuẩn của OpenAI',
  'Anthropic Messages API format': 'Định dạng Anthropic Messages API',
  'Google Gemini AI API format': 'Định dạng Google Gemini AI API',
  'Manual Models (Optional)': 'Model thủ công (tùy chọn)',
  'Comma or space separated (e.g. gpt-4o, claude-3-5-sonnet)':
    'Phân tách bằng dấu phẩy hoặc dấu cách (vd. gpt-4o, claude-3-5-sonnet)',
  'Leave blank to auto-sync from': 'Để trống để tự động đồng bộ từ',
  '. Manual entries override the synced list.':
    '. Model nhập thủ công sẽ ghi đè danh sách đã đồng bộ.',
  Cancel: 'Hủy',
  'Saving...': 'Đang lưu...',
  'Save Changes': 'Lưu thay đổi',
  'Disconnect Provider': 'Ngắt kết nối provider',
  'Are you sure you want to disconnect provider "{name}"? Saved API key will be removed.':
    'Bạn có chắc muốn ngắt kết nối provider "{name}"? API key đã lưu sẽ bị xóa.',
  Disconnect: 'Ngắt kết nối',

  // ── MCP tab ──────────────────────────────────────────────────────────────
  'Model Context Protocol (MCP) servers extend agent capabilities with external tools, APIs, and services via stdio commands or HTTP endpoints (SSE & Streamable HTTP).':
    'Các server Model Context Protocol (MCP) mở rộng khả năng của agent bằng công cụ, API và dịch vụ bên ngoài thông qua lệnh stdio hoặc endpoint HTTP (SSE & Streamable HTTP).',
  '{connected} / {total} Connected': 'Đã kết nối {connected} / {total}',
  'Testing...': 'Đang kiểm tra...',
  'Test Connections': 'Kiểm tra kết nối',
  'Add Server': 'Thêm server',
  'No MCP Servers Configured': 'Chưa cấu hình MCP server nào',
  'Connect a stdio command (e.g. npx @playwright/mcp) or HTTP/SSE endpoint to equip agent tools.':
    'Kết nối một lệnh stdio (vd. npx @playwright/mcp) hoặc endpoint HTTP/SSE để trang bị công cụ cho agent.',
  'Add your first server': 'Thêm server đầu tiên',
  'Stdio Command': 'Lệnh stdio',
  '{n} tool': '{n} công cụ',
  '{n} tools': '{n} công cụ',
  Disconnected: 'Chưa kết nối',
  'Edit server': 'Chỉnh sửa server',
  'Remove server': 'Xóa server',
  'URL Endpoint': 'URL endpoint',
  'Configured Headers': 'Header đã cấu hình',
  Command: 'Lệnh',
  Arguments: 'Tham số',
  '(none)': '(không có)',
  'Edit MCP Server: {name}': 'Chỉnh sửa MCP server: {name}',
  'Add MCP Server': 'Thêm MCP server',
  'HTTP / SSE Endpoint': 'Endpoint HTTP / SSE',
  'Server Name': 'Tên server',
  'e.g. pms, playwright, github': 'vd. pms, playwright, github',
  'HTTP / SSE Endpoint URL': 'URL endpoint HTTP / SSE',
  'Transport Mode': 'Chế độ transport',
  'Auto (SSE → HTTP)': 'Tự động (SSE → HTTP)',
  'Auto tries SSE first and falls back to Streamable HTTP if needed.':
    'Chế độ tự động thử SSE trước và chuyển sang Streamable HTTP nếu cần.',
  'Bearer Token (Optional)': 'Bearer token (tùy chọn)',
  'Automatically creates Authorization: Bearer <token> header.':
    'Tự động tạo header Authorization: Bearer <token>.',
  'Custom Headers': 'Header tùy chỉnh',
  'Hide JSON Import': 'Ẩn nhập JSON',
  'Paste JSON': 'Dán JSON',
  'Add Row': 'Thêm dòng',
  'Paste JSON object above to auto-populate header fields.':
    'Dán đối tượng JSON ở trên để tự động điền các trường header.',
  'No custom headers added yet.': 'Chưa có header tùy chỉnh nào.',
  'Header (e.g. Authorization or X-Api-Key)': 'Header (vd. Authorization hoặc X-Api-Key)',
  'Header Value': 'Giá trị header',
  'Executable Command': 'Lệnh thực thi',
  'e.g. npx @playwright/mcp': 'vd. npx @playwright/mcp',
  'space separated arguments (optional)': 'các tham số cách nhau bằng dấu cách (tùy chọn)',
  'Disconnect MCP Server': 'Ngắt kết nối MCP server',
  'Are you sure you want to disconnect MCP server "{name}"?':
    'Bạn có chắc muốn ngắt kết nối MCP server "{name}"?'
}

export default viMcpProviders
