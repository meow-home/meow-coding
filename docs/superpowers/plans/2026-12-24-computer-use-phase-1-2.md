# Computer Use, Phases 1 and 2 — Implementation Plan

Status: not started

**Goal:** (1) Tools can return images to the model on every provider. (2) On Windows, a Meow session can see and operate
approved apps in the background. Spec: [Computer Use — Design](../specs/2026-12-24-computer-use-design.md), sections 8 and
12. Full control (phase 3) and macOS (phase 4) get their own plans.

**Architecture:**

- `src/main/tool-images.ts` — image files on disk, small read cache, retention.
- `src/main/agent/image-pruning.ts` — which old images leave the request. Pure.
- `src/main/computer/` — service, driver, grants, tiers, captures, coordinates. Only `icons.ts` imports Electron.
- `sidecars/meow-desktop/windows/` — C# helper, JSON lines over stdio, compiled by the `csc.exe` that ships in Windows.
- `src/main/agent/tools/computer.ts` — six tools in this phase.
- Renderer — approval card, screenshots in tool cards, control bar, settings tab.

## Global constraints

- Code, tests, logs and docs are in **English**; UI text goes through `t()` with a Vietnamese entry.
- Work on branch `feat/computer-use`. One commit per task. **No `Co-Authored-By` trailer** (`AGENTS.md`).
- Stage files by name. `docs/reference/{chat-collapse,icon-weight,settings}-mockup.html` are the user's untracked files and
  must not be committed.
- IPC strings only through `Channels`; `src/shared` imports no Node or Electron; menus use `BaseDropdown`/`BaseSelect`.
- Each task updates the matching `AGENTS.md` entries and `docs/reference` page in the same commit, changing only the
  affected entries.
- Write the listed failing test first, then the code.
- After each task run these three at the same time: `npm run typecheck`, `npm test`, `npm run check:i18n`. A single file runs with
  `npx vitest run <path>`. After tasks that touch the UI, also `npm run build && npm run e2e`.
- Tests never touch the user's apps. Native tests use only the small test app from Task 9.

## Scope of phase 2

Registered tools: `computer_request_access`, `computer_status`, `computer_open_app`, `computer_app_view`,
`computer_app_act`, `computer_release`. No UI, setting or parameter is added for features that arrive in phase 3
(clipboard, system shortcuts, mode, hiding other apps). An action that needs full control returns
`unsupported: this step cannot be done in the background; ask the user to do it`.

## Shared contracts

```ts
// src/shared/types.ts
export interface ToolImage { path: string; mimeType: string; width: number; height: number; dropped?: boolean }
// ToolCallData gains: images?: ToolImage[]
export type ComputerTier = 'view' | 'click' | 'full'
export interface ComputerAccessApp { id: string; name: string; tier: ComputerTier; warning?: string; icon?: string }
export interface ComputerAccessRequest { reason: string; apps: ComputerAccessApp[] }
// PendingPromptInfo.kind and the prompt-request event gain 'computer-access' with computerAccess?: ComputerAccessRequest
// MeowSettings gains: computer?: { enabled: boolean; deniedApps: Array<{ id: string; name: string }> }

// src/main/agent/tools/types.ts
// ToolRunResult gains: images?: ToolImage[]
// ToolContext gains:
saveImage?(bytes: Uint8Array, mimeType: string): Promise<ToolImage | null>   // null = not a usable image
askComputerAccess?(req: ComputerAccessRequest): Promise<boolean>             // false when nobody can answer
```

| Constant | Value | File |
|---|---|---|
| `MAX_LIVE_IMAGES` / `KEEP_IMAGES` | 20 / 5 | `image-pruning.ts` |
| `IMAGE_RETENTION_MS` | 30 days | `tool-images.ts` |
| `MAX_LONG_EDGE` / `MAX_PIXELS` / JPEG quality | 1568 / 1_150_000 / 80 | `image-fit.ts`, `normalize-image.ts` |
| `GRANT_IDLE_MS` / `GRANT_MAX_MS` | 2 h / 24 h | `computer/grants.ts` |
| `USER_ACTIVE_MS` | 2_000 | `computer/service.ts` |
| `MAX_ACTIONS` / `MAX_ELEMENTS` | 20 / 60 | `tools/computer.ts` |
| `DRIVER_TIMEOUT_MS` / `DRIVER_IDLE_MS` | 10_000 / 300_000 | `computer/driver.ts` |

