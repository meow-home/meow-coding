# Remote Control, Phase 1 (desktop) — Implementation Plan

Status: **implemented 2026-12-26**, not released

**Goal:** The user links this computer to a meow-chatui account, switches on single sessions, and works with them from the
web. Spec: [Remote Control — Design](../specs/2026-12-26-remote-control-design.md).

**Server plan:** `meow-chatui/docs/superpowers/plans/2026-12-26-remote-control-phase-1.md`, implemented and deployed first.
Tasks 1 to 6 here need only the contract below, so they can also be done before the server is deployed.

## Global constraints

- Branch `feat/remote-control`. One commit per task. **No `Co-Authored-By` trailer** (`AGENTS.md`).
- Code, tests, logs and docs in English; UI text goes through `t()` with a Vietnamese entry.
- IPC strings only through `Channels`; `src/shared` imports no Node or Electron; menus use `BaseDropdown`.
- The token is never sent to the renderer, logged or put in a URL. Message content is never logged.
- Each task updates the matching `AGENTS.md` entries and `docs/reference` page in the same commit.
- Write the listed failing test first, then the code. A single file runs with `npx vitest run <path>`.
- After each task: `npm run typecheck`, `npm test`, `npm run check:i18n`. After Task 7 also `npm run build && npm run e2e`.

## Shared contract

`src/shared/remote-protocol.ts`, byte-identical in both repos. It imports nothing.

```ts
export const REMOTE_PROTOCOL_VERSION = 1
export const REMOTE_WS_PATH = '/ws/desktop'
export const DESKTOP_TOKEN_PREFIX = 'meow_desk_'
export const MAX_FRAME_BYTES = 1024 * 1024
export const MAX_TEXT = 100_000
export const MAX_TOOL_CHARS = 32 * 1024
export const MAX_SESSIONS = 100
export const MAX_PAGE = 200
export const CLOSE = { unauthorized: 4401, protocol: 4406, replaced: 4409 } as const

export interface RemoteSession {
  id: string; name: string; project: string; model: string | null
  mode: 'build' | 'plan'; status: 'idle' | 'running' | 'waiting'; updatedAt: number
}
export interface RemoteImage { name: string; mimeType: string; size?: number }
export interface RemoteMessage {
  id: string; role: 'user' | 'assistant'; text: string; reasoning?: string
  images?: RemoteImage[]; via?: 'remote'; createdAt: number
}
export interface RemoteToolCall {
  id: string; tool: string; input: Record<string, unknown>; output?: string; error?: string
  permission: 'pending' | 'allowed' | 'denied'; images?: RemoteImage[]; diff?: string
}
export type RemoteItem =
  | { kind: 'message'; message: RemoteMessage }
  | { kind: 'tool'; tool: RemoteToolCall }
  | { kind: 'error'; id: string; message: string }
export interface RemotePrompt {
  promptId: string; kind: 'permission' | 'question' | 'computer-access'; call?: RemoteToolCall
  question?: string; options?: { label: string; description?: string }[]; multiple?: boolean; custom?: boolean
  submitLabel?: string; skipLabel?: string; customLabel?: string
}
export interface RemoteQueued { id: string; text: string }
export interface RemoteTodo { content: string; status: 'pending' | 'in_progress' | 'completed' | 'cancelled' }
export interface RemoteTranscript { items: RemoteItem[]; hasMore: boolean }
export interface RemoteSessionState {
  session: RemoteSession; seq: number; transcript: RemoteTranscript
  pendingPrompt: RemotePrompt | null; queue: RemoteQueued[]; todos: RemoteTodo[]
}
export type RemoteEvent =
  | { type: 'text-delta' | 'reasoning-delta'; delta: string }
  | { type: 'turn-started' | 'step-start' | 'compacted' }
  | { type: 'tool-start' | 'tool-result'; call: RemoteToolCall }
  | ({ type: 'prompt-request' } & RemotePrompt)
  | { type: 'prompt-resolved'; promptId: string }
  | { type: 'user-message' | 'message-appended'; message: RemoteMessage }
  | { type: 'message-removed'; messageId: string }
  | { type: 'queue-updated'; queue: RemoteQueued[] }
  | { type: 'todo-updated'; todos: RemoteTodo[] }
  | { type: 'notice'; text: string }
  | { type: 'error'; message: string; errorId?: string }
  | { type: 'error-removed'; errorId: string }
  | { type: 'done'; reason: string }
export type RemoteMethod =
  | 'session.open' | 'session.transcript' | 'session.send' | 'session.stop' | 'session.respond'
  | 'session.queue.remove' | 'session.queue.edit' | 'session.queue.sendNow'
export type RemoteErrorCode = 'NOT_SHARED' | 'BAD_REQUEST' | 'PROMPT_GONE' | 'LOCAL_ONLY' | 'BUSY' | 'INTERNAL'
export type DesktopFrame =
  | { t: 'hello'; protocol: number; appVersion: string; deviceName: string; platform: string }
  | { t: 'sessions'; items: RemoteSession[] }
  | { t: 'res'; id: string; result: unknown }
  | { t: 'res'; id: string; error: { code: RemoteErrorCode; message: string } }
  | { t: 'event'; sessionId: string; seq: number; event: RemoteEvent }
  | { t: 'resync'; sessionId: string }
export type ServerFrame =
  | { t: 'welcome'; deviceId: string; account: { name: string; email: string } }
  | { t: 'watch'; sessions: { id: string; screens: number }[] }
  | { t: 'req'; id: string; method: RemoteMethod; sessionId: string; params: unknown }
```

