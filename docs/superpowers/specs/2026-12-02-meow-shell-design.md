# Meow Shell — Design

Date: 2026-12-02 · Status: approved, not started
Mockup: [Meow Shell](../brainstorms/2026-12-02-meow-shell-mockup.html) (open the file in a browser; the
strip at the top switches theme and accent and is not part of the design). Rejected directions, kept for
reference: [OS desktop clone](../brainstorms/2026-12-02-os-desktop-rejected-mockup.html) (too close to
GNOME/Windows), [playful](../brainstorms/2026-12-02-meow-shell-playful-rejected-mockup.html) (too childish).
Touches: `src/renderer/src/{App.tsx,main.tsx,theme.ts,styles.css}`, new `src/renderer/src/shell/`,
`src/renderer/src/components/{Sidebar,StatusBar,TitleBar,PanelToolbar}.tsx`,
`src/renderer/src/components/settings/PersonalizeTab.tsx`, `src/renderer/src/components/common/useBrowserOcclusion.ts`,
`src/renderer/src/components/browser/BrowserViewport.tsx`, `src/main/window-chrome.ts`, `package.json`,
`docs/reference/*`, `AGENTS.md` files.

## 1. Problem

The app is a sidebar, one chat pane and a grid of docked panels. It works, but:

- It looks generic: One Dark colors, system font, no identity.
- Parallel sessions are hard to watch. The sidebar shows one project's sessions at a time, and nothing on
  screen says what each running session is doing right now.
- Tools are locked into the right-hand grid. You cannot put the terminal under the chat, the browser
  next to it at half width, or keep Git small in a corner.

## 2. Goals and non-goals

Goals:

- A new visual system: Geist / Geist Mono, a neutral palette with one accent color the user picks, quiet
  wallpaper, real light and dark themes. It also restyles the current (classic) layout.
- A desktop-style layout, **Meow Shell**: a top bar, a left shelf, and every tool (chat, terminal,
  browser, files, preview, tasks, sub-agents, Git) in a movable window. Each project is a **room**
  (a virtual desktop).
- Running sessions are visible from anywhere: session avatars on the shelf, an activity ticker in the
  top bar, and in-app toasts.
- A command palette (`Ctrl+K`) for sessions, actions and rooms.
- No behavior change in the agent runtime, IPC contract or storage formats outside the renderer.

Non-goals:

- Real OS windows. Shell windows are DOM elements inside the one Electron window.
- Several chat windows per project. One chat window per room shows the selected session; switching
  sessions is still the one-at-a-time model (`SessionPanes` keeps all of them mounted).
- Approving tool calls from a toast. Toasts open the session; approval stays in the chat.
- The "Pinned notes" widget from the mockup, custom wallpapers, per-project color pickers.
- Touch or tablet layouts. Minimum supported window size: 1024×700.

## 3. Design

### 3.1 Visual system (both layouts)

Tokens replace the One Dark set in `styles.css`. Existing variable names stay where components use them
(`--bg`, `--bg-panel`, `--text`, `--accent`…) and are remapped, so components need no edits beyond spot
fixes.

| Token | Dark | Light |
|---|---|---|
| Desktop / wallpaper base | `#0A0B0E` | `#EEF0F3` |
| Window surface | `#16171C` | `#FFFFFF` |
| Raised (title bars, menus) | `#1C1D23` | `#FAFAFC` |
| Text / dim / faint | `#ECEDF0` / `#9A9DA8` / `#62656F` | `#14161C` / `#5B606C` / `#9A9FAA` |
| Lines | white at 7 % / 11 % / 18 % | ink `#0F121E` at 8 % / 12 % / 20 % |
| Terminal | `#0C0D10` | `#111216` (terminal stays dark) |
| Status | ok `#22C55E`, warn `#F59E0B`, err `#EF4444` | same |

