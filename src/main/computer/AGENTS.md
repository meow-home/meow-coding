# AGENTS.md — src/main/computer

Computer use: lets a session see and operate approved desktop apps on Windows, in the background or with the real pointer and keyboard (full control). Design:
`docs/superpowers/specs/2026-12-24-computer-use-design.md`; plan: `docs/superpowers/plans/2026-12-24-computer-use-phase-1-2.md`.

Status: PARTIAL — background and full control work end to end on Windows: agent tools (`src/main/agent/tools/computer.ts`), approval card (`ComputerAccessCard.tsx`), control bar (`ComputerControlBar.tsx`), drawing over the window in use (`overlay.ts`) and Settings → Computer use (`ComputerTab.tsx`). Off by default. The clipboard tool of the design and macOS are not implemented.

## Key files

| File | Responsibility |
|---|---|
| `tiers.ts` | Pure. `policyFor(app, denied)`: blocked, or a tier (`view`/`click`/`full`) with a warning. `browser: true` marks web browsers, whose refusals (`browser` instead of `tier`) send the model to the `browser_*` tools. Matches executable name, original file name, product, publisher and Store package; the strictest match wins, so renaming a file does not raise its tier. Classic console windows are always at most `click`. `appIdFromExe` is the identity of a desktop app (lower-case path without Squirrel's `app-<version>` folder). `createSelfCheck` recognizes Meow, including development builds of other checkouts. |
| `grants.ts` | Pure. `GrantStore`: approvals per owner (session), in memory; end after 2 h without `use` or 24 h in total. `list` does not count as use. |
| `coords.ts` | Pure. `toWindowPoint` maps a screenshot pixel to a window-relative physical pixel (`stale` when the window was resized, `outside` when not in the image); `toImageRect` does the reverse for element rectangles. |
| `driver-protocol.ts` | Methods, results and error codes exchanged with the helper `meow-desktop`, and `PROTOCOL_VERSION`. `DesktopDriver` is the interface the rest of the code uses; tests use `tests/helpers/fake-desktop-driver.ts`. |
| `driver.ts` | `HelperDriver`: starts the helper on the first call, sends one request at a time as JSON lines over stdio, checks the version, kills it after 10 s without an answer, stops it after 5 idle minutes and on `dispose`. An abort releases the caller at once. Only the helper is killed, never its tree: apps it launched belong to the user. `desktopHelperPath` finds the executable. |
| `service.ts` | `ComputerService`, the only way to the driver for tools. Every call checks in this order: feature on → owner → app → blocked → granted → tier → window lock → user active in that window (actions only). `accessWindow` holds these checks and runs again before each action of a list. `act` stops at the first failure and marks the rest `not executed`. A lock covers a window and its dialogs until `release`, the end of the turn or the removal of the session. `onChange` reports the apps a session holds windows of, for the control bar; `listApps` serves the settings page and never throws. `requestAccess` with full control shows no card when every app is view only (`useless`), because every action would be refused. |
| `screen-control.ts` | `ScreenControl`, used by `ComputerService`: full control for one session at a time. `start` takes the computer (helper, border, minimize Meow and other apps), `stop` gives it back in the background and the next `start` waits for that. `act` reads the screen before each action, checks the app under the point or in front, and passes that window as `expect`, so the helper refuses the input when another window is there by then. Without an approval of File Explorer the desktop and the taskbar are `click`; Start takes only names. A picture of the whole screen also lists the controls of the app in front with their middle in its pixels (`controls`); reading them makes older element numbers of that window `stale`. A closer look (`zoom`) does not change what coordinates refer to. |
| `control-overlay.ts` | `ScreenOverlay`: border, label and pointer on every monitor (Electron). Excluded from capture with `setContentProtection`. Full control does not start without it. |
| `keys.ts` | Pure. `parseChord`: `ctrl+s` → key codes. Shortcuts of Windows itself are refused unless listed. |
| `errors.ts` | `ComputerError` with its codes, `describeError`. |
| `app-registry.ts` | Name → app, from the Start menu and the open windows; up to 5 similar names for an unknown one. The tier comes from the app **and** its windows, the strictest wins. A shortcut to a shared Windows program shows the executable in its name (`Event Viewer (mmc.exe)`), because an approval covers the program. |
| `captures.ts` | Takes pictures through a temporary file and remembers per window which session saw it last, so coordinates and element numbers of another session are `stale`. |
| `overlay.ts` | `WindowOverlay`: per session a frame, a label and Meow's own pointer over the window it used last (setting `showPointer`). `ComputerService` calls it before each action and waits until the pointer has arrived, but only when the window can be seen. It never fails an action. Asks the helper every 100 ms to keep the drawing in place. Not used during full control. |
| `overlay-window.ts` | The transparent, click-through, untitled Electron window behind it (`OverlaySurface`), with its page. |
| `icons.ts` | Icon of an executable for the approval card (Electron). |
| `e2e-driver.ts` | `E2EDesktopDriver`: a desktop with one Notepad window, used instead of the helper when `MEOW_E2E_FAKE_DESKTOP=1` in an unpackaged build (`tests/e2e/computer-use.spec.ts`). |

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
| `Uia.cs` | UI Automation through COM with `AutoSetFocus` off. **Never use `System.Windows.Automation`**: it focuses every control before acting, which brings its window to the front while the user types elsewhere. The declarations are generated at build time by `scripts/uia-interop.ps1` and embedded. |
| `Elements.cs` | `window.elements`: visible controls with numbers that stay valid until the next list; finds the target of an action by number or point. Reads until two passes agree, at most 1.5 s. Reports `covered` for a Chromium window that cannot be seen at all: it still accepts actions but does not update. |
| `Actions.cs` | `window.invoke`, `setText`, `key`, `scroll`, `menu`. An action either works without focus or is `unsupported`; `LockSetForegroundWindow` is held meanwhile, so the app cannot come forward by itself. A click on a list item selects it: invoking a file would open it, and a program would start without approval. Compares picture and controls before and after to tell `done` from `ineffective`. |
| `Input.cs` | `control.start`/`stop` and `input.*`: the real pointer (moves along an eased path) and keyboard. A low-level hook takes Esc from the user, stops and releases everything without waiting for Meow, and sends the event `escape`. Own events carry a signature, so every other Esc counts, also over a remote desktop. |
| `Screen.cs` | `screen.state` (waits until the screen stands still if asked; all windows incl. Start and the taskbar, monitors, window at a point, password focus), `screen.capture` (paints over what is not allowed; `changed` when a window has opened since the decision, and the picture is taken again), `window.activate`, `windows.hide`/`restore`. |
| `NativeInput.cs` | Win32 imports for these two. |
| `Overlay.cs` | `window.overlay`: puts Meow's drawing over a window and directly above it in the stacking order, so whatever covers the window covers the drawing. Moves only a window that lets clicks through. |
| `test/SmokeTarget.cs` | Windows for `scripts/smoke-desktop-helper.mjs`. |

After a change here run `npm run build:desktop-helper && npm run smoke:desktop-helper`. The smoke test stops at the first
action that moves the focus to a test window.

## Conventions

- Window titles never identify an app and are never used for a decision.
- Positions exchanged with the helper are physical pixels relative to the window's top-left corner.
- `ComputerService` logs app, action type, outcome or error code, and duration. Error messages can contain element names and stay out.
- Never log typed text, element names or image contents.