Sub-agent events are not in v1. The parent's tool card still shows that a sub-agent works, and the parent's prompts,
including those of its sub-agents, arrive as normal prompts.

`tests/fixtures/remote-protocol-v1.json` has `valid.desktop`, `valid.server`, `invalid.desktop` and `invalid.server`: at least one
frame per variant above, and as invalid ones a missing `sessionId`, a negative `seq`, an unknown `t`, an unknown method
and `respond` with `always`.

| Constant | Value | File |
|---|---|---|
| `DELTA_MERGE_MS` | 50 | `event-tap.ts` |
| `SESSIONS_DEBOUNCE_MS` | 250 | `manager.ts` |
| `MAX_BUFFERED` | 4 MB | `connection.ts` |
| `DEAD_AFTER_MS` | 60_000 | `connection.ts` |
| Backoff | 1 s to 60 s, ±20% | `connection.ts` |
| `CLIENT_ID_MEMORY` | 200 | `gate.ts` |

---

## Task 1: Prompts close everywhere

Useful by itself, and ships without the rest.

Files: `src/shared/types.ts`, `src/main/meow-agent-manager.ts`, `src/renderer/src/components/chat/ChatPanel.tsx`; tests
`meow-agent-manager.test.ts`, `chat-panel-events.test.ts`.

- [x] Tests: `prompt-resolved` is emitted once on an answer, on Stop, and when the turn was already aborted while asking.
      `respondPrompt` returns `false` for an unknown id, another agent's id, and a second answer.
- [x] `ChatEvent` gains `{ type: 'prompt-resolved'; agentId: string; promptId: string }`.
- [x] One private `settlePrompt(promptId, resp)` deletes the entry, reports the state change, emits the event and resolves.
      `respondPrompt`, `resolvePendingFor` and the abort path of `awaitPrompt` all use it.
- [x] `ChatPanel` clears the card only when the id matches, with the same resets as `respond`.
- [x] Docs: `05-ipc-contract.md`.

## Task 2: Contract, session flag, remote mark

Files: new `src/shared/remote-protocol.ts`, fixture, `tests/unit/remote-protocol.test.ts`; `src/shared/types.ts`,
`src/main/meow-agent-manager.ts`, `src/main/agent/loop.ts`, `src/main/workspace-store.ts`; tests for all three.

- [x] Add the contract and fixture above.
- [x] `AgentConfig.remote?: boolean`, `SessionMeta.remote?: boolean`, `ChatMessage.via?: 'remote'`, `QueuedMessage.via?: 'remote'`.
- [x] `send(agentId, text, images?, displayText?, via?)` passes `via` through both paths: direct, and queued then drained.
      Test both, and a queued message that is steered into the running turn (`takeSteers` in `loop.ts`).
- [x] Test: a delegated sub-session does not copy `remote` from its parent.

## Task 3: Wire conversion

Files: new `src/main/remote/wire.ts`, `tests/unit/remote-wire.test.ts`.