- **Accent**: one variable `--ac`, five choices: Indigo `#6366F1` (default), Ember `#F97316`, Teal
  `#14B8A6`, Azure `#0EA5E9`, Rose `#F43F5E`. Derived tokens use `color-mix` (`--ac-soft` 14 %,
  `--ac-line` 40 %). Stored in `localStorage` `meow.accent`, applied by `applyAccent()` in `theme.ts`
  as an inline variable on `<html>`, picked in Settings → Personalize next to the theme.
- **App colors** (icon tints): sessions = accent, terminal green, browser blue, files amber, Git pink,
  tasks violet. Light mode uses the darker shade of each (`#059669`, `#2563EB`…), as in the mockup.
- **Type**: `@fontsource-variable/geist` and `@fontsource-variable/geist-mono` (bundled; CSP is
  `'self'`). UI 13 px / 400–500, titles 600, labels 10 px mono uppercase with 0.1em tracking. The
  existing `meow.fontSize` scale still applies. Drop the unused Bricolage and Instrument Sans packages.
- **Shape**: window radius 12 px, controls 7–8 px, 1 px hairlines, soft layered shadows. No offset
  "hard" shadows, no rotation, no bouncing.
- **Motion**: 180–260 ms `cubic-bezier(.2,.8,.2,1)` for open, minimize, snap and room switch.
  `prefers-reduced-motion` turns all of it off: the ticker stops scrolling and spinners become static
  rings.
- **Title-bar overlay**: `window-chrome.ts` colors become the top-bar color of each theme, and
  `window-chrome.test.ts` keeps guarding that they match `styles.css`.

### 3.2 Layout setting

Settings → Personalize gets **Layout: Classic / Shell**, stored in `localStorage` `meow.layout`
(default `shell`; an explicit Classic choice is kept). `App` keeps all of its state and renders either the
classic tree or `<ShellRoot>`; both consume the same handlers. Switching closes the Files panel through
the existing unsaved-changes confirmation, then swaps immediately.

### 3.3 Shell anatomy

```
┌──────┬──────────────────────────────────────────────────────────────────┐
│ logo │ [● meow-coding 3][● api-server 1][+]  ticker…   62% ⌕Search ☾ 14:16 ⚙ │ ← top bar 42 px
│ apps │┌───────────────┐                                    ┌────────────┐│
│      ││ chat window   │   ┌──── browser window ────┐       │  clock     ││
│ ──── ││               │   │                        │       │  usage     ││ ← widgets (right)
│ FA ◐ ││               │   └────────────────────────┘       │  sessions  ││
│ E2 ! ││               │        ┌── terminal ──┐            └────────────┘│
│ MO ◐ │└───────────────┘        └──────────────┘                          │
│  M   │                                    toast ▸                        │
└──────┴──────────────────────────────────────────────────────────────────┘
 shelf 62 px
```

**Top bar** (`shell/TopBar.tsx`), opaque surface so the Windows caption buttons blend in; it is the
window drag region (`-webkit-app-region: drag`, every control `no-drag`).

- Left: rooms, one per workspace in sidebar order. Each shows the project color dot, name, and a count
  of running sessions. Click switches room. Right-click (BaseDropdown) offers the project actions the
  sidebar has today (Remove project, Refresh, Open Git, New session). Drag reorders (`onReorder`). `+` opens a folder
  (`handleChooseFolder`). A room with a session waiting for input shows a warn dot.
- Middle: activity ticker. One item per running or waiting session across all kept-alive projects:
  session title, then the current step (last tool name and target, or "waiting for approval", or
  "finished"). Scrolls only when the items overflow; pauses on hover; click an item to jump to it.
- Right: context meter of the active session, **Search or run… Ctrl K** button, Git branch chip
  (opens the Git window; replaces the status-bar entry), browser status dot (opens `BrowserDialog`),
  update badge when an update is available, theme toggle, clock, quick settings button.
