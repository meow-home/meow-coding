# Remote Control — Design (desktop side + shared protocol)

Date: 2026-12-26 · Status: **approved 2026-12-26**
Plan: [phase 1](../plans/2026-12-26-remote-control-phase-1.md)
Mockup: [`docs/reference/remote-control-mockup.html`](../../reference/remote-control-mockup.html) (desktop screens)
Companion spec: `meow-chatui/docs/superpowers/specs/2026-12-26-remote-control-design.md` (relay server + web UI)

This document owns the wire protocol (section 5). The companion spec refers to it and does not repeat it.

## 1. Goal

The user leaves the computer and keeps working with **one chosen session** from a phone or another browser: reads the
live transcript, sends messages, stops the turn, answers questions and permission prompts. The agent, the files and
the provider keys stay on the computer. meow-chatui is the relay and the remote screen.

```
phone / browser ──WSS──> meow-chatui (relay) <──WSS── Meow Coding (desktop)
```

Success criteria:

1. Remote control is a switch **on each session**, off by default. A session that is not switched on is invisible
   remotely: its name, project and existence never leave the computer.
2. Linking the computer to an account shares nothing by itself.
3. Switching a session off takes effect at once: the next remote request for it is refused by the desktop, even when
   the server misbehaves.
4. A prompt answered on one screen disappears from the other within a second on a normal connection.
5. The desktop opens no listening port. With no linked account, the feature opens no connection and starts no timer.

### Non-goals

| Not included | Reason |
|---|---|
| Sharing a whole project, or all sessions | The unit is the session, by decision of the owner |
| Creating sessions remotely | A new session would need a project list, which criterion 1 forbids |
| Remote terminal, file browser, settings, provider keys, computer use | Each is a larger grant than "talk to this session" |
| Waking a sleeping computer | Needs hardware support outside the app |
| Sharing one session with another person | One account, one person. Team sharing is a different trust model |

## 2. Decisions

| # | Decision | Alternative rejected |
|---|---|---|
| D1 | The switch is stored on the session (`AgentConfig.remote`) and survives a restart | Turning off at every quit: a restart for an update would silently cut off a user who is away |
| D2 | Delegated sub-sessions do not inherit the switch | They are created by the agent, so the user never chose to share them |
| D3 | Remote answers can only **allow once** or **deny** | "Always" writes a saved permission rule for the project; one tap on a stolen login would outlive the switch |
| D4 | The desktop connects out to a dedicated endpoint, `/ws/desktop` | Reusing chatui's `/ws`: a desktop token would then reach every chat and account method |
| D5 | The desktop enforces the switch and the method list itself | Trusting the relay to filter |
| D6 | Linking uses a browser approval, and the desktop then confirms the account name | Typing the chatui password into the desktop app; it also would not work with SSO |
| D7 | The relay stores no transcript | Offline history would put source code on the VPS |

## 3. What the user sees

Labels are English in the source and go through `t()`.

### 3.1 The switch, in the title bar

A button sits next to the session's `⋮` menu (`SessionTitle.tsx`). It opens a `BaseDropdown`:

| State | Button | Dropdown |
|---|---|---|
| Computer not linked | Muted phone icon | "Link this computer first" and **Link…** (opens Settings → Remote control) |
| Linked, session off | Muted phone icon | Switch off · "Only this session will be visible on {host}." |
| On, connected | Accent pill **Remote** | Switch on · "Connected to {host}" · number of screens watching · **Copy link** |
| On, connecting or offline | Yellow pill **Remote** | "Reconnecting…" or the last error |

- Turning on needs no second confirmation; the text in the dropdown states the effect.
- A draft session has no id yet, so the button is disabled with the title "Send a message first".
- The same switch is **not** duplicated in the `⋮` menus.

### 3.2 Other places

- **Sidebar row:** a small phone icon on each session that is switched on, so shared sessions are visible at a glance.
- **User messages sent remotely** carry a small "Remote" tag in the feed.
- **Settings → Remote control** (new tab, group with External delegation): linked account and server, connection
  state, the list of shared sessions each with its switch, **Stop sharing all**, **Unlink this computer**.

### 3.3 Linking

