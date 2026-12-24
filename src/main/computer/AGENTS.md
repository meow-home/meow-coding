# AGENTS.md — src/main/computer

Computer use: lets a session see and operate approved desktop apps in the background, on Windows. Design:
`docs/superpowers/specs/2026-12-24-computer-use-design.md`; plan: `docs/superpowers/plans/2026-12-24-computer-use-phase-1-2.md`.

Status: PARTIAL — the parts below exist, no agent tool uses them yet.

## Key files

| File | Responsibility |
|---|---|
| `tiers.ts` | Pure. `policyFor(app, denied)`: blocked, or a tier (`view`/`click`/`full`) with a warning. Matches executable name, original file name, product, publisher and Store package; the strictest match wins, so renaming a file does not raise its tier. Classic console windows are always at most `click`. `appIdFromExe` is the identity of a desktop app (lower-case path without Squirrel's `app-<version>` folder). `createSelfCheck` recognizes Meow, including development builds of other checkouts. |
| `grants.ts` | Pure. `GrantStore`: approvals per owner (session), in memory; end after 2 h without `use` or 24 h in total. `list` does not count as use. |
| `coords.ts` | Pure. `toWindowPoint` maps a screenshot pixel to a window-relative physical pixel (`stale` when the window was resized, `outside` when not in the image); `toImageRect` does the reverse for element rectangles. |
| `driver-protocol.ts` | Methods, results and error codes exchanged with the helper `meow-desktop`, and `PROTOCOL_VERSION`. `DesktopDriver` is the interface the rest of the code uses; tests use `tests/helpers/fake-desktop-driver.ts`. |
| `driver.ts` | `HelperDriver`: starts the helper on the first call, sends one request at a time as JSON lines over stdio, checks the version, kills it after 10 s without an answer, stops it after 5 idle minutes and on `dispose`. An abort releases the caller at once. Only the helper is killed, never its tree: apps it launched belong to the user. `desktopHelperPath` finds the executable. |

## Helper — `sidecars/meow-desktop/windows`

C# on .NET Framework 4.8, language level **C# 5** (no `$""`, `?.`, `nameof`, expression bodies). One reader thread, one worker
thread; exits when stdin closes.

| File | Responsibility |
|---|---|
| `Program.cs` | Method table, threads, DPI awareness. `ProtocolVersion` must equal `PROTOCOL_VERSION`. |
| `Protocol.cs` | JSON lines, typed access to parameters, `Failure` with an error code. |
| `Native.cs` | Win32 imports and small wrappers (process path, Store app id, integrity level). |
| `Apps.cs` | `apps.installed` from the Start menu's app list, `app.launch` without raising the window. |
| `Windows.cs` | `windows.list`: visible windows with the app behind them. Store apps are resolved through `ApplicationFrameHost`. |
| `Capture.cs` | `window.capture`: a window draws itself, also when covered; scaled JPEG written to the given path; `blank` when the content has one color. |

## Conventions

- Window titles never identify an app and are never used for a decision.
- Positions exchanged with the helper are physical pixels relative to the window's top-left corner.
- Never log typed text, element names or image contents.