- Platforms: Windows reserves 138 px on the right for the caption buttons (top bar height 42 px, overlay
  height raised to match); macOS reserves 78 px on the left for the traffic lights and the shelf starts
  below the top bar; Linux draws min/max/close in the top bar using the existing `TitleBar` logic.

**Shelf** (`shell/Shelf.tsx`), glass column on the left:

- Logo (accent tile).
- App launchers: Sessions (chat), Terminal, Browser, Files, Git, Tasks. A launcher shows a running dot
  when its window is open in the current room and an accent bar when focused. Click: open / restore and
  focus; click the focused window's launcher to minimize it. Sub-agents and Preview have no launcher:
  they open from the chat, as today.
- **SESSIONS** section: one avatar per session that is running, waiting, or finished-unread, across all
  projects (cap 8; overflow `+N` opens the palette filtered to sessions). Avatar: two-letter code
  from the title, tinted by project color, conic progress ring when the runtime exposes progress
  (otherwise a full ring), pulsing accent dot while running, warn badge `!` when waiting for input,
  ok badge when finished and not yet viewed. Tooltip: title, project, status. Click: switch room,
  select the session, focus the chat window.
- Bottom: user menu (BaseDropdown): Settings, Providers, Check for updates, Layout → Classic.

**Wallpaper** (`shell/Wallpaper.tsx`): base color, a 48 px hairline grid masked to the center, a 5 %
noise layer, and two blurred glows. Glow 1 takes the current room's color and moves when the room
changes; glow 2 takes the accent. Project colors come from a stable hash of the project path into six
colors (violet, sky, emerald, amber, rose, cyan).

**Widgets** (`shell/Widgets.tsx`), a right-hand column, hidden below 1280 px width or when a window is
maximized: Clock (time + date), Usage (tokens and cost summed over sessions loaded since launch, with
a 7-bar sparkline of the last 7 sessions), Sessions (running and waiting sessions in all projects).
Widgets sit under windows and never take focus.

### 3.4 Windows

`shell/ShellWindow.tsx` is the frame; `shell/window-manager.ts` is a pure reducer that owns geometry.

- Frame: 40 px title bar with the app icon, title and a `/ subtitle` (project or session), then three
  round 22 px buttons: minimize, maximize/restore, close (red on hover). A running session's windows
  show a 1 px accent scan line under the title bar. Unfocused windows dim the title and grey the icon.
- Kinds and content:

  | Kind | Content | Scope | Opens from |
  |---|---|---|---|
  | `chat` | session rail + `SessionPanes` | room | shelf, room switch |
  | `terminal` | terminal panel | active session | shelf, chat toolbar |
  | `browser` | `BrowserOverlay` | active session | shelf, chat toolbar, agent |
  | `files` | Files panel (portal, as today) | room | shelf, chat |
  | `preview` | `PreviewPanel` | active session | file links in chat |
  | `tasks` | `TasksPanel` | active session | shelf, chat |
  | `subagents` | sub-agent tabs | room | chat |
  | `git` | `GitPanel` | room | shelf, Git chip |

  Open/closed state stays where it lives today (`panelsByPath`, `sessionPanelsMap`, preview maps), so
  session-scoped windows still follow the selected session. The shell only adds geometry. The `full`
  flags are unused in the shell: maximize replaces them.
- Chat window rail: the session list of the room, extracted from `Sidebar` into
  `components/SessionList.tsx` (status dot, sub-session indent, rename/stop/delete menu, `+ New
  session`). Below the list, the context breakdown of the selected session.
- Interactions: drag by the title bar (clamped so the title bar stays inside the work area); resize
  from the bottom-right corner and the right and bottom edges (min 340×200); double-click the title bar
  to maximize/restore; drag to the left or right edge to snap to a half, to the top edge to maximize,
  with an accent preview; dragging a snapped or maximized window restores its size under the cursor.
  Keyboard: `Ctrl+Alt+←/→/↑/↓` snap left, right, maximize, restore/minimize the focused window.