1. Settings → Remote control → server address → **Link**.
2. The browser opens `https://<server>/pair?code=ABCD-EFGH`. The desktop shows the same code.
3. The user, signed in to chatui, compares the code and approves the computer by name.
4. The desktop asks: "Link to **{name}** ({email}) on {host}?" Only after **Link** is the token saved.

Step 4 prevents the opposite trick, where someone else approves the code and receives this computer.

## 4. Architecture

New module `src/main/remote/`:

| File | Responsibility |
|---|---|
| `manager.ts` | `RemoteManager`: lifecycle, linked account, composes the parts below, status for the UI |
| `connection.ts` | WebSocket client: handshake, heartbeat, reconnect with backoff, bounded send queue |
| `pairing.ts` | Start, poll and cancel pairing over HTTPS |
| `gate.ts` | The only path from a remote request to the agent: checks the switch, the method and the parameters |
| `event-tap.ts` | Watched sessions only: strips, truncates, coalesces, numbers and sends chat events |
| `wire.ts` | Converts internal transcript items and events to wire shapes |

`src/shared/remote-protocol.ts` holds the wire types and limits. The identical file exists in meow-chatui.

`gate.ts` receives a narrow adapter, not `MeowAgentManager`, so an unlisted operation cannot be reached by mistake:

```ts
interface RemoteSessionPort {
  isShared(agentId: string): boolean
  ensureReady(agentId: string): Promise<void>
  open(agentId: string): RemoteSessionState
  transcript(agentId: string, beforeId?: string, limit?: number): RemoteTranscript
  send(agentId: string, text: string): void
  stop(agentId: string): void
  respond(agentId: string, promptId: string, answer: RemoteAnswer): boolean
  queue: { remove; edit; sendNow }
}
```

### 4.1 Changes to existing code

These come from reading the current code; each one breaks the feature if missed.

| Finding | Change |
|---|---|
| Chat events are sent straight to the window at one point, `index.ts` (`win?.webContents.send(Channels.EventChat, event)`) | Also pass the event to `RemoteManager`. It must not depend on `win`: the app lives in the tray with the window closed |
| `MeowAgentManager.send` returns silently when the agent is not registered, which is the case for a project not opened since startup | The port calls `ensureAgent` with the stored `AgentConfig` first, and reports an error when that fails |
| `send` and `stopAndDrain` resolve only after the whole turn | The port starts them without waiting, catches rejections, and acknowledges acceptance |
| `ChatPanel` clears its prompt card only when **it** answers | New `ChatEvent` `{ type: 'prompt-resolved'; agentId; promptId }`, emitted by every path that removes a pending prompt (`respondPrompt`, `resolvePendingFor`, the abort path in `awaitPrompt`). `ChatPanel` and the remote both listen |
| `respondPrompt` ignores an unknown prompt id without telling the caller | Returns `boolean`, so the second of two answers gets `PROMPT_GONE` |
| Skipping a question in `ChatPanel` stops the turn instead of answering | The remote **Skip** maps to `session.stop`, the same behavior |
| Changing `AgentConfig` reaches the renderer through `agent:config-changed` | Reused for `remote`; no new event for the switch |

Session deletion, project removal and `before-quit` notify `RemoteManager` in the existing cleanup chains.

### 4.2 IPC

New channels in `src/shared/ipc.ts`: `remote:get-status`, `remote:link-start`, `remote:link-confirm`,
`remote:link-cancel`, `remote:unlink`, `remote:set-session`, `remote:stop-all`, and the event `remote:status`.
The token is never sent to the renderer.

### 4.3 Storage

| Data | Where |
|---|---|
| `AgentConfig.remote?: true` | `userData/workspaces.json` |
| Server address, device id, account name and email | `userData/remote.json` |
| Device token | `Vault` (`safeStorage`), ref `remote:device-token`. If encryption is unavailable, linking fails with a clear error; there is no plain-text fallback |
| `ChatMessage.via?: 'remote'` | The transcript, next to the message |

## 5. Protocol v1

JSON text frames over WSS. Plain `ws:`/`http:` is accepted for loopback hosts only.

### 5.1 Handshake

`GET /ws/desktop` with `Authorization: Bearer meow_desk_…`. The token is never put in a URL. The server refuses an
invalid token with HTTP 401 before accepting the socket.

```jsonc
// desktop → server, first frame
{ "t": "hello", "protocol": 1, "appVersion": "0.78.0", "deviceName": "PC-Home", "platform": "win32" }
// server → desktop
{ "t": "welcome", "deviceId": "…", "account": { "name": "…", "email": "…" } }
```

