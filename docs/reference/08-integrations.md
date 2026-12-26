# 08 — Integrations

Six external-system integrations plus one companion service.

## 8.1 MCP (Model Context Protocol)

`src/main/agent/mcp/manager.ts`, using `@modelcontextprotocol/sdk`.

### Configuration

`meow.json` `mcp` maps a server name to either a stdio spawn or an HTTP endpoint:

```jsonc
"mcp": {
  "playwright":  { "command": "npx", "args": ["-y", "@playwright/mcp@latest"], "env": {} },
  "remote-tool": { "url": "https://mcp.example.com/sse", "headers": { "Authorization": "Bearer secret-token" } }
}
```

A `command` containing spaces is split into `command` + `args` on load when `args` is empty.

### Lifecycle

`McpManager.connect(servers, projectPath)` closes everything, then for each server:

1. Create a `Client({ name: 'meow-coding', version: '0.1.0' })` advertising the `roots` capability.
2. Register a `ListRootsRequestSchema` handler returning the project directory as a root URI —
   Playwright MCP and similar servers ask the client for workspace roots and anchor file access and
   output directories on them.
3. Build the transport: `StdioClientTransport` (spawned through `buildSpawnCommand`, so Windows
   `.cmd` shims work), `SSEClientTransport`, or `StreamableHTTPClientTransport`. HTTP endpoints support `transportType` (`auto`, `sse`, `streamable-http`) with automatic fallback from SSE to Streamable HTTP when set to `auto`.
4. `connect()`, then `listTools()`.
5. Record status `connected` with the tool names, or `error` with the message. **A failing server
   never crashes the app** — it just shows as `error` in Settings → MCP.

`getTools()` returns `ToolDefinition`s wrapping each MCP tool. `closeAll()` runs on dispose.

### Output cap

The `run` wrapper truncates output exceeding `mcpOutput.maxTokens` (default
`DEFAULT_MCP_OUTPUT_TOKENS = 25000`) into a head/tail preview plus the path of the full text written
by `TruncationStore`. The file is keyed by the tool call id (not the tool name), so a second call to
the same tool cannot overwrite the file an earlier preview names; JSON payloads are pretty-printed on
disk. Without this a single verbose MCP call could consume the entire context.

### Images

`image` parts (PNG or JPEG) are stored through `ToolContext.saveImage` and returned in
`ToolRunResult.images`. A result with images only reads `(1 image)`; an image that cannot be decoded
adds `[1 image could not be read.]`. Hook calls (`callTool`) get the text form without the images.

### Wiring

MCP tools are merged into the agent tool map in `MeowAgentManager.syncTools()`, after user tools.
`syncTools()` runs on `init()`, `reload()` (i.e. after any settings save) and `reconnectMcp()`.
Status is surfaced through `Channels.McpStatus`.

**Permission note:** MCP tool names come from the server, so they match no default permission rule
and fall through to `ask` until the user adds one.

## 8.2 LSP (Language Server Protocol)

`src/main/agent/lsp/`.

| File | Role |
|---|---|
| `servers.ts` | The server registry and `serverFor(ext)` / `serverByName(name)` lookups |
| `client.ts` | One stdio LSP client: initialize, `textDocument/didOpen`/`didChange`, collect `textDocument/publishDiagnostics` |
| `manager.ts` | `LspManager` — a client per language; `diagnosticsText(filePath, text)` returns a summary string; `dispose()` on shutdown |

Registered servers:

| Key | Command | Extensions |
|---|---|---|
| `typescript` | `typescript-language-server --stdio` | ts, tsx, js, jsx, mjs, cjs |
| `eslint` | `vscode-eslint-language-server --stdio` | js, jsx, ts, tsx |
| `biome` | `biome lsp-proxy` | js, jsx, ts, tsx, json |

Behavior:

- Runs **only in the main process**; the renderer never talks to LSP.
- Errors are swallowed per client — an offline or unsupported language yields no diagnostics, not a
  crash.
- Disabled entirely when `meow.json` `lsp.enabled` is `false`; `LspManager` is optional in
  `MeowAgentManagerDeps`.
- Two consumers: `ToolContext.diagnostics` (so `write` and `edit` append diagnostics to their tool
  output automatically) and the explicit `lsp` tool (`goToDefinition`, `findReferences`, `hover`,
  `documentSymbol`).
- `lsp.diagnosticsTimeoutMs` defaults to 3000.

## 8.3 Chrome browser bridge

Lets the agent drive the user's **real** Chrome profile — logged-in sessions, real extensions, real
cookies — instead of a throwaway automation profile. This is the **opt-in** backend now
(`browser_start({ target: 'chrome' })` or `browser.backend: "chrome"` in `meow.json`); the built-in
browser below is the default. The agent also switches to Chrome by itself for tasks that need the user's own
sign-ins, and back to the built-in browser for local or public pages, following the turn reminder's browser block.