---

# Phase 1 — Images in tool results

## Task 1: Image store

Files: new `src/main/tool-images.ts`, `tests/unit/tool-images.test.ts`; `src/main/index.ts`, `src/main/meow-agent-manager.ts`.

- [x] Tests (temp directory): save returns a path under `<root>/<sessionId>/`; a session id with `..` or a slash cannot
      escape the root; `load` returns base64 and serves a second read from cache; `load` of a missing file returns `null`;
      `removeSession` deletes only that folder; `purgeOlderThan` keeps newer files.
- [x] `ToolImageStore(root, normalize)` with `save(sessionId, bytes, mimeType)`, `load(path)`, `removeSession`, `purgeOlderThan`.
      The cache holds 24 entries; files are never rewritten, so entries never go stale.
- [x] `normalize(bytes, mimeType)` is injected. In `index.ts` it uses Electron `nativeImage`: shrink to the
      `MAX_LONG_EDGE`/`MAX_PIXELS` limits, encode PNG or JPEG, return `null` when `isEmpty()`.
- [x] Root is `userData/tool-images`. Purge at startup. In `removeAgent` of the manager, collect the session ids before
      `store.deleteForAgent` and remove their folders.
- [x] Docs: `06-data-and-storage.md`, `src/main/AGENTS.md`.

Done when: the new tests pass and deleting a session leaves no folder.

## Task 2: Send images to the model

Files: `src/shared/types.ts`, `src/main/agent/{message,token,llm,loop}.ts`, `src/main/agent/tools/types.ts`; tests
`agent-message.test.ts`, `agent-token.test.ts`, `agent-loop.test.ts`.

- [x] Tests for `toLlmMessages`:
  - `tool-result` form: output is `content` with the text first, then `image-data` parts.
  - `user-message` form: two parallel calls with images give assistant, result, result, **then one** user message with a
    label and an image per call. No user message appears between the results.
  - `none`, a missing file, and `dropped` each give a text note and no image.
  - A call with an error keeps its `error-text` result; its images are not sent.
  - Without images, the output equals today's output exactly.
- [x] Test for `estimateUsage`: a 1 MB `image-data` part costs under 5,000 tokens. It fails today, because only `data:` URLs are
      recognized.
- [x] `ToLlmOptions.images?: { form: 'tool-result' | 'user-message' | 'none'; load(path): string | null }`.
      `flush()` collects images while results are pending and appends the user message after them:

```ts
result.push(...pendingResults)
if (pendingImages.length > 0) result.push({ role: 'user', content: pendingImages })
pendingResults = []
pendingImages = []
```

- [x] `token.ts`: the JSON replacer also swaps `data` for the placeholder in an object with `type: 'image-data'`.
- [x] `LlmClient.toolImageForm`: `tool-result` for `anthropic` and `google`, otherwise `user-message`. The SDK's OpenAI-compatible
      converter runs `JSON.stringify` on `content` results, so `tool-result` there would send base64 as text.
- [x] `LoopDeps.acceptsImages?: () => boolean` and `loadImage?`. `toLlmOpts()` builds `images` from them, so the size estimate
      and the request use the same options. `runCall` copies `r.images` to `call.images`.

Done when: new tests pass and `prompt-cache-prefix.test.ts` and `anthropic-cache-wire.test.ts` pass unchanged.

## Task 3: Prune old images

Files: new `src/main/agent/image-pruning.ts` and test; `loop.ts`, `session.ts`, `tools/task.ts`, `prompt-cache-prefix.test.ts`.

