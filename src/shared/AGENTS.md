# AGENTS.md — src/shared

Shared contract between main / preload / renderer.

- `types.ts` — pure data models (Workspace, AgentConfig, AgentState, GitStatus, LogLevel, LogSource,
  BackgroundProcInfo, MonitorInfo, ChatErrorItem, CliCheckResult, CliTestResult, CliTranscriptItem, ...).
  JSON-serializable only: **no** classes, no functions, no Node/Electron imports.
- `log-helpers.ts` — pure helpers `formatLogArg`/`safeJson`/`formatConsoleArgs` dùng cho system logger (main + renderer). `formatConsoleArgs` interpolates printf-style `%s`/`%d`/`%o`/`%c` console arguments (React/devtools log `console.error('%s', message, stack)`), so renderer log lines carry the real message + stack instead of literal `%s`.
- `ipc.ts` — `Channels` (all channel strings) + `AgentApi` (API interface) + event payload types, including the built-in browser tab/panel channels and their push events
  (`AgentStateEvent`, `GitStatusEvent`).
- `image.ts` — image extension list (`IMAGE_EXTENSIONS`) and MIME mapping helper (`imageMimeType`).
- `media.ts` — chat media helpers: `mediaKind`/`mediaMimeType` (image extensions incl. svg, plus video extensions `mp4`/`m4v`/`webm`/`mov`/`ogv`), `mediaUrl`/`parseMediaUrlPath` for the `meow-media:` custom protocol, and `resolveLocalPath`/`resolveChatMediaSrc` (relative paths resolved against cwd, `file://`, remote and data URLs).
- `browser-types.ts` — types specific to the browser bridge and the built-in browser (extension approval, snapshot, `BrowserTabInfo` / `BrowserTabControl` / `BrowserLoadError`, `BrowserOverlayState`/`BrowserOverlayLabels` and the `overlay` command name, plus `CmdMessage.ownerId`/`overlayLabels`).
- `browser-ax-snapshot.ts` — pure accessibility-tree helpers shared by both browser backends: `axTreeToSnapshot`, `mergeFrameAxTrees`, and the `send`-parameterized `waitForPageSettle` / `collectFrameAx` / `readInteractiveTree` (no Chrome or Electron imports).
- `browser-evaluate.ts` — `browser_evaluate` helpers shared by both browser backends: `evaluateParams` (`Runtime.evaluate` with `awaitPromise`, `returnByValue`, `replMode`), `formatEvaluateResult` (exception → `script error: …`, values capped at `MAX_EVALUATE_RESULT_CHARS`), the per-call `evaluatePrompt` (`Run once` / `Always allow` / `Deny`) and `MAX_EVALUATE_EXPRESSION_CHARS`. Also in `tsconfig.extension.json`, so it imports nothing but `browser-types.ts`.
- `subagent.ts` — the sub-agent feed model shared by main and the renderer: `SubagentOverlayItem` / `SubagentPart` / `SubagentStep` / `SubagentMeta`, the pure `foldSubagentEvent` (start/user/delta/tool/tool-end/queue/done → one ordered transcript), `subagentParts`, `inputFromDetail` and `subagentMeta`. Main folds the same events it emits to persist the feed (`subagents` table), the renderer folds them live — one model, so the stored record and the live pane agree.
- `question.ts` — `normalizeOptions` (coerces model-authored question options) and the `question` tool's unanswered error, shared by the tool and the feed.
- `remote-types.ts` — `RemoteStatus` / `RemoteSessionInfo`, what the renderer sees of remote control (never the token).
- `text.ts` — pure text helpers (lossless incremental stream delta append, ...).
- `remote-protocol.ts` — remote control wire contract with meow-chatui (types, limits, close codes). Byte-identical in both repos, together with `tests/fixtures/remote-protocol-v1.json`; change both sides or neither.
- `usage.ts` — pure helpers for computing context/token usage.

## Conventions

- **DO NOT** hardcode channel strings elsewhere; only use `Channels`.
- Changing the contract requires updating 4 places in sync: main handler (`src/main/index.ts`), preload
  (`src/preload/index.ts`), renderer (`window.api`), and test `tests/unit/ipc-contract.test.ts`.
- Adding a new push event: add an `Event*` channel + payload interface + subscribe method in `AgentApi`,
  then implement it in preload and forward it in main.
- `Channels.WorkspaceActivate` (`workspace:activate`) is a lightweight re-activation
  for an already-loaded workspace: repoints `activeProject` + git/file pollers,
  but does NOT re-register agents or re-run workspace preparation.
- `listChatTranscript(agentId, opts?)` returns `{ items, hasMore }` (a `TranscriptWindow`
  tail of `limit`, default 50); pass `beforeId` to page older items.
- Files here are used by the main, preload, renderer builds and tests → do not pull in external dependencies.