```
BrowserBridge (main)                    Meow Browser Bridge (Chrome MV3 extension)
  HTTP+WS on 127.0.0.1:3927   ◀────────▶  background service worker
  extension-id allowlist + Origin check   + content script (<all_urls>)
  pending command map                     + debugger API for console/network
```

### Protocol (`src/shared/browser-types.ts`)

| Direction | Message | Purpose |
|---|---|---|
| ext → bridge | `{ type: 'hello', extensionId, version? }` | Announce the extension id on connect |
| bridge → ext | `{ type: 'hello_result', ok, paired, pending?, error? }` | Trusted (silent pair), pending approval, or rejected |
| bridge → ext | `{ type: 'cmd', id, name, params, ownerId?, overlayLabels? }` | Execute a command; `ownerId` selects the session's working tab, `overlayLabels` carries the localized overlay strings |
| ext → bridge | `{ type: 'result', id, ok, data? \| error }` | Command result |
| ext → bridge | `{ type: 'event', name, data }` | `console`, `network`, `domChanged`, `tabUpdated`, `status` |
| ext ↔ bridge | `ping` / `pong` | Keepalive |

`BrowserStatus` ∈ `idle` | `listening` | `pending` | `paired` | `disconnected` | `error`.

`GET http://127.0.0.1:3927/api/status` returns `{ port, status }` (CORS-open) so the extension popup
can discover the bridge.

### Bridge behavior

- **Loopback only** (`127.0.0.1`), preferred port `3927` (`MEOW_BROWSER_BRIDGE_PORT` overrides it, used by e2e).
- Exactly **one** trusted extension socket at a time; a trusted id reconnecting replaces the previous
  socket, while an unknown connection is rejected without touching the paired one.
- Trust is an **extension-id allowlist** (`userData/browser-trusted.json`) plus an `Origin` check: a
  `hello` is accepted only when the handshake `Origin` equals `chrome-extension://<claimed id>`, so a
  web page cannot impersonate an approved id. A local process can forge the header, but it could
  already read the pairing code from the same machine — the gate is against the browser, not the OS. A trusted id pairs silently on every
  reconnect (MV3 service workers get suspended while idle and drop the WebSocket); an unknown id parks
  the socket in `pending` for 2 minutes until the renderer approves or denies it.
- A connection that is not the trusted socket has its `result` / `event` / `ping` messages ignored, and
  a paired socket is never evicted by an unknown connection.
- Commands time out after **30s**; every pending command is rejected with
  `browser bridge closed` on shutdown.
- Result post-processing:
  - a payload containing `base64` is written to `userData/browser-screenshots/browser-<ts>.png` and
    the tool receives `{ path }`
  - a payload containing a `tree` is written by `browser/snapshot-output.ts` (`writeSnapshotFile`, which
    renders it with `snapshotToText`) into `userData/browser-snapshots/browser-snapshot-<ts>.txt`; the
    tool receives `{ path, size, nodeCount, preview }`; the file and the preview start with the untrusted-content
    notice, and the preview carries the first 80 page lines
- Console and network events are ring-buffered (default 200 entries each) and exposed both to the
  agent (`browser_console` / `browser_network`) and to the renderer
  (`getBrowserConsoleLogs` / `getBrowserNetworkLogs`).

### The extension (`src/browser-extension/`)

Manifest V3, name **Meow Browser Bridge**.

| Field | Value |
|---|---|
| `permissions` | `tabs`, `scripting`, `storage`, `debugger`, `tabGroups`, `alarms` |
| `host_permissions` | `<all_urls>` |
| `background` | `background.js` (service worker) — the WS client and command dispatcher |
| `content_scripts` | `content.js` on `<all_urls>` at `document_idle` |
| `action` | `popup.html` — status card (green paired, amber waiting, red disconnected) with the next step, and the bridge port; follows the OS light/dark setting |

Other sources: `debug-session.ts` (Chrome debugger attach for console/network capture), `tab-policy.ts`
(pure working-tab reuse/cap rules) and `overlay.ts` (the shadow-DOM control overlay), plus
`src/shared/browser-ax-snapshot.ts` (accessibility-tree snapshot producing `role "name" [ref]` lines, plus the
settle → collect → merge → read sequence that both browser backends share).

