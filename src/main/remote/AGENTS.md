# AGENTS.md — src/main/remote

Remote control: single chat sessions, switched on one by one, can be used from the meow-chatui web app. This computer
connects out; nothing listens here. Electron-free, so everything is tested without a window.
Design: `docs/superpowers/specs/2026-12-26-remote-control-design.md`.

## Key files

| File | Responsibility |
|---|---|
| `manager.ts` | `RemoteManager`: link and token lifecycle, session switches, session list (debounced 250 ms), status for the renderer, adapter from the gate to `MeowAgentManager`. Losing the link turns every switch off. |
| `connection.ts` | `RemoteConnection`: one outgoing WebSocket to `/ws/desktop`, hello/welcome, close codes, backoff 1–60 s (reset only after a connection lasted 10 s), dead after 60 s without traffic, 4 MB send buffer for events. `serverOrigin` accepts `https:` and loopback `http:` only. |
| `pairing.ts` | `Pairing`: start, poll every 3 s, cancel. `revokeSelf` deletes this computer's token on the server. |
| `gate.ts` | `RemoteGate`: the only way from a remote request to the agent. Checks the switch (before and after preparing the agent), the method, strict parameters, `clientId` repeats, queue ids. |
| `frames.ts` | zod schemas for server frames and the parameters of each method. |
| `event-tap.ts` | `EventTap`: numbers and sends events of watched sessions, merges deltas for 50 ms, asks for a reload after losses, and keeps the running step so a page opened mid-answer sees the text so far (`live:` item). |
| `wire.ts` | Builds everything that leaves the computer, field by field, with size limits. |
| `images.ts` | `session.image`: finds an image the session shows (attachment, tool image, or an image in a reply), checks the type by content, shrinks it to 400 KB. |
| `config-file.ts` | `userData/remote.json`: server, device id, account. The token is in the vault as `remote:device-token`. |

## Conventions

- `src/shared/remote-protocol.ts` and `tests/fixtures/remote-protocol-v1.json` are byte-identical in meow-chatui.
- A new `ChatEvent` type must be decided on in `toRemoteEvent`; it does not compile otherwise.
- Never pass `MeowAgentManager` to the gate, and never add an "always allow" to a remote answer.
- An image request never names a file to open: it names an item, or repeats a source that `textImages` finds in a reply of that session. Network paths are refused. The page gets no reason for a refusal.
- Never log session content, the token or the pairing secret. Error replies carry no path or stack.
- A transcript change without a chat event (undo, redo) must call `RemoteManager.resync`.

## Tests

`tests/unit/remote-{protocol,wire,gate,event-tap,connection,manager,images}.test.ts`, `tests/integration/remote-relay.test.ts`
(real agent manager against `tests/helpers/fake-relay.ts`).

## TODOs

- Phase 2: keep the computer awake while a session is shared; change model and mode remotely.
- Phase 3: slash commands, sending images from the web.