- [x] Tests for the pure `imagesToDrop(items): string[]` (tool call ids): 19 live images → none; 20 → all but the newest
      calls that together hold at least 5; dropped images are not counted; images attached by the user are neither counted
      nor dropped.
- [x] Prefix test: over 40 steps with one image each, each request extends the previous one except where a prune happened,
      and prunes happen at most once per 15 steps.
- [x] `LoopDeps.dropImages?(toolIds)` runs before `buildMessages` at each step. `SessionStore.markImagesDropped(id, toolIds)`
      replaces those items with copies in one update, as `setMessageContext` does. Sub-agents update their in-memory items.
- [x] Files stay on disk, so the chat still shows dropped images.

## Task 4: Know which models accept images

Files: `src/main/models-catalog.ts`, `scripts/regen-models-snapshot.mjs`, `src/main/models-snapshot.json`,
`src/main/agent/config.ts`, `src/shared/types.ts`, `ProvidersTab.tsx`, `meow-agent-manager.ts`; tests `models-catalog.test.ts`,
`agent-config.test.ts`.

- [x] Tests: `modalities.input` containing `image` → `true`; present without it → `false`; absent → `undefined`. The provider
      setting wins over the catalog, and unknown without a setting is `false`.
- [x] The script writes `image: true | false` per model. `mapProviders` reads both the snapshot's `image` and the live
      `modalities.input` into `CatalogProvider.images`; the manager keeps them in memory next to the variants.
- [x] `ProviderSettings.imageModels?: Record<string, boolean>`, kept by `normalizeProvider`, `configToSettings` and
      `settingsToConfig` (a save drops keys that are not listed there). In `ProvidersTab`, an **Accepts images** switch per model
      shows the effective value.
- [x] The manager passes `acceptsImages` to the runner. A sub-agent on another model uses that model's value.
- [x] Run `npm run regen:models` and check that the diff contains only added flags and normal upstream changes.
- [x] Attaching an image to a message behaves as today, whatever the flag says.

## Task 5: MCP images and chat display

Files: `src/main/agent/mcp/manager.ts`, `loop.ts`, `ToolCallCard.tsx`, `styles.css`, i18n; tests `agent-mcp-manager.test.ts`, new
`tool-call-images.test.tsx`.

- [x] Tests: an MCP result with text and an image returns the text and one `ToolImage`; image only returns
      `(1 image)`, not base64 JSON; an unusable image adds a note; the token limit applies to text only.
- [x] The loop supplies `ToolContext.saveImage`, using the running session's id, or the parent's for a sub-agent.
- [x] `ToolCallCard` shows thumbnails through the existing `meow-media:` helper in `src/shared/media.ts` and opens
      `ImageLightbox` on click. No new IPC channel is needed. A deleted file shows a short text.
- [x] Docs: `03-agent-runtime.md`, `04-tool-catalog.md`, `09-ui-guide.md`.

**Phase 1 check:** with one Anthropic and one OpenAI-compatible model, ask about an image returned by an MCP server and confirm
that the answer describes it. This uses the user's API keys, so ask before running it. Phase 1 can be released here.

---

# Phase 2 — Windows background mode

## Task 6: Grants, tiers, coordinates

Files: new `src/main/computer/{grants,tiers,coords,types}.ts`, `src/main/computer/AGENTS.md` and `CLAUDE.md` (`@AGENTS.md`), tests in
`tests/unit/computer/`.

- [x] `grants.ts` tests with a fake clock: expires 2 h after last use; expires at 24 h despite use; owners are separate;
      `clearOwner`.
- [x] `tiers.ts` tests: Chrome, Edge, Firefox → `view`; Windows Terminal, VS Code, JetBrains → `click`; Notepad, Excel → `full`;
      Meow, KeePass, Windows Security, `consent.exe`, `CredentialUIBroker.exe` → blocked; `chrome.exe` renamed to
      `notes.exe` stays `view` through its original file name; a denied app is blocked. Explorer, Settings, Registry Editor, terminals
      and editors carry the warnings from spec 7.2.