| Close code | Meaning | Desktop reaction |
|---|---|---|
| 4401 | Token revoked or expired | Delete the token, show "Unlinked", turn every session switch off |
| 4406 | Protocol version not supported | Stop retrying, say which side needs an update |
| 4409 | Replaced by a newer connection of this device | Stop retrying until the app restarts or the user reconnects |
| other | Network or server restart | Retry after 1 s, doubling to 60 s, with jitter; retry at once on system resume |

The server pings every 25 s. The desktop treats 60 s without traffic as a dead connection.

### 5.2 Desktop → server

| Frame | Content |
|---|---|
| `sessions` | The full list of shared sessions, after `welcome` and on every change (debounced 250 ms). A session missing from the list is no longer shared |
| `res` | `{ id, result }` or `{ id, error: { code, message } }` |
| `event` | `{ sessionId, seq, event }`, for watched sessions only |
| `resync` | `{ sessionId }`: events were dropped, reload the state |

```ts
interface RemoteSession {
  id: string
  name: string
  project: string            // folder name only, never the absolute path
  model: string | null
  mode: 'build' | 'plan'
  status: 'idle' | 'running' | 'waiting'
  updatedAt: number
}
```

### 5.3 Server → desktop

| Frame | Content |
|---|---|
| `watch` | `{ sessions: { id, screens }[] }`: every session with at least one open screen. Replaces the previous set |
| `req` | `{ id, method, sessionId, params }` |

| Method | Params | Result |
|---|---|---|
| `session.open` | `limit?` (max 200) | `RemoteSessionState` |
| `session.transcript` | `beforeId`, `limit?` | `{ items, hasMore }` |
| `session.send` | `clientId`, `text` (max 100 000 characters) | `{ accepted: true }` |
| `session.stop` | – | `{ accepted: true }` |
| `session.respond` | `promptId`, `allow`, `text?` | `{ ok: true }` |
| `session.queue.remove` / `.sendNow` | `itemId` | `{ ok: true }` |
| `session.queue.edit` | `itemId`, `text` | `{ ok: true }` |

`RemoteSessionState` is `{ session, seq, transcript, pendingPrompt, queue, todos }`.

Errors: `NOT_SHARED` (switched off, deleted or unknown, deliberately indistinguishable), `BAD_REQUEST`,
`PROMPT_GONE`, `LOCAL_ONLY`, `BUSY`, `INTERNAL`. `INTERNAL` carries no path or stack.

Queue methods accept only an id that is in the queue now, because `removeQueued` also deletes the transcript message with
that id. `session.send` returns `BUSY` when the queue is full.

Slash commands are sent as plain text and are **not** expanded in v1. Sub-agent progress is not sent in v1; the prompts of
sub-agents are.

### 5.4 Consistency

- `seq` counts events per session and restarts with each connection. `session.open` returns the last `seq` included
  in the state. The screen ignores events up to that number and reopens on a gap, on `resync` and after a reconnect.
- The desktop remembers the last 200 `clientId`s, so repeating a send after a lost reply does not run it twice.
  Restarting the app clears this memory; the screen therefore never repeats a send by itself.
- Text and reasoning deltas are merged for 50 ms. When more than 4 MB waits in the socket, events are dropped and one
  `resync` per affected session is sent once it drains.

### 5.5 What leaves the computer

`wire.ts` builds each object from an explicit list of fields, so a new internal field is not sent by default.

| Data | Treatment |
|---|---|
| Message text, reasoning, tool name, tool input and output | Sent. Each tool string is cut at 32 KB with a visible marker |
| `ChatMessage.context` and `<system-reminder>` blocks | Removed |
| Images | Name only. The page then asks for each image it shows with `session.image` (5.6) |
| Tool `metadata` | Removed, except diffs, which follow the 32 KB limit |
| Computer-use prompts | Sent as "needs you at the computer", without details. Answering returns `LOCAL_ONLY` |
| Event types not in the protocol | Not sent |

A frame is at most 1 MB. A transcript page that would exceed it returns fewer items with `hasMore: true`.

### 5.6 Images

Added after v1 at the owner's request; until then image data never left the computer. `session.image` answers
`{ mimeType, data }` (base64). The protocol version stays 1: an older desktop answers `BAD_REQUEST` and the page shows
the name.