**Tab reuse & cap** (`tab-policy.ts` + `background.ts`): working tabs are keyed per session
(`ownerId`, persisted as `meowWorkingTabs` in `chrome.storage.session`), so a subagent shares its
parent's tab while unrelated sessions do not hijack each other's. `navigate` picks, in order: the
session's working tab (`chrome.tabs.update` instead of a new tab), an idle Meow-group tab on the same
normalized URL (hash/trailing slash ignored), the oldest idle Meow-group tab (same window first, least
recently accessed, never active/pinned/paused/another session's working tab), and only then a new tab in
the **Meow** group (`reused: true` on the result when an existing tab was used). `openTab` really opens
a new tab until the group reaches `MAX_MEOW_TABS` (6), where it reuses that same idle candidate instead
of growing the group without bound.

**Control overlay** (`overlay.ts` + `content.ts`): while the extension acts on a tab it shows a
shadow-DOM overlay (`#meow-control-overlay`, `pointer-events: none` except its own buttons):
a solid blue band that turns the page into a rounded card (no outline), a status pill hanging from
its top centre (Meow mark, `Meow is controlling this tab` / localized
by main via `overlayLabels`, with a **Stop** button), and — for click/type/select/scroll/wait targets —
a translucent fill over the element, an arrow cursor, an action label (`click · button "Save changes"`) and a
click ripple. CDP ref actions measure the node in `Runtime.callFunctionOn` before dispatching; selector
and coordinate actions highlight from the content script. The state is held per tab, renewed by a 15 s
lease like the built-in shield, and re-synced after navigation (`overlaySync`, `tabs.onUpdated`).
`browser_evaluate` sends an `overlay` command with `mode: 'approval'` while the chat prompt is open
(amber) and clears it on denial/abort; Stop pauses control of that tab (a paused pill with **Resume**,
and commands targeting it fail with a paused error) until the user resumes. The overlay needs no extra
Chrome permissions and respects `prefers-reduced-motion`.

Build: `npm run build:extension` (esbuild, `scripts/build-extension.mjs`) → `out/browser-extension`.
This runs automatically via `predev` / `prebuild` / `predist*`.

### Install flow

1. On startup, `ensureExtensionInstalled(source, userData/browser-extension)` copies the built
   extension into `userData`. It **always re-syncs** rather than comparing manifest versions — a
   version comparison silently stops propagating source changes (new icons, for example) whenever a
   commit forgets to bump the manifest.
2. `browser_start` calls `showInstallGuide(true)` and Settings → Browser calls `showInstallGuide()`; both
   push `EventBrowserOpenInstallGuide`. For an agent (`byAgent`) the renderer shows the "The agent needs
   Chrome" card, which leads to Settings → Browser; for the user it opens the install steps right away.
3. `openChrome()` launches the resolved Chrome executable at `chrome://extensions`, or falls back to
   `shell.openExternal`.
4. `openExtensionFolder()` reveals `userData/browser-extension` so the user can "Load unpacked".
5. The extension announces its id; the app asks once ("Extension `<id>` wants to connect") and the
   user clicks **Allow**. Later connections from that id are silent.

**Design constraint:** the bridge runs on the user's real Chrome profile. Do **not** add a
per-project profile.

## 8.3b Built-in browser (default backend)

Every session gets its own tabs inside the app window and the agent drives them with the same
`browser_*` tools — no extension, no pairing and no Chrome profile.

- **Keyboard** (`browser-shortcuts.ts`): `before-input-event` on the page and the shield forwards `` Ctrl/Cmd+` `` (terminal) and `Ctrl/Cmd+Shift+B` (panel) to the renderer, `Ctrl/Cmd+L` focuses the URL bar, and `reload`/`back`/`forward` (`Ctrl/Cmd+R`, `F5`, `Ctrl/Cmd+Shift+R`, `Alt+Left/Right`, `Cmd+[/]`) run only while the agent's shield is down. Every match calls `preventDefault`, so the default menu never acts on Meow from a page; `Ctrl+W` is blocked outright. A crashed tab's reload routes through `loadUrl`, which re-enables the debugger.
- **Host** (`src/main/browser/electron-tab-host.ts`): one sandboxed `WebContentsView` per tab
  (`sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, no preload) on the
  `persist:meow-browser` partition with `backgroundThrottling: false`. It is attached to the main
  window's `contentView` at 1280×800, outside the visible area, with
  `Emulation.setDeviceMetricsOverride` — spike S2 showed that a plain off-screen view has a 0×0
  viewport in a visible window and every click misses. The debugger is attached with `Page`,
  `Runtime`, `Network`, `Log`, `DOM` and `Accessibility` enabled. The override is cleared while the tab
  is on screen; setting or clearing it before a main-frame navigation commits can crash the page's
  renderer (Electron 41), so `ViewportMetrics` (`viewport-metrics.ts`) holds a change back until the
  navigation commits or stops. A load or placement in flight when the renderer crashes fails instead of
  hanging.
- **Failed loads**: `did-fail-load` on the main frame (except `ERR_ABORTED`) is kept as `loadError` in `navState()` and
  `BrowserTabInfo` until the next `did-navigate`. User navigation then resolves and the renderer shows its error page;
  agent commands still return `failed to load …`.