```ts
export interface AppFacts { id: string; name: string; exe: string; originalName?: string; publisher?: string }
export type AppPolicy = { blocked: true; reason: string } | { blocked: false; tier: ComputerTier; warning?: string }
export function policyFor(app: AppFacts, denied: ReadonlySet<string>): AppPolicy
```

      When the file name and the original name disagree, the stricter result wins.
- [x] Meow is recognized by executable path and process tree, so dev builds running as `electron.exe` are blocked too.
- [x] `coords.ts` tests: 1920×1080 → 1429×804; a point maps back within 1 px at the four corners; negative window origin;
      a changed window size gives `stale`; a point outside the image is refused.

## Task 7: Driver

Files: new `src/main/computer/{driver-protocol,driver}.ts`, `tests/helpers/fake-desktop-driver.ts`, tests with a scripted Node child
process.

- [x] Tests: responses are matched by id when out of order; a partial line is buffered; a non-JSON line is logged and
      skipped; a timeout kills the process, rejects with `app not responding` and the next call starts a new one; exit rejects
      all pending calls; an aborted signal rejects; `dispose` ends the process; the process stops after the idle time.
- [x] One request runs at a time, because UI Automation calls share one worker thread in the helper.
- [x] `hello` returns a protocol version. A mismatch fails with a message that names both versions.
- [x] Path: `resources/desktop-helper/meow-desktop.exe` when packaged, else `out/desktop-helper/win32-x64/`. A missing file
      returns `computer use helper is not installed`.

## Task 8: Windows helper — discovery and capture

Files: new `sidecars/meow-desktop/windows/{Program,Protocol,Native,Apps,Windows,Capture}.cs`, `scripts/build-desktop-helper.mjs`,
`package.json`, `electron-builder.ts`.

- [x] Language level is **C# 5**: no `$""`, `?.`, `nameof` or expression-bodied members. JSON through
      `System.Web.Script.Serialization` with a raised length limit; stdin and stdout as UTF-8 without BOM.
- [x] Set per-monitor DPI awareness v2 before any window call.
- [x] A reader thread takes lines and a worker thread runs them. The process exits when stdin closes.
- [x] `apps.installed`: the `shell:AppsFolder` items with name, app id, and target from `System.Link.TargetParsingPath`.
- [x] `windows.list` (also covers `apps.running`; the service derives running apps from it): visible, non-cloaked windows with id, title, bounds, minimized state, owner and
      modal dialog, executable, original file name, publisher, elevation. Store apps are identified through the app id of the
      window behind `ApplicationFrameHost.exe`.
- [x] `window.capture`: `PrintWindow` with `PW_RENDERFULLCONTENT`, optional region, scaled by the parameters main sends, JPEG
      written to the given path. Returns size, scale, window size, and `blank: true` for a single-color image. A minimized window
      returns `minimized`.
- [x] `app.launch` through the app id. The result states whether the foreground window changed, since an app may bring itself
      forward.
- [x] The build script compiles with `%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe` into `out/desktop-helper/win32-x64/`, and
      exits 0 without output on other systems. Add it to `predev`, `prebuild`, `predist` and `predist:dir`.
- [x] `electron-builder.ts`: `extraResources` for Windows only. Confirm that the packaged helper is signed when signing
      is configured, and extend the workflow's signature check to it.

## Task 9: Windows helper — elements and actions

Files: new `sidecars/meow-desktop/windows/{Elements,Actions}.cs`, `sidecars/meow-desktop/windows/test/SmokeTarget.cs`,
`scripts/smoke-desktop-helper.mjs`, `package.json`, `.github/workflows/build.yml`.

- [x] `window.elements`: use a `CacheRequest`; uncached reads took 830 ms for 13 elements against 20–31 ms. Repeat until two
      passes agree or 1.5 s have passed, because a Chromium window's first pass is incomplete. Return role, name, rectangle,
      and enabled, checked, password flags. Never return field values.