- **Which image.** `{ itemId, index }` for an attachment or an image a tool returned; `{ src }` for an image in a reply,
  repeating its source as written. The desktop sends it only when an assistant message of that session shows exactly
  that source as an image, outside of code. The page cannot name any other file.
- **What is read.** PNG, JPEG, GIF, WebP and BMP, recognized by content, up to 40 MB. Not SVG. Network paths are never
  opened, because opening one signs in to that computer.
- **Size.** Up to 400 KB as it is; larger ones become a JPEG of at most 2048 px that fits.
- **What this adds to the risks in 6.** Whoever controls the account can ask the agent to show an image file, and a reply
  that names an image outside of the project shows it without a prompt, as it does on the desktop. Only images are
  reachable this way.

## 6. Security

Whoever controls the chatui account, or the VPS, can talk to the shared sessions. The design limits what follows.

| Threat | Control |
|---|---|
| Stolen chatui login | Reaches shared sessions only. `bash` asks by default, and remote answers cannot create rules (D3). Remote messages are tagged in the transcript. **Not covered:** the thief can answer the prompts too |
| Compromised relay | The same limits, because `gate.ts` runs on the desktop. The relay can read the content of shared sessions while they are watched |
| Commands already allowed by the user's own rules | They run without asking, as they do locally. The dropdown says so when the project has a saved rule for `bash` |
| Lost phone | Sign the device out in chatui; unlinking the computer also works from the web |
| Stolen `userData` | The token is encrypted by the OS |
| Malicious server address | HTTPS only, the certificate is verified, redirects are refused, and step 4 of linking shows the account and host |

End-to-end encryption would remove the relay from the trusted side. It is deferred because chatui serves the web
page that would hold the key, so a compromised relay could still serve a page that leaks it.

Logged to the system log, without message content: link, unlink, switch on or off, connect, disconnect, refused
requests, and answers to permission prompts.

## 7. Failure behavior

| Situation | Result |
|---|---|
| The connection drops during a turn | The turn continues; the screen reloads after the reconnect |
| The app quits or the computer sleeps | The session shows as offline. An open screen keeps what it already displays, read-only |
| Both screens answer a prompt | The first wins; the second gets `PROMPT_GONE` and its card closes |
| The session is switched off while watched | It leaves the `sessions` list; the web page says it is no longer shared |
| Unlinking while offline | Local data is deleted and every session switch turns off at once. The server token stays valid until it is revoked on the web, and the dialog says so |

## 8. Testing

- **Unit:** `gate` (every method on a session that is off, unknown methods, `always` smuggled into `respond`);
  `wire` (no `context`, no absolute project path, truncation, unknown event types); `connection` (backoff, each close
  code, overflow and `resync`); duplicate `clientId`.
- **Regression:** `prompt-resolved` is emitted on answer, stop and abort, and `ChatPanel` closes its card.
- **Contract:** `tests/fixtures/remote-protocol-v1.json`, the same file in both repos, checked by both.
- **Integration:** `RemoteManager` against a fake relay on loopback, including a session in a project never opened.
- **By hand:** a real chatui server, the window closed to the tray, sleep and resume, a phone on mobile data.

`npm run typecheck`, `npm test`, `npm run check:i18n`, then build and e2e.

## 9. Phases

| Phase | Desktop | meow-chatui |
|---|---|---|
| 1 | `prompt-resolved`, linking, switch, read, send, stop, answer, queue | Pairing, hub, remote page |
| 2 | Keep the computer awake while a session is shared (option, off by default); change model and mode | Notification and Telegram message when a shared session waits |
| 3 | Images (done), slash commands | Images (done), diff viewer |

Deploy the chatui part first: an old desktop never connects to it, while a new desktop needs it.

Docs to update with the code: `docs/reference` 02, 05, 06, 08 and 09, `src/main/AGENTS.md`, `src/shared/AGENTS.md`,
and the AGENTS.md files of the renderer components touched, plus one for `src/main/remote`.

## 10. Confirmed by the owner

Three choices that are costly to change later, approved with this spec:

1. **D1** – the switch stays on after a restart.
2. **D3** – no "Always allow" from a remote screen.
3. **D7** – nothing to read remotely while the computer is offline.