- Focus: clicking anywhere in a window raises it. Exactly one focused window per room. Closing or
  minimizing focuses the next window by z-order.
- Default placement (first open in a room): chat left at 64 % of the free width, browser top right,
  terminal bottom right, others cascade 28 px from the last opened window. Free width excludes the
  widget column.
- Persistence: geometry, z-order, minimized/maximized/snapped state per room in `localStorage`
  `meow.shell.windows.<projectPath>`, as fractions of the work area so they survive window resizes.
  On load or resize, windows are clamped into the work area. Invalid JSON falls back to defaults.
- Room switch: windows of the old room slide out and fade, the new room's slide in from the side the
  room sits on. Hidden rooms stay mounted exactly like today's `workspace-hidden` projects.
- Empty room: a centered glass card, "No windows in this project", with **Start a session**.

### 3.5 Native browser view

The browser is a `WebContentsView` that paints above all HTML. In the shell it is occluded (frozen to an
image through `useBrowserOcclusion`) whenever:

- any window higher in z-order intersects the browser window's content rect;
- the browser window or one above it is being dragged, resized or animated (freeze on pointer down,
  release 1 frame after the transition ends);
- the palette, quick settings, a dropdown, a modal or a toast overlaps it (existing `overlay` reasons);
- its room is not the current room, or it is minimized (`cover`).

`BrowserViewport` already reports its rect; it must also report it after each geometry change so the
native view follows the window.

### 3.6 Command palette

`shell/CommandPalette.tsx`, built on `BaseModal` (no custom overlay logic). `Ctrl+K` (`Cmd+K` on
macOS) or the top-bar button. Sections: **Sessions** (all projects, with status), **Actions** (New
session here, Open terminal, Open browser, Review changes, Open Files, Settings, Toggle theme, Switch
layout), **Rooms**. Substring match on title and project, ↑/↓ to move, Enter to run, Esc to close. Also
available in the classic layout.

### 3.7 Toasts and quick settings

- `shell/Toasts.tsx`, bottom-left next to the shelf, max 3 stacked, 10 s timeout, paused on hover.
  Sources: a session finished (with "Review diff" when it changed files, and "Open"), a session needs
  input ("Open"), an update is ready (replaces `UpdateToast` in the shell). Not shown for the session
  that is selected and focused. OS notifications keep working as today when the app is unfocused.
- Quick settings (BaseDropdown from the top bar): theme, accent, Do not disturb (mutes toasts and
  ticker motion, `meow.shell.dnd`), and the existing settings that make sense as switches, chosen in the
  plan after reading the settings store (the mockup's tiles are examples, not a contract).

### 3.8 Classic layout changes

Only the visual system (3.1) and the command palette (3.6) apply. The sidebar, status bar and docked
grid keep their behavior.

## 4. Testing

- Unit: `window-manager` (open, focus/z-order, minimize/restore, maximize/restore, snap from free and
  from maximized, clamp on resize, fraction persistence and bad JSON), project color hash (stable,
  in range), palette filtering and ordering, ticker item derivation, browser occlusion intersection
  rule.
- `window-chrome.test.ts` keeps matching the overlay colors to the new top-bar tokens.
- E2E `tests/e2e/shell.spec.ts` (seed `meow.layout=shell`): rooms render and switch; opening the
  terminal from the shelf shows a window; drag to the left edge snaps to half width; double-click
  maximizes; `Ctrl+K` opens the palette and Enter on a room switches to it; theme and accent change
  the computed `--ac` and background; the layout survives a reload.
- Existing e2e specs opt into classic explicitly (`tests/e2e/helpers/layout.ts`) and must not regress
  (known baseline failures excepted).

## 5. Open questions

- ~~When to make Shell the default: proposed after all plan tasks land and one release ships it opt-in.~~
  Resolved (2026-12-02): Shell is the default from Task 10; users who explicitly picked Classic keep it.
- Whether the shelf should also list idle sessions from the current room (currently: no, the chat
  window rail does that).