- [x] Element numbers stay valid until the next `window.elements` for that window. Before acting, check that the element
      still exists and its rectangle has not moved, else `stale`.
- [x] A point is resolved to the smallest element rectangle containing it. Do not use `ElementFromPoint`, which returns the
      covering window.
- [x] `window.invoke`, `window.setText`, `window.key`, `window.scroll`, `window.menu` as in spec 6.1. Each returns `done`,
      `ineffective` or `unsupported`, plus `foregroundChanged`.
- [x] `window.setText`: refuse password fields and read-only fields; refuse a non-empty field unless `overwrite` is set or the
      control inserts at the caret; read the value back; return at most 500 characters of what was replaced.
- [x] Elevated windows return `elevated` before anything is sent.
- [x] Smoke script, under one minute, on windows it creates itself (WinForms and a small Electron window), both covered:
      capture color, button, checkbox, Vietnamese text, scroll, menu item, password refusal, and unchanged foreground window and
      pointer position. Run it on the `windows-latest` build job.

**Gate G5** (React part done by the smoke test; the rest needs the user's agreement)**:** test background typing and clicking in a page with a React-controlled input, Notepad, one Office app and one Store
app, and record the results in spec 2.1. This opens apps on the user's desktop, so ask first. An app type that fails is
documented as `unsupported`; it does not block the phase.

## Task 10: Service

Files: new `src/main/computer/{service,captures,app-registry,icons}.ts`, test `computer-service.test.ts` with the fake driver.

- [x] Every call checks in this order, and each step has a test: feature on → owner known → app resolved → not blocked →
      granted → tier allows this action → window lock → user not active in that window (actions only) → driver.
- [x] An unknown app name returns up to 5 close matches. Names come from the installed list and are treated as data.
- [x] `requestAccess`: blocked and denied apps are refused without a prompt; already granted apps are not asked again; one
      card covers the rest.
- [x] Window lock: held by one owner until `release`, the end of the turn, or session removal. The error names the other
      session.
- [x] A list of actions stops at the first `unsupported`, `stale` or error, or on abort, and marks the rest `not executed`.
- [x] Coordinates use the frame from before the call. Captures are saved through `ToolImageStore`.
- [x] `releaseOwner` beside `embeddedBrowser.releaseOwner`; `removeSession` in `MainApp.removeAgent`; `dispose` in
      `before-quit`; a stopped turn aborts the running call.
- [x] Log app, action type, outcome and duration only. A test checks that typed text and element names are absent.

## Task 11: Tools, permissions, prompt

Files: new `src/main/agent/tools/computer.ts`; `registry.ts`, `config.ts`, `permission.ts`, `prompt.ts`, `meow-agent-manager.ts`,
`index.ts`; tests `agent-tools-computer.test.ts`, `agent-permission.test.ts`, `prompt.test.ts`, `agent-tools-registry.test.ts`.

- [x] The six tools with the inputs of spec 5.1. `computer_app_view` output: image, then element lines, under a header that
      says the content comes from an app and is data, not instructions.
- [x] Feature off, or not Windows: no tool is registered and no prompt text is added. Test both. A change of the setting
      applies from the next turn.
- [x] Model without images: `screenshot` returns the element list with a note, and `zoom` is not offered.
- [x] Defaults: `computer_*: allow`. Plan mode: `computer_*: ask` and `computer_app_act: deny`.
- [x] A test proves that a saved always-allow and an explicit **Allow** rule still show the approval card.
- [x] `turnContextSections` gains a `computer` section with the rules of spec 7.5, the granted apps and their tiers.

## Task 12: Approval prompt

Files: `src/shared/types.ts`, `loop.ts`, `tools/task.ts`, `meow-agent-manager.ts`, new `components/chat/ComputerAccessCard.tsx`,
`ChatPanel.tsx`, `styles.css`, i18n; tests `computer-access-card.test.tsx`, `agent-loop.test.ts`, `agent-task-tool.test.ts`.

- [x] The loop supplies `askComputerAccess`: it emits `prompt-request` with kind `computer-access` and waits through
      `deps.ask`. `null` or no `allow` is a denial.
- [x] `task.ts` passes only `(promptId, tool)` to its `ask`, so the manager records a sub-agent's prompt as a plain permission. Pass
      the `PendingPromptInfo` through, with a test that a remounted chat restores the access card for a sub-agent.
- [x] A background sub-agent has no one to ask and gets a denial at once. External delegations run in a visible session and
      show the card there; the external API has no way to answer prompts.
- [x] Card as in mockup 1, without the phase 3 checkboxes: icon, name, tier, warning, and the reason marked **Meow says** and shown
      as plain text. The initial focus is on **Deny**, and the permission prompt's 1/2/3 keys do not apply here.
- [x] `ChatPanel` handles the new kind in both the live event and the `getPendingPrompt` restore path.
- [x] Tool card: `summary` as the title, one line per action, thumbnail. `toolSummary.ts` gains a `computer` category.

## Task 13: Settings and control bar

Files: `config.ts`, `ipc.ts`, `preload/index.ts`, `index.ts`, new `settings/ComputerTab.tsx`, new
`chat/ComputerControlBar.tsx`, `SettingsDialog.tsx`, `PermissionsTab.tsx`, i18n; tests `agent-config.test.ts`, `ipc-contract.test.ts`,
`computer-tab.test.tsx`, new `tests/e2e/computer-use.spec.ts`.

- [x] `normalizeComputer` and all three config paths (`loadMeowConfig`, `configToSettings`, `settingsToConfig`). Test that saving
      other settings keeps `computer`.
- [x] Channels `ComputerStatus`, `ComputerAppsList`, `ComputerStop` and event `EventComputerState`.
- [x] Settings tab, on Windows only: on/off with a `ConfirmDialog` that states the risks of spec 7.6 the first time; denied apps
      picked from the installed list; helper status.
- [x] Bar above the composer while the session holds a window: `Meow is using <app>` and **Stop**, which stops the turn.
- [x] `PermissionsTab`: add `computer_*`, described as subject to per-app approval.
- [x] E2E with a fake driver enabled by `MEOW_E2E_FAKE_DESKTOP=1`: turn on, request, deny; request, allow, act, see the card; Stop.
      The variable is ignored in packaged builds.

## Task 14: Final verification

- [x] At the same time: `npm run typecheck`, `npm test`, `npm run check:i18n`. Then `npm run build`, then at the same time
      `npm run e2e` and `npm run smoke:desktop-helper`. Compare e2e failures with `master`.
- [x] Feature off: the tool definitions and system prompt of a request are identical to `master`.
- [x] `npm run dist:dir`: the packaged app finds and starts the helper.
- [x] Quit the app during an action and confirm that no `meow-desktop.exe` remains.
- [ ] Manual (Notepad, Explorer, Excel and Calculator done; results in 2.1 of the spec), with the user's agreement: Notepad, Explorer, Excel, an Electron app, a Store app, an administrator window, two
      monitors with different scales. Keep typing in another app meanwhile and confirm that no key is lost.
- [x] Docs: reference pages 02, 04, 05, 06, 08, 09, 10; spec status and measured results.

## Order

Tasks 1 → 2 → 3 and 4 → 5 (phase 1), then 6 → 7 → 8 → 9 → 10 → 11 → 12 → 13 → 14. Tasks 3 and 4 are independent of each other,
as are 6 and 8. The rest build on the previous task.

## Review focus

1. **No path skips the approval.** Every driver call that names an app goes through the checks of Task 10.
2. **Nothing is approved by a program.** Meow is blocked as a target, and saved permissions do not answer the card.
3. **Parallel results stay together.** A user message between two tool results breaks OpenAI-compatible requests.
4. **Settings survive a save.** `computer` and `imageModels` are carried through every config conversion.
5. **No orphans.** The helper ends on quit, crash and idle; image folders end with their session.
6. **Private data stays out of logs:** typed text, element names, image contents.