- **Hardening** (`hardenBrowserPartition`): permission requests and checks deny everything except
  `clipboard-sanitized-write`; the main frame may navigate only to `http:`, `https:` and `about:blank`,
  while subframes also allow `about:srcdoc`, `blob:` and `data:` (`navigation-policy.ts`);
  `window.open` on an http(s) URL becomes a new tab of the same session; downloads are cancelled while
  the agent controls the tab.
- **Commands** (`src/main/browser/browser-tab.ts` + `cdp-commands.ts`): `read` (snapshot file),
  `click` (content-quad centre via `Input.dispatchMouseEvent`), `type` (`Input.insertText` after
  selecting the content), `select`, `scroll`, `waitFor`, `navigate`, `reload` and `closeTab`, all
  through one FIFO queue per tab with a 30 s command timeout. Console and network events are
  ring-buffered (200 entries each).
- **Control state** (`browser-tab.ts`): `idle → agent → idle` through a 15 s lease that is renewed by
  each command (paused while a command runs, armed again when it finishes) and released at the end of
  the turn (`EmbeddedBrowser.releaseOwner`). The user can take over (`agent`/`idle → user`): agent
  commands then wait up to 5 minutes for hand-back (`user is holding this tab` on timeout), and the
  first result afterwards carries a `[meow]` note to re-read the page. Hand-back clears the ref map.
  `host.setShield` is called on every transition (see the shield entry below).