- [x] Tests:
  - A message with `context`, a `<system-reminder>` block, `delegation` and image data gives only the listed fields. The user
    sees `displayText` when it exists.
  - A field added to the input that the contract does not know is absent from the output.
  - A tool string over the limit is cut and ends with `… [cut, N more characters]`, never inside a surrogate pair.
  - `write` and `edit` inputs, whose strings are large and nested, are cut too.
  - `project` is the folder name for `C:\a\web-shop`, `C:\a\web-shop\` and `/a/web-shop`.
  - A `computer-access` prompt has no app list and no reason.
  - Every `ChatEvent` type is either mapped or in an explicit ignore list. A `never` check makes a new type fail to compile.
- [x] `toRemoteSession`, `toRemoteItem`, `toRemoteEvent` (`null` = do not send), `toRemotePrompt`, `fitTranscript`.
- [x] `fitTranscript` drops the **oldest** items until the page fits in 900 KB, and sets `hasMore: true`. One item that is too
      large alone is cut harder, so a page is never empty while there are items.

## Task 4: Gate

Files: new `src/main/remote/gate.ts`, `tests/unit/remote-gate.test.ts`.

- [x] `RemoteGate(port).handle({ method, sessionId, params }): Promise<{ result } | { error }>`. It never throws.
- [x] Tests, for **every** method from a list that must equal `RemoteMethod`: not shared, unknown id and deleted session give
      the same `NOT_SHARED`, and no port method except `isShared` was called.
- [x] Tests per method:
  - `send`: the same `clientId` twice runs once and both get `accepted`. A full queue (5) gives `BUSY` and the `clientId` is not
    remembered, since `enqueueMessage` would otherwise drop the text with only a local error.
  - `send` replies while the turn is still running; a later rejection of the turn is caught and logged without content.
  - `respond`: extra keys give `BAD_REQUEST`; the port receives no `always`; a computer-access prompt gives `LOCAL_ONLY`.
  - `queue.*`: an id that is not in the queue gives `BAD_REQUEST`. This matters: `removeQueued` also deletes the message
    with that id **from the transcript**, so an unchecked id could erase history.
- [x] The switch is checked again after `ensureReady`, which is asynchronous.
- [x] Params are checked with `zod` strict objects, one schema per method.

## Task 5: Connection and events

Files: new `src/main/remote/{connection,event-tap}.ts`, `tests/unit/{remote-connection,remote-event-tap}.test.ts`.

- [x] Connection tests, against a local `ws` server and fake timers: token only in the `Authorization` header; `http:` refused
      except on loopback; redirects not followed; each close code of spec 5.1; backoff resets after `welcome`, not after `open`;
      `reconnectNow()` skips the wait; `close()` leaves no timer; HTTP 401 on the upgrade acts like 4401.
- [x] Event tests: nothing is sent for an unwatched session; deltas merge, and any other event first flushes them, so the order
      is kept; `seq` has no gaps; overflow sends one `resync` per session after the drain.
- [x] `snapshotSeq(sessionId)` flushes merged deltas before `session.open` reads the state, so no text is counted twice.
- [x] Unsharing or unwatching clears the buffered text of that session.

## Task 6: Manager, linking, main process

Files: new `src/main/remote/{manager,pairing,config-file}.ts`, `src/main/remote/{AGENTS,CLAUDE}.md`, tests
`remote-{manager,pairing}.test.ts`, `tests/integration/remote-relay.test.ts`; `src/main/index.ts`, `src/shared/ipc.ts`,
`src/preload/index.ts`, `tests/unit/ipc-contract.test.ts`.

- [x] `remote.json` holds the server address, device id and account. The token is in the vault as `remote:device-token`.
- [x] Pairing tests: denied, expired, cancelled, network loss during polling (keeps polling until expiry), "not my account"
      calls `DELETE /api/desktop/self` and stores nothing, no vault encryption fails **before** a pairing is started.
- [x] The browser is opened with an address **built here** from the server origin and the code, never one from the response.
- [x] Status for the UI, without the token:

```ts
export interface RemoteStatus {
  state: 'unlinked' | 'connecting' | 'online' | 'offline' | 'outdated' | 'replaced'
  host?: string; account?: { name: string; email: string }; error?: string
  watching: Record<string, number>      // agentId → open screens
  pairing?: { step: 'waiting'; code: string; expiresAt: number }
          | { step: 'confirm'; account: { name: string; email: string } }
}
```

- [x] `index.ts`:
  - Pass chat events to the manager beside `EventChat`, not inside a check for `win`.
  - The port finds the `AgentConfig` in `WorkspaceStore`, calls `ensureAgent`, and checks that the agent is registered.
  - `setAgentRemote(agentId, on)` follows `setAgentMode`: update the store, then `pushAgentConfig`.
  - Send a new session list on rename, model or mode change, status change, removal of a session or project.
  - Start after the app is ready, reconnect on `powerMonitor` `resume`, close in `before-quit` before the agents stop.
- [x] The connection stays open while the computer is linked, even with no session on: the web can then show "nothing shared"
      instead of "offline", and an unlink from the web arrives at once.
- [x] `remote:session-info` returns `{ link: string | null; bashAllowed: boolean }` for one session. `bashAllowed` comes from
      `SavedPermissions.isAllowed(cwd, 'bash')`.
- [x] The three IPC lists in the contract test, preload and `ipc.ts` get the channels of spec 4.2 and `remote:session-info`.
- [x] Integration test with a fake relay: a session in a project never opened; send, prompt, answer; switch off, then a request
      gives `NOT_SHARED`; the window is `null` the whole time.
- [x] Docs: `02`, `05`, `06`, `08`, `src/main/AGENTS.md`, `src/shared/AGENTS.md`.

## Task 7: UI

Files: new `src/renderer/src/components/RemoteButton.tsx`, `settings/RemoteTab.tsx`, tests `remote-{button,tab}.test.tsx`;
`SessionTitle.tsx`, `Sidebar.tsx`, `App.tsx`, `settings/SettingsDialog.tsx`, `chat/FeedMessage.tsx`, `chat/ChatPanel.tsx`, `icons.ts`,
`styles.css`, i18n fragments.

- [x] Tests: each state of spec 3.1; a draft session disables the button; the switch calls `setRemoteSession` with the right id;
      **Link…** opens the Remote control tab; a failed call shows an error and leaves the switch where it was.
- [x] The dropdown shows the note about saved `bash` rules only when the project has one.
- [x] Sidebar icon with an accessible name; "Remote" tag for `via`. `ChatPanel` copies fields one by one from the
      message into its row, both live and on load, so `via` must be added in both places.
- [x] Settings tab: link steps, account, shared sessions of **all** projects, stop all, unlink with confirmation.
- [x] The title bar keeps its layout with a long session name and with the pane open (`session-title-layout.test.ts`).
- [x] Compare with `docs/reference/remote-control-mockup.html` in all four themes.
- [x] Docs: `09-ui-guide.md`, component `AGENTS.md` files.

## Task 8: Check with the real server

Uses a local meow-chatui with test accounts. Results are written into this plan.

- [x] The copies of `remote-protocol.ts` and the fixture are identical in both repos (`git diff --no-index`).
- [x] Link, switch on, send from a phone-sized window, answer a prompt there: the desktop card closes, and the reverse.
- [x] Window closed to the tray; server restarted during a turn.
- [ ] Computer asleep and resumed: only the reconnect call is tested, not a real sleep.
- [x] A session that was off never appears in the captured frames, including its name.
- [x] A long session opens in under 2 s locally and no frame is over 1 MB.
- [x] `npm run build && npm run e2e`.
- [ ] Release **only when the user asks**, after the server is deployed.

### Results, 2026-12-26

The built app, a local meow-chatui server with a test account and a 390 px wide page, driven together:

- Linking, switching on, sending from the page, answering a prompt on either screen and switching off all worked. The card
  closed on the other screen each time.
- The server was stopped during an answer and started again. The desktop reconnected and the page showed the whole answer once.
- Reloading the page during an answer showed the text written so far.
- With the window hidden, as closing to the tray does, the session kept working.
- The frames the page received held no name of the session that was off, no `<system-reminder>` and no full project path,
  apart from paths inside tool input. No server file held the answer text, and no file on either side held the token in
  plain text.
- A session with 24 messages of 60 KB each reopened in 344 ms. The largest frame was 246 KB. The 900 KB limit itself is
  covered by unit tests, because the app shortens old tool output before storing it.

- `npm run e2e`: 87 of 88 passed. `browser-ipc.spec.ts` "panel IPC drives bounds…" times out now and then. The base commit
  without this work has the same problem (6 of 8 runs), so it is not caused by it.

### Differences from the plan

- `RemoteToolCall.diff` is not sent; the page computes diffs from the tool input.
- `EventTap` keeps the running step. `session.open` adds it as a message `live:<time>` with the running tool calls, because
  the transcript stores text only when a step ends.
- A discarded step, a new session from a command, undo and redo ask the page to load the session again.
- The reconnect delay resets only after a connection lasted 10 s.
- One more channel, `remote:reconnect`, for the Reconnect button.
- `bashAllowed` also considers the rules in `meow.json`.
- Queued text is cut at 30,000 characters, and a longer entry cannot be edited remotely.
- Unlinking, or a token the server rejects, turns every switch off.
- After an answer, the next waiting prompt is emitted again, so it shows on both screens.
- The button and its hook are in `components/remote/`.

## Risks

| Risk | Handling |
|---|---|
| Task 1 touches the path of every permission prompt | It is a separate first commit with its own regression tests |
| Conversion slows streaming | Nothing is converted for unwatched sessions; deltas are merged |
| A new internal event leaks | The compile-time check in Task 3 forces a decision |
| The two protocol copies drift | One fixture, checked by both repos, and the diff in Task 8 |