- **Site approval** (`site-approval.ts`): `click`, `type` and `select` on a non-loopback main-frame origin ask
  "Allow Meow to act on this site?" with `Allow once` / `Allow this site for the session` / `Deny`. The origin is
  read from the page at action time and re-read after the answer (a change fails with `page changed during
  approval`); `Allow once` records nothing, session approvals live per owner (a subagent shares its parent's), and
  `browser.siteApproval: 'off'` in `meow.json` skips the check, as does a tool-level `allow` the user
  chose (`ToolContext.preapproved` — e.g. an explicit `browser_click: allow` rule from Settings → Permissions; the default `browser_*: allow` does not count). `localhost`, `127.0.0.1`, `[::1]` and `*.localhost`
  are exempt, lookalikes are not. The prompt runs in the `approval` state, outside the command clock, and settles
  on abort or tab close.
- **Script approval** (`browser-tab.ts` `scriptGate`, `chrome-backend.ts`): `evaluate` (`browser_evaluate`) asks
  "Run a script in this page?" on every call with the site and the script, `Run once` / `Always allow` / `Deny`. Unlike site
  approval it has no session memory, no loopback exemption and ignores `browser.siteApproval: 'off'`: a script runs
  with the page's signed-in session. `Always allow` calls `BrowserCall.allowAlways` (wired to `ToolContext.saveAlwaysAllow`)
  to save a project-level always-allow for `browser_evaluate`; from then on, as with any tool-level `allow` the user
  chose (a rule such as `browser_evaluate: allow`, a saved always-allow or a hook, carried as `ToolContext.preapproved`;
  not the default `browser_*: allow`), the prompt is skipped — that is the user asking for no prompts on
  the tool at all. The built-in backend uses the same `approval` state and origin re-check (and does not save when
  the origin changed during the prompt); the
  Chrome backend asks in `ChromeBackend` before the command reaches the bridge, and the extension runs it through
  `chrome.debugger` `Runtime.evaluate`.
- **Sensitive fields** (`cdp-commands.ts`): `type`/`select` refuse a password input or an `autocomplete` token
  `current-password`, `new-password`, `one-time-code` or `cc-*` (case-insensitive, on any element, so a
  `<select autocomplete="cc-exp-month">` is refused too) before the approval prompt and again inside the command;
  the error points at `browser_handoff`. A failed check refuses. Snapshots drop the value text Chromium exposes
  under a plaintext-editable node (inputs, textareas, plaintext contenteditable) while rich text and select options
  stay readable.
- **Handoff** (`browser_handoff`): the agent hands the tab to the user for sign-in, passwords, payment details or
  CAPTCHAs. The tab enters `user` with the reason, the shield hides and the queue holds with no command timeout; the
  tool returns only `{ originChanged }`. Entering the hold makes that tab the panel's active tab, fires a panel
  request and raises the "input needed" notification. Aborting (Stop) keeps the tab with the user and clears the
  reason.
- **Private logs during a hold**: console and network entries captured while `control === 'user'` are
  marked; the agent's `browser_console` / `browser_network` exclude them, including after hand-back,
  while the user's drawer reads the full buffers. A request is marked from the moment it starts, so a
  sign-in POST sent during a hold stays private even when its response arrives after hand-back.
- **Dialogs** (`browser-tab.ts`): while the agent owns the tab, `alert`/`beforeunload` are accepted and
  `confirm` is dismissed, and the next tool output names the dialog. On screen, a `user`/`idle` dialog
  stays with Electron's native `alert`/`confirm` and nothing is recorded for the agent; off screen the
  agent rule applies too, except while the user holds the tab, so an unseen page cannot pop an OS
  dialog. Electron shows no dialog and emits no CDP event for `prompt()`, so a page's `prompt()` call
  never returns (navigate away to recover).
- **Shield** (`electron-tab-host.ts`): a second transparent `WebContentsView` above the page with the
  same bounds, drawing the `#1d5ae5` target fill, cursor and label (same shapes as the extension's overlay) from an inline document. The logical shield
  state is per tab (`agent`/`approval` only); the physical view exists **only while the tab is on
  screen**, is created when the tab goes on screen with the shield up and destroyed when it leaves. It
  blocks keys through `before-input-event`, never takes focus, and is destroyed with the tab. A drawing
  error never fails a command.
- **Limits**: 8 tabs per session, 8 per app (spike S4: ~123 MB of working set per tab). Only the
  on-screen tab pays for a shield renderer: 8 agent-controlled tabs with one on screen measured 956 MB
  (9 renderers) versus 875 MB for the same tabs without shields; keeping 8 physical shields alive cost
  1490 MB (16 renderers) in the earlier measurement.
- **Panel IPC** (`EmbeddedBrowser`): `browserTabsList`, `browserTabCreate` (user tab, no panel request),
  `browserTabActivate`, `browserTabNavigate`/`browserTabHistory` (http(s) only, rejected while the agent
  holds the tab), `browserTabLogs` (the drawer path), `browserTakeOver`/`browserHandBack`,
  `browserPanelAttach`/`Detach`/`SetBounds` (CSS px × window zoom), `browserPanelFreeze`/`HideFrozen`/
  `Unfreeze` (generation guard) and `browserClearData`. Push events: tabs changed, panel request and the
  shortcut channel.
- **Choosing a backend**: `browser.backend` in `meow.json` (`builtin` default, or `chrome`) sets the
  default for every session; Settings → Browser writes it through `getSettings`/`saveSettings` without
  touching other fields. A session that already called `browser_start({ target })` keeps that choice
  for the rest of the session. A pending extension approval raises a card (`NoticeStack`) whichever
  backend is the default.
- **Guardrails, not a sandbox** (spec 7.3): site approval and the sensitive-field refusal protect
  against mistakes and prompt injection, not against a determined agent. An agent with an approved
  `bash` runs as the same OS user and can read `userData`, including the partition's files.
  Navigation is ungated, so a page or a URL can carry data out — the same exposure `webfetch` has
  today.
- **Known limits**: approval covers the main frame only; out-of-process iframes are not inspected;
  `prompt()` never returns in Electron (navigate away); the `browser_handoff` sidebar badge can lag
  behind the panel; terminal links use string columns, so a row with wide characters can be off by
  one per wide character; popups count toward the 8-tab app cap.

## 8.3c Computer use (desktop apps, Windows)

`src/main/computer` lets a session see and operate desktop apps, in the background or with the real pointer and keyboard (full control), through the helper `meow-desktop.exe`
(`sidecars/meow-desktop/windows`). Off by default; Settings → Computer use turns it on after stating the risks. The tools are listed in
[4.3b](04-tool-catalog.md#43b-computer-tools-computer_).

**Full control** needs a card of its own in every turn and ends with the turn, on Esc, when Windows is locked, or when the
helper dies. One session at a time has it, across all running Meow processes (a named mutex). Meanwhile:

- Every monitor shows a glowing border, a label with the current step, and a large pointer around the real one. Pictures for the
  model do not contain them.
- Meow minimizes itself and, with `hideOtherApps`, the apps that are not approved. It restores them afterwards, and comes back
  earlier when it has a question.
- Unapproved windows are painted over before a picture is written.
- Each action is checked against the app under the pointer or in front. The desktop and the taskbar can be clicked without an
  approval, and Start can be searched for names, but not for text that could be a command.
- Shortcuts that lock the computer, record it or run commands are refused (`keys.ts`).

Known limits: Esc and all input are out of reach while a window that runs as administrator is in front, and the user's own mouse
and keyboard keep working, so moving the mouse can disturb an action.

- **Approval:** each app needs the user's yes on a card, per session, kept in memory (2 h without use, 24 h in total). Some apps are always
  blocked (Meow itself, password managers, Windows security dialogs). Browsers and trading apps are view only; terminals and
  editors allow clicks but no typing.
- **Denied apps** in the settings are refused without a card, also when a session had approval.
- **One session per window**, until its turn ends. The chat shows a bar with **Stop** meanwhile. An action is refused while the user is
  working in the same window.
- **Drawing:** a frame, a label and a pointer of Meow's own show where it works. They lie directly above the window, let clicks through and are
  not part of the pictures the model gets. The user's mouse does not move. An action waits about 0.35 s for the pointer when the window can
  be seen. **Show what Meow is doing** in the settings turns it off.
- **Limits:** these are guardrails, not a sandbox. Actions that need the foreground, apps running as administrator and
  password fields are refused. A click on a file or list item selects it but does not open it, and Excel cells cannot be typed into.

## 8.4 OfficeCLI

`src/main/officecli/binary-manager.ts` + `agent/tools/office.ts`.

`OfficeCliBinary.resolveBinaryPath(signal)` resolves in order: a binary already on `PATH` → a
previously downloaded copy under `userData` → download.

Download sources, tried in order: the mirror `https://d.officecli.ai`, then GitHub releases of
`iOfficeAI/OfficeCLI`. The downloaded artifact is verified by checksum and a smoke test.
`OfficeCliVerificationError` (checksum mismatch, asset not listed, failed smoke test) **aborts** the
mirror→GitHub fallback rather than silently trying another source.

Asset naming by platform/arch:

| Platform-arch | Asset |
|---|---|
| `win32-x64` / `win32-arm64` | `officecli-win-x64.exe` / `officecli-win-arm64.exe` |
| `darwin-x64` / `darwin-arm64` | `officecli-mac-x64` / `officecli-mac-arm64` |
| `linux-x64` / `linux-arm64` | `officecli-linux-x64` / `officecli-linux-arm64` |

The `office` tool spawns the binary directly with an argv array (**no shell**), appends `--json`, and
sets `OFFICECLI_SKIP_UPDATE=1`. 120s default timeout, `tree-kill` on timeout, 1MB output cap per
stream. It defaults to permission `ask`.

## 8.5 Antigravity CLI

Meow can hand a task to the **Antigravity CLI** (`agy`) the same way it delegates to another session.
There is nothing to set up inside Meow: it uses the `agy` install and sign-in already on the machine,
and keeps no accounts, profiles, sessions or transcripts of its own.

### Modules

| Path | Role |
|---|---|
| `src/main/cli-agents/runtimes.ts` | `ANTIGRAVITY_CLI`: binary names, minimum version, install command |
| `src/main/cli-agents/binary-manager.ts` | Finds `agy` (known dirs, then PATH), `--version` semver check → `CliCheckResult` |
| `src/main/cli-agents/policy.ts` | Run mode + Meow permissions → CLI flags / `--settings` allow rules |
| `src/main/cli-agents/parsers/antigravity.ts` | stream-json NDJSON → transcript items + terminal result |
| `src/main/cli-agents/run-manager.ts` | Spawn, one run at a time, env allowlist, timeout, tree-kill |
| `src/main/cli-agents/index.ts` | `AntigravityCli` facade: `check`, `test`, `runTask`, `cancelTask` |
| `src/main/cli-agents/ipc.ts` | `cli:check`, `cli:test` |
| `src/renderer/src/components/settings/CliAgentsTab.tsx` | Settings → Antigravity CLI (readiness page) |

### Readiness (Settings → Antigravity CLI)

The settings page configures nothing. It answers one question: can this machine run a delegated task?

- **Check** (runs when the page opens, and on *Check again*): `agy` is searched in its known install
  directories (`%LOCALAPPDATA%\agy\bin`, `~/.agy/bin`, `~/.antigravity/bin`, `~/.local/bin`) and then on
  PATH, and `agy --version` must report `>= 1.5.0`. When it is missing, the page shows the vendor
  install command to copy; Meow never runs an installer itself.
- **Run test**: sends one short read-only prompt through the real headless path (90 s timeout, temp
  folder as cwd). A pass proves the sign-in works; a failure shows the CLI's own error output. Signing
  in is done by the user in a terminal (`agy`), not in Meow. The test is refused while a delegated task
  is running.

### Delegation from Meow

`delegate_cli({ task })` is available to user-origin Meow runs — the user just asks for it in chat. The
tool refuses (without queueing) when the check above is not ready. Otherwise it queues a
`SessionDelegation` with `targetKind: 'cli'` and the fixed target id `antigravity` (cap: 5 nonterminal),
so CLI tasks run one at a time in FIFO order. On completion the result is appended to the source Meow
session and wakes it — the same delivery path as session-to-session delegation, shown in the chat with
a `CLI result` label. Cancelling the delegation tree-kills the run.

Each run is a fresh headless invocation in the source session's project folder:
`agy -p <task> --output-format stream-json --mode accept-edits --settings <permissions> --print-timeout <duration>`.
The permission allow list is derived from Meow's own rules (`bash: allow` → commands,
`write`/`edit`/`apply-patch: allow` → file writes, `webfetch` not denied → URL reads). The child
environment is an allowlist (PATH/HOME/TEMP/locale/proxy); no API key from Meow's environment is
passed on. Result text is capped at 64 KiB, stderr at 16 KiB, and a run times out after 30 minutes.

### Limitations

- A run has no memory of earlier runs; feedback is sent as a new, self-contained task.
- The run's intermediate steps are not shown in Meow; only the final result reaches the chat.
- One Google sign-in per machine (whatever `agy` holds in the OS keyring); Meow does not switch accounts.

## 8.6 External delegation (Claude Code → Meow)

Lets an external coding agent — Claude Code running in the Claude desktop app — hand plan tasks to
Meow, get notified when each one finishes, verify the result itself, and send feedback into the same
Meow session. Built on `src/main/external-api/` (see its `AGENTS.md`) plus the existing
`SessionDelegationService`, with delegations tagged `sourceKind: 'external'`. **Disabled by default.**

### Flow

```
Claude (desktop) ─ Bash run_in_background ─▶ node meow-delegate.mjs start|send|models|status|cancel
                                                   │ HTTP 127.0.0.1:<port>, Bearer <token>
                                                   ▼
Meow main: ExternalApiServer ─▶ ExternalDelegationFacade ─▶ SessionDelegationService
                                                              └─▶ session "[claude] <plan title>"
```

Claude never polls through its own turns: the CLI blocks until the Meow task is terminal (or the
`/wait` timeout), and Claude Code re-invokes the model when the `run_in_background` command exits,
delivering the "task finished" message into the Claude session.

### Config file (`userData/external-api.json`)

`{ enabled, port, token, cliPath }` — see [06 — Data & Storage](06-data-and-storage.md#62-userdata-inventory).
`enabled` is the Settings toggle; `port` is the bound port, `null` when not listening (cleared on
disable and on quit); `token`
is 32 random bytes (hex), created once and kept until regenerated; `cliPath` is the CLI's copied
location under `userData/bin/`. The file is written with mode `0600` on POSIX.

### Routes

All routes are under `/v1`, JSON, and require `Authorization: Bearer <token>` (401 otherwise).

| Route | Behavior |
|---|---|
| `GET /v1/health` | `{ version }` |
| `GET /v1/models` | `{ models: ModelDto[] }` — every model the user has configured, so an external model can pick one before delegating. `ModelDto`: `{ id, provider, model, accountId?, accountLabel?, default? }`, where `id` is `provider/model` (the exact value `POST /v1/tasks` accepts) and `default` marks the model a task runs on when it names none. |
| `POST /v1/tasks` | Body `{ cwd, planKey, title?, task, sessionId?, model? }`. With `sessionId` (a target agent id), queues into that existing session. Without it, resolves/creates the per-plan session (`[claude] <title>`, auto-adding the project for `cwd` when missing). A new session starts on the same model as a new draft session — the last used model (`meow.json` `lastUsedModel`), falling back to the default provider when that provider is no longer connected — unless `model` names one. A reused session keeps its own model unless `model` names a different one. Returns `{ task: TaskDto }`. |
| `GET /v1/tasks/:id` | `{ task: TaskDto }` |
| `GET /v1/tasks/:id/wait?timeout=<s>` | Long-polls until the task is terminal, or `timeout` elapses (default 60s, max 120s): `{ done, task }` |
| `POST /v1/tasks/:id/cancel` | `{ task }` after the cancel is applied; a running task is stopped and the call waits up to 5 s for it to settle, so `task.status` is normally `cancelled` |

`TaskDto`: `{ id, status, sessionId, projectPath, planKey, createdAt, startedAt?, finishedAt?, result?,
resultTruncated?, error?, touchedFiles }`. `sessionId` is the Meow agent id (the UI's "session"); there
is no separate `agentId` field.

### Choosing the model

`POST /v1/tasks` `model` is a free-form request resolved against the user's configured models exactly
like `delegate_session`'s `model` argument (`src/main/model-select.ts`): an exact `provider/model`
wins, then an exact model id, then a fuzzy match — `"opus"` works when one model matches. A name that
is ambiguous or unknown is a 400 whose message lists the candidates (up to 8), so the external model can
retry with a precise id. With no `model`, the behavior above applies (new session → last used model,
reused session → its own model). A requested model is applied through the same path as the UI's model
picker (`setAgentModel`), so the session shows it in Meow and the queued task runs on it.

### CLI (`meow-delegate.mjs`)

Plain Node ≥ 18 (global `fetch`, no dependencies), packaged from `resources/external-api/` and copied
to `userData/bin/meow-delegate.mjs` on every app start; reads `../external-api.json` relative to its
own location, so it follows the real `userData` directory.

```
node meow-delegate.mjs start  --cwd <dir> --plan <plan.md> [--title <t>] --task-file <f> [--model <m>] [--no-wait]
node meow-delegate.mjs send   --session <id> --message-file <f> [--model <m>] [--no-wait]
node meow-delegate.mjs models
node meow-delegate.mjs status <taskId>
node meow-delegate.mjs wait   <taskId>
node meow-delegate.mjs cancel <taskId>
```

`models` prints one `provider/model` id per line with `*` on the default (`models: none configured` when
no provider is set up); `--model` on `start` and `send` forwards a model request, so a fuzzy or unknown
name fails with exit `4` and the candidates in the error message.

Task text always comes from a file (avoids Windows shell-quoting problems). `start` and `send` wait
by default, long-polling `/wait`; transient connection failures are retried for 30s, re-reading the
config file on each retry (and once on a 401) to follow a restarted Meow or a regenerated token. Right after submitting (without
`--no-wait`) they print `task: <id>   session: <id>   status: <status>`, so a CLI killed mid-wait (e.g. a
foreground Bash timeout) still leaves the id; `wait <taskId>` resumes waiting on it without queueing
the work again. When the task is terminal:

```
=== MEOW TASK RESULT ===
task: <id>   session: <id>   status: <status>
touched_files:
- <path>
--- final answer ---
<result or error>
```

Exit codes: `0` completed · `1` failed/interrupted · `2` cancelled · `3` Meow unreachable, feature
disabled, 401 or 403 · `4` invalid arguments or 400/404/413 · `5` completed but the turn stopped at a
configured per-turn step cap (`endReason: 'max-steps'`, status `completed (max steps reached)`; the default
budget is unlimited, so this only happens with an opt-in `maxSteps`) · `6` completed but unfinished —
`endReason` `stuck` (loop detector), `length` (answer cut off) or `refusal`, shown as `completed (stuck)` etc.
A cut turn with no assistant text still completes (result `(no output)`); only an abort is `cancelled`.
`TaskDto.endReason` carries the reason; the delegation record stores it as `endReason`.

Queued external tasks survive a restart: after the API starts, `ExternalDelegationFacade.resumeQueued()`
registers each queued task's target session and wakes its pump.

### Security

- Loopback only (`127.0.0.1`), preferred port `3929`, fallback port `0` (OS-assigned) when the preferred
  port is taken (`EADDRINUSE`) or excluded on Windows (`EACCES`).
- Bearer token required on every route, compared with `crypto.timingSafeEqual`.
- Any request carrying an `Origin` header is rejected with 403 — blocks browser pages; no CORS headers
  are ever sent.
- Request body capped at 64 KiB (413 when exceeded).
- Feature is off until the user enables it in Settings → External delegation.

### Claude skill install

Settings → External delegation → **Install Claude skill** renders
`resources/external-api/claude-skill.md` (substituting the CLI's absolute path) to
`~/.claude/skills/meow-delegate/SKILL.md`. The skill instructs Claude to delegate one plan task at a
time, wait in the background, verify Meow's work itself (diff + the plan's verification commands), and
send corrective feedback into the same session (at most 3 rounds before asking the user). It also tells
Claude to run `models` and pass `--model` when the user asked for a specific model.

## 8.7 Remote control (meow-chatui)

Lets the user work with single sessions from the meow-chatui web app. Built on `src/main/remote/` (see its `AGENTS.md`).
**Nothing is shared until the user links the computer and switches a session on.**

```
browser ─WSS─▶ meow-chatui (relay, stores nothing) ◀─WSS /ws/desktop─ RemoteConnection ─▶ RemoteGate ─▶ MeowAgentManager
                                                   ◀─ EventTap ◀─ wire.ts ◀─ chat events
```

| Topic | Behavior |
|---|---|
| Linking | Settings → Remote control. The browser approves a code, then the desktop shows which account approved and asks. The token is stored encrypted; without OS encryption linking fails |
| Switch | `AgentConfig.remote`, per session, survives a restart, not inherited by sub-sessions. Unlinking turns all off |
| Remote actions | Read, send, stop, answer a prompt once, edit/remove/send a queued message |
| Not possible | Listing other sessions, creating sessions, "Always allow", computer-use approval, files, settings, terminals |
| Sent | Messages, reasoning, tool input and output (each string cut at 32 KB), images the page shows, one by one on request (`session.image`: PNG, JPEG, GIF, WebP, BMP; shrunk to 400 KB). Only while a page shows the session; the list of shared sessions is always sent |
| Never sent | `ChatMessage.context`, `<system-reminder>` blocks, tool metadata, files that no reply shows as an image, the project's full path as a field |
| Offline | The web shows the computer as offline. Turns continue; the page reloads after the reconnect |

Close codes: 4401 unlinked, 4406 protocol too old, 4409 replaced by another copy (no retry). Others are retried with a
backoff of 1 to 60 s.
