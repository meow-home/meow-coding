# 09 — UI Guide (Renderer)

React 19 + TypeScript, no UI framework, no CSS-in-JS. All data flows through `window.api`
(typed `AgentApi`). **Never import `electron` or `node:*` in the renderer.**

## 9.1 Entry point

`src/renderer/src/main.tsx` mounts `<App>` — there is one window type. A file opened from the
conversation opens as a file tab in the pane, never in a popup window.

The renderer calls `applyTheme()` and `watchTheme()` before first paint (see [9.6](#96-theming)), and
`applyLanguage()` / `watchLanguage()` so text is already translated on the first frame (see
[9.7](#97-localization-i18n)).

## 9.2 Layout

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ TitleBar: brand · session title · pane tab strip + new-tab menu · toggle    │
├────────┬───────────────────────────┬────────────────────────────────────────┤
│Sidebar │ SessionPanes              │ WorkspacePane (Ctrl/Cmd+\)             │
│        │ ChatPanel (active)        │ (its tab strip sits in the title bar)  │
│ work-  │ (session name in          │ toolbar row (per-tab actions)          │
│ spaces │ the title bar)            │ body of the active tab                 │
│        │                           │ Files sidebar (file tabs)              │
│ theme  │                           │                                        │
└────────┴───────────────────────────┴────────────────────────────────────────┘
```

The pane exists only while the active session's `PaneState.open` is set; the title bar toggle shows or
hides it and its tabs are kept (see File tabs and Files sidebar, Session terminal tabs, Built-in browser
tabs).

Overlays: `SettingsDialog` (centered modal size xl tabbed),
`InstallGuideDialog`, `UpdateDialog`, `NoticeStack` (non-modal cards), `FileContextMenu`.

### Responsive layout tiers

`src/renderer/src/layout.ts` maps the window width to a tier — `wide` ≥ 1200, `compact` 900–1199,
`narrow` 640–899, `small` < 640 — from the content thresholds (468px chat lane + 320px pane minimum +
268px sidebar). `useLayoutTier()` returns it and `App` mirrors it onto `<html data-tier>`; CSS keys off
`[data-tier="…"]`, JS branches off the hook. The main window's `minWidth: 480 / minHeight: 520` stops the
window at the small tier.

- **Sidebar** — hidden below `wide` (`hidden = sidebarCollapsed || tier !== 'wide'`), with no rail: the
  brand shrinks to logo + toggle, and hovering the brand or clicking the toggle opens the existing
  `.sidebar-popover` as an overlay over a `.sidebar-scrim` (Esc or the scrim closes; below `wide` the
  toggle pins it). `meow.sidebar.collapsed` is still written only by the toggle in the wide tier, so
  widening the window restores the docked sidebar.
- **Pane** — below `narrow` it cannot dock beside the chat and renders as `.workspace-pane.overlay`
  (covers `.main`, tab strip + close button in its own `.pane-head`; the title-bar pane slot and the
  maximize button are not rendered). `Ctrl/Cmd+\` and the toolbar toggle still open/close it.
- **Composer / footer** — `[data-tier]` CSS drops the secondary controls: model picker capped at 18/12/9rem
  (compact/narrow/small), variant picker and provider usage chip hidden in narrow/small, branch name
  hidden and project name capped at 6rem in small.
- **Dialogs** — below `compact` a `.dialog` is a sheet bound to the window (`100vw − 1rem`), full-screen in
  `small`; the settings nav becomes a horizontal scroll strip and the two-column MCP/context field grids
  collapse to one column. `.base-dropdown-menu` never exceeds the window width.

### File tabs and Files sidebar

A file is a pane **file tab** (`files/FileTabBody` over `file-content/FileContentView`); there is no
separate Files or Preview panel. On a file tab, the pane's toolbar `FolderTree` button toggles the **Files sidebar**
(`files/FilesSidebar`): a filter field, Refresh and Collapse all, then the lazily loaded `FilesTree`
(dotfiles and `node_modules` are listed). The sidebar sits on the right of the pane body, its left edge is a
splitter (min 160px, never squeezing the body below 160px, persisted in `localStorage` as
`meow.pane.filesWidth`), and it is hidden rather than unmounted so its expanded folders survive the toggle.
The sidebar belongs to the file viewer: it shows only beside a file tab or in an empty pane (`filesSidebarVisible`), never beside a
terminal, browser, Background tasks, Git or sub-agent tab, which have no tree toggle. The sidebar starts hidden; the launcher's **Files** entry
toggles it, and `Ctrl/Cmd+Shift+F` (`showFiles`) shows it, brings up the latest file tab (or no tab when none is open) and focuses
the filter.

Tabs follow the preview rule: a single click in the tree or on a search hit opens an italic **preview** tab
that the next single click replaces, while a double click opens a permanent tab (a double click on a tab
promotes it) and editing a file promotes its preview, so a replacement can never drop edits. A path
clicked in the conversation (`preview/open-preview.ts`, still the `window.api.openFile` classifier — main
answers `viewer`, `system` or `missing`, and only `viewer` reaches the pane; binary/PDF/Office files open
with the OS app) opens a permanent tab, and opening the same path again only activates it. The tab context
menu adds Pin/Unpin (a pinned tab is permanent, shows a pin icon and sorts first), Copy path, Reveal in
folder and Open in editor.

The file toolbar shows the project-relative path (UI face), one Markdown view toggle that names the view it
switches to ("Source" while rendered, "Rendered" while editing the source), a single
**Fold all** / **Unfold all** toggle (code files only) and Save. `?` before a filter searches file contents
and lists `path:line` hits. Code files get a `+` gutter left of the line numbers: clicking it sends that line
— or the selected lines — to the composer of the session's own project as a fenced block headed by the
project-relative `path:line`. A directory row is its chevron plus the name (no folder icon); a file row puts
its typed icon in that slot, the same icon the tab uses. Rows are 2.166667rem rounded pills (`--menu-hover`
on hover, `--menu-active` for the active file and for a row whose context menu is open), indented 1rem per
level. In a git repository a changed file tints its name and shows its letter (`M`, `A`, `D`, `R`, `T`,
`U`) at the row's right edge, a directory holding changes shows a dot, and `.git` and ignored files stay
clean. In the dark theme the editor and its gutter paint `--bg-chat`.

**Saving.** Unsaved text lives in `App`'s `fileBuffers` (`pane/file-buffers.ts`, per project, keyed by
path), not in the tab body, so edits survive switching tabs, hiding the pane and switching sessions. Ctrl/Cmd+S
saves the active file (bound only while that tab is shown), and an unsaved file shows a dot on its tab. Closing
a dirty tab — or removing the session or project that owns it — raises the discard `ConfirmDialog`; Escape
never discards. Quitting the app does not ask.

**Pane state is per session.** `App` keeps the in-memory `paneBySession` map (not persisted): one
`PaneState` per session id, a draft keyed `draft:<cwd>`. Only the active session of the active project
renders its pane (`activeSessionValid` ignores a remembered session that no longer exists), so switching
sessions shows *that* session's tabs and coming back restores what was open. The maximized flag resets on a
project switch. Nothing is persisted, so a restart starts every session with an empty pane and never
restores a shell or a browser view.

A **sub-agent** tab (`SubagentDetails`) opens in the pane of the session that spawned it when the user
clicks the sub-agent card in the chat, the row in the Background tasks tab, or that row's `View transcript` link. The live
record — description, prompt, model, state, steps, streamed text, ordered `parts` and the steer `queue` — lives in
`chat/subagentStore.ts`, a module-level registry fed by the `subagent-event`s of every mounted `ChatPanel` and
read through `useSubagent` / `useSubagents`, so the tab label, its status icon, the Tasks list and the pane
all keep updating while the run is in flight (the pane used to be a snapshot taken when it was opened). Main
folds the same events into the `subagents` table (`@shared/subagent` is the shared fold), so a session's
registry is also **seeded from its stored rows** on mount (`listSubagents`) and a pane opened on a stored
task reads its full feed once (`getSubagentTranscript`). The feed therefore survives a remount, a session
switch and an app restart — it used to keep only the events of the live run, losing everything but the
last step when its parent panel remounted. A tab
reads the task description (`subagentTitle`, truncated by the tab) and falls back to `sub-agent <id6>` for the
built-in type (`subagent`) or `<name> <id6>` for a custom agent — only when a record genuinely has no title
(the stored row supplies it otherwise). The chat feed card keeps the short rule —
`sub-agent`, `sub-agent (<name>)`, then ` · <model>` — and the model comes from the `subagent-event` `start`
event.
In the Bento skins a status card (`SubagentHead`: name, role, model, scope, elapsed time,
and a stop for a background run) sits above the conversation and replaces the composer footer.

The pane has **no header of its own** — its title-bar tab already names it (and carries the close button) — and it
reads as the main chat feed, reusing the chat's own pieces: `.chat-feed` / `.chat-feed-content` on the same
centered lane (`--chat-inset`), `useChatScroll` (follow while streaming, detach on scroll-up, jump-to-end),
`FeedMessage` (task prompt as the first user bubble with the chat's 5-line collapse + `Show more`, markdown
prose with hover copy, media, and the reasoning `Thought` note inside the message), `ToolCluster` (with
`ToolCallCard` steps, `summarizeCalls` / `describeRunning`, `+N −M` diff stats and `· N failed`), and the
`Meow is working…` line while running. `subagentRows` folds the ordered `parts` into the same row model as
`ChatPanel`'s `clusterToolRows`: consecutive tool calls and the reasoning between them become one cluster with
`thought` steps, reasoning directly before prose joins that assistant message, and reasoning that never meets
a tool or prose stays a reasoning-only message. The `tool` / `tool-end` events carry the call's input, output,
error and permission (`toolInput` / `toolOutput` / `toolError` / `toolPermission`), so the expanded steps show
the same tool cards as the main chat. A failed
run's message is appended as the last text part (or `(No output recorded)` when nothing streamed); a background
sub-agent's repeated `result` only renders when nothing streamed, so the answer never appears twice.

The composer is the chat's input card. While the sub-agent runs, Enter queues the message as a steer — the
queued-messages card above the input (`Queued Messages`, `Sends at the next step`; edit pulls the message out
of the queue into the composer and sending queues it again, remove drops it) — and the runner injects it at its
next step boundary, or at the end-of-turn check when it arrives while the final answer streams (the run keeps
going, no finished state in between), where it lands in the transcript as a user bubble; once the run is
over, Enter resumes the session with the follow-up through `task_id` and the answer streams into the same feed
(`subagentMessage` / `subagentQueueRemove`). A quiet footer under the card carries the role, the model (or
`session model`), `Background`/`Foreground`, and the run state on the right — pulsing dot + `Running <step> ·
0:42` (or `Thinking…`), `Finished in`, `Failed after` or `Cancelled after <time>`.

The previous `RightPanel` (directory tree + artifacts) is parked in the source — its components, CSS, state and
the artifact store/IPC remain, but nothing renders it.

### Background tasks tab

The **Background tasks** tab (the pane's `+` menu, or a click on the chat's background tasks card) holds the session's
background work as **one flat list** (`processes/TasksPanel.tsx`, no toolbar of its own): background
**sub-agents** (from the live sub-agent store), background **sessions**, background **shells**, polled commands
and delegations. The header is the group caption — `Running <n>` with a `Stop all` action — and finished rows
fold into a single collapsed `Done <n>` group that expands on click.

Every task is one flat **card** (`tcard`): the label (a sub-agent's task description, the session name, the
shell command or the watch's label), a caret, how long it has run, and a square stop button while it is live.
There is no badge, no state chip and no secondary `kind · id` line — the list is read at a glance and the detail
is one click deeper. Clicking a card expands it in place (multi-open):

- **sub-agent** — a `View transcript` link that opens its pane, under its newest four steps (the full run lives in the pane).
- **session** — mode/model/cwd/id, the last two messages (`listChatMessages`), and Open session / Stop / Delete
  (behind a confirm).
- **shell** — command/cwd/started/exit, the live output box (`backgroundProcSubscribe` on expand,
  `backgroundProcUnsubscribe` on collapse — never consuming the agent's `bash_output` read offset), and Kill.
- **monitor** — kind/until/started/session/finished, the tinted result box once resolved, and
  Stop watching / Dismiss (`monitorsCancel`) plus Open session for a delegation watch in the project.
- **history** — a shell or watch the process no longer holds (a previous run, or work that ended while the
  app was closed): the same facts read from the stored `task_history` row (command/cwd/started/finished/exit,
  a watch's until and result). No stop action — it is already over. Main mirrors every live shell and watch
  into that table on start/resolve/cancel, so the `Done` group is the session's real history, not just what
  this launch happened to keep in memory. The clock of a finished row is fixed at its recorded end; a row with
  no recorded end (the app closed while it ran) shows `—`. Shell labels drop the leading `cd <dir> &&`.

A foreground sub-agent is part of the parent's turn, so it shows no stop button; a background one stops through
`subagentCancel` (the Tasks card's square, or `Stop all`). `Esc` collapses the open rows, and the lists poll
`backgroundProcsList`/`monitorsList`/`tasksHistory` every ~1.5s while the tab is open. A `focus` prop
(`{ monitorId?, subagentId?, seq }`) from the chat's background tasks card expands that row once and reports
back through `onFocusApplied`.

### Background tasks card

A session with at least one running task shows **one card** near the bottom of its chat feed, right above
the todo list (`chat/BackgroundTasksCard.tsx`, `chat-tasks-*` classes): a single button reading
`<n> background tasks running`. It lists no task and has no stop action; a click opens the Background tasks
tab, which holds the rows. The count covers live **sub-agents** (`subagentStore`), **watches** still
watching and running **background shells**. It scrolls with the transcript, refetches on the
`procs:monitors-changed` push event and renders nothing as soon as nothing is running.

### Session terminal tabs

Each interactive shell (xterm.js `TerminalView`, a dedicated `PtyManager` process in main) is a tab of the session's pane (`WorkspacePane`, see [Pane](#pane-componentspane)), not a panel of its own.
- **Toggle & shortcut**: the title bar's pane toggle (`PanelRight`, `Ctrl/Cmd+\`) shows or hides the pane and keeps every tab; `` Ctrl/Cmd+` `` focuses the last terminal tab (or creates one) and opens the pane; the `+` menu's New terminal creates one. `App` owns `paneBySession` (a `PaneState` per session, a draft keyed `draft:<cwd>`), `terminalsBySession` (the `TerminalInfo` lists) and `paneMaximized`.
- **Follows main**: terminals live in main. `App` seeds the active session with `terminalList`, subscribes to `onTerminalsChanged` for every session and calls `reconcile('terminal', ids)`, so a terminal created elsewhere appears as a tab and a killed one vanishes. Closing a tab (x, middle click, `Ctrl/Cmd+W` with focus in the pane, Close others / to the right) calls `terminalKill` and then refreshes the list; Kill in the tab menu does the same. Terminals need a real session, so New terminal is disabled in a draft session ("Unavailable in draft sessions").
- **Tab chrome**: the strip tab shows the title and `(exit code)` once exited; double click or Rename in the tab menu swaps the label for an input (`terminalRename`), Restart is also in the menu. The toolbar row of an active terminal tab (`TerminalTabBody`, through the `PaneToolbar` portal) shows the status dot, the title and a Restart button once the shell exited. A process-cap or other failure raises the pane's dismissible error row.
- **Mount gating**: only the active terminal tab mounts `TerminalView`, so hidden tabs and a hidden pane hold no xterm; output replays from main on remount (`terminalAttach`). Removing a session drops its pane state.
- **Run from chat**: a shell fence in an assistant message renders as a command box (`Run in terminal` / `Copy command`; see the chat conventions). Run calls `App.handleRunCommand`, which lists the session's terminals and applies `pickTerminalForCommand` (`terminal/terminal-routing.ts`): write to the active terminal tab when it is running, else the first running one, else restart the active (or first) exited one and write, else create a terminal with the command. The command reaches the PTY through `toTerminalInput` (CRLF to LF, one trailing `
`), so a multi-line block goes in as a single paste. The chosen tab is then activated and the pane opened.
- **Keyboard & Ctrl+C**: xterm handles the control keys itself — `Ctrl+C` reaches the shell as `0x03` (SIGINT), `Ctrl+U` as `0x15`, and `Ctrl+V` arrives through the browser paste event (bracketed paste, newlines normalized to CR, no trailing newline added). The one custom rule is the Windows Terminal / VS Code one: `Ctrl+C` (or `Ctrl+Shift+C`) with a selection copies it to the clipboard and does **not** interrupt; with no selection it falls through so the running command is interrupted. Nothing is written to the PTY for a copy, so `terminalWrite` only ever carries real keystrokes.
- **Context menu & clipboard**: Right-clicking the terminal view opens a context menu with Copy, Paste, Clear Buffer, and "Send Selection to Chat". "Send Selection to Chat" dispatches a `meow:composer-insert` custom window event containing the formatted selection (```text ... ```), which `ChatInput.tsx` listens for and appends to the composer.
- **Always dark**: The terminal ignores the app theme. Its colors come from `--terminal-bg` / `--terminal-fg` (every palette keeps them dark — Light+ and Arcade Daylight included) plus `--font-mono`, read once when the xterm is created. `styles.css` paints `.terminal-overlay-body`, `.xterm` and `.xterm-viewport` with `--terminal-bg`, because `xterm.css` paints the viewport `#000` and it shows below the last row.

### Built-in browser tabs

The built-in browser is a set of pane tabs (`BrowserTabBody`), one tab per page of the session; the page itself is a native `WebContentsView` owned by main, so the tab only supplies the chrome and the bounds.
- **Toggle & state**: Browser pages are tabs of the session's pane. `Ctrl/Cmd+Shift+B` and New browser tab (the strip's `+` menu) focus the last browser tab or create one with `browserTabCreate`, and open the pane. `App` keeps `browserTabsBySession`, seeds the active session with `browserTabsList`, follows `onBrowserTabsChanged` for every session through `reconcile('browser', ids)` (an agent-created page appears as a tab, a closed one vanishes; the agent switching pages moves the pane only when it is already showing a page) and closes pages with `browserTabClose`. An agent tab request (`onBrowserPanelRequest`) opens the pane on the agent's active page only when that session is the active session of the active project. A dot on the browser tab's icon shows while the agent uses the page, and on the title bar's pane toggle while the pane is hidden. Browser tabs need a real session (disabled in a draft).
- **Layout**: the pane's toolbar row holds back, forward, reload and the centered address field plus the console toggle (`BrowserToolbar` through the `PaneToolbar` portal); below it the control banner, an inline error row, the viewport and the optional drawer. The tab menu adds Reload and Open in default browser. The pane, the viewport and their ancestors are square because the native view is a rectangle. The pane is at least 640 px wide while a browser tab is active.
- **Toolbar**: Back, forward, reload/stop, the address field; "Open in default browser" (`browserOpenExternal`, http(s) only) is in the tab menu. Back/forward/reload/address are disabled while the agent owns the tab. Bare hosts normalize to `https://`, loopback hosts to `http://` (`normalizeUrlInput`); local paths and `file:` URLs open the file; any other text, a bare file name such as `node.js` included, is a Google search. Schemes the browser does not open (`ftp:`, `javascript:`, `data:`) show an inline error, and empty input does nothing.
- **Control banner**: `agent` → "Meow is using this tab" + **Take over**; `user` → "You have control..." + **Hand back**, or the handoff reason + **I'm signed in**; `approval` → "Meow is waiting for your approval in chat."; `idle` → none.
- **Viewport**: mounted only while its browser tab is active, the pane is visible and the session is selected; it attaches the panel on mount and detaches on unmount (so the page never paints over a terminal, a file, a menu or another session), and the tab calls `browserTabActivate` whenever it becomes the active page, sends the placeholder rect (rounded CSS px) and its corner radius (CSS cannot clip the native view, so main rounds it with `setBorderRadius`) on resize (rAF-coalesced, skipped when unchanged/zero). A crashed tab freezes the view away and shows "This tab crashed." with a Reload that navigates to the tab URL (re-enables the debugger). A failed main-frame load (`BrowserTabInfo.loadError`) hides the view the same way and shows `BrowserErrorPage`: what went wrong, the address, the `ERR_*` code and Reload; it stays until another page commits. No tabs → "No open tabs" + New tab. Pages live in main, so switching tabs or maximizing the pane never reloads the page.
- **Settings → Browser** (`settings/BrowserTab.tsx`): picks the default backend (`Built-in` or `My Chrome`) and, for Built-in, the site-approval switch (with the consequence of turning it off spelled out) plus **Clear browsing data** behind a `ConfirmDialog` (cookies, storage and cache; open pages are reloaded). For My Chrome it shows the extension status, the install steps, the extension folder and the trusted list. A pending approval is a `NoticeStack` card, visible above any dialog. A confirm over Settings stacks as a second modal: Escape closes only the top one and the native view stays hidden until both close.
- **Drawer**: the toolbar's `Console and network` toggle opens a 12rem drawer under the viewport with Console and Network tabs, polling `browserTabLogs` every 1.5 s only while open (paused when the document is hidden, no overlapping requests, no re-render when nothing changed). Rows are plain text in mono, `error` in red, warnings in yellow, failed/≥400 requests in red; the Console tab carries an error count. **Send to chat** inserts the last 100 entries as a fenced block into the composer and never sends it. The viewport shrinks, so the native view follows through its ResizeObserver.
- **Terminal links**: loopback http(s) URLs printed in the session terminal are links (`findLoopbackLinks`, `isLoopback` from `src/shared/loopback.ts`); a left click creates a page for the session and opens it as the active browser tab of the pane. Lookalike hosts and non-http schemes stay plain text.
- **Keyboard**: with focus in the page, `` Ctrl/Cmd+` `` focuses or creates a terminal tab, `Ctrl/Cmd+Shift+B` focuses or creates a browser tab, `Ctrl/Cmd+L` focuses the URL bar, and `Ctrl/Cmd+R` reloads the tab (the app does not reload). While the agent's shield is up only the app-level shortcuts work.
- **Occlusion**: the native view paints above HTML, so `useBrowserOcclusion` hides it while an overlay is open. Reasons are independent (`overlay` menus/modals need a captured image; `cover` reasons — crashed tab, another panel expanded over the pane, project switched away — hide without one). 0→1 captures (JPEG), paints the image in the placeholder, then hides; when that takes longer than `FREEZE_DEADLINE_MS` (120 ms) the view is hidden first and the image follows, so a heavy page cannot cover an open menu; 1→0 shows and drops the image on the next frame, including a view attached hidden whose overlay closed before the capture. `BaseModal` always counts, `BaseDropdown` only when its measured rect intersects the placeholder, the pane/files resizers count during a drag, and the chat image lightbox counts as a `cover` reason while it is open — it covers the whole window, so hiding it with a capture (the `overlay` path) left the native view painted over the viewer for the frames the capture and decode take; the hook registers its reason in a layout effect, so main hides the view before the overlay is first painted. Nothing is captured while no panel is attached. Main keeps the panel hidden across tab switches and places a new tab hidden, so there is no renderer re-freeze.

## 9.3 `App.tsx` — the state hub

Owns: workspaces, the mounted `WorkspaceRuntime`s (one per kept-alive project),
background flags, browser status, update status, sidebar collapsed state (`sidebarCollapsed`), parked
right-panel state, artifacts, the
pane state (`paneBySession`, `terminalsBySession`, `browserTabsBySession`, `paneMaximized`, `paneError`;
see Session terminal tabs), the unsaved file text (`fileBuffers`, `pendingDiscard` — see File tabs and Files
sidebar), and the active session per project (`activeSessionByPath`).

```ts
export interface PaneModel { agent: AgentConfig; state: AgentState; git: GitStatus | null }
```

`runtimesRef` mirrors the mounted runtimes, `activePathRef` the active project and `orderRef` the
keep-alive order, so the mount-once event subscriptions and the callbacks they invoke never read a
stale value.

Event subscriptions set up in `App`: `onAgentState`, `onGitStatus`,
`onAgentBackground`, `onAgentConfig`, `onBrowserStatus`, `onBrowserOpenInstallGuide`,
`onUpdaterStatus`, `onArtifactsChanged`, plus the renderer-only `onPreviewOpen` bus (`preview/open-preview.ts`)
that opens a file main classified as viewable as a pane file tab. Every one returns an unsubscribe function
that must be called in the effect cleanup. (The Background tasks tab subscribes to
`onBackgroundProcData` itself, per expanded shell row, so the app hub does not.)

## 9.3.1 `App.tsx` — the Background tasks tab state

The Background tasks tab is a singleton `{ kind: 'tasks' }` in a session's `PaneState`, so it is keyed by **agent id**,
not project path. `App` builds the `TasksPanel` element only while that tab is the active one of the shown
pane and passes it to `WorkspacePane` as the `tasks` prop (it needs the project's runtimes). The background
sessions in its rows come from the pane's project runtime (`workspace.agents` + the `agents` state +
`backgrounds`); opening a row clears that session's background flag and switches to it, and deleting it goes
through the same pane-removal guard. `handleOpenTasks(agentId, monitorId?, subagentId?)` (the chat's background
tasks card) opens the tab and bumps `monitorsFocus.seq` so that watch or sub-agent row is expanded once.

Update-dialog policy: `update-available`, `downloaded` and `download-progress` open the dialog **only
for a manual check** (`manualCheckRef`); `error` and `not-supported` close it; `up-to-date` only opens
a dialog when the check was manual, so the automatic startup check never pops anything. The download
itself is automatic (no click needed) and the install is silent on quit — the dialog's
"Update & Restart" / "Restart now" only brings that moment forward. Clicking it while the download is
still running schedules the restart for the moment the download finishes ("Restarting when ready…"),
and "Keep working" cancels that (`cancelInstall`).

A background download that finishes announces itself without stealing focus: the renderer raises a `NoticeStack` card above the composer (body
opens the dialog, "Restart now" installs, "Later" dismisses it for that version). The status is
replayed on mount through `getUpdaterStatus`, so a window that loads after the check still shows it.

## 9.4 Component inventory

### Shell

| Component | Responsibility |
|---|---|
| `TitleBar.tsx` | Custom window chrome for frameless platforms, painted with the chat surface (`--bg-chat`) so the header and the conversation read as one panel; when collapsed, hovering the title bar brand region reveals a floating full sidebar popover dropdown menu. Between the brand and the panel tools it seats the active session's title (`SessionTitle`); with the sidebar collapsed the brand strip shrinks to the logo + toggle so the title moves left, next to the expand button. On Windows it reports its rendered height through `setTitleBarHeight` — the bar minus its bottom hairline and one extra pixel of clearance, because the OS strip is painted over the page and rounded up to a device pixel, which would otherwise eat the hairline under the buttons — so the OS min/max/close strip tracks the bar at any root font size without cutting the line. While the pane is open (`paneOpen`) it also renders `.title-bar-pane`, the slot the pane portals its tab strip and the top of its resize edge into. The pane sizes the slot itself (from its left edge to the tools, written to the DOM in a layout effect and on resize, never through React state), so a drag moves both in the same frame. The slot's empty space still drags the window; its tabs, buttons and resize edge are `no-drag`. |
| `Sidebar.tsx` | Project list; header action bar features a vertical menu with a single "New session" (`Plus` icon) full-width menu item without border radius or bottom border (adding a folder as a project moved to the new session's footer picker). Each project row is a lightweight group header — in the Bento themes a folder glyph (open while expanded) with the session rows flush with it (only sub-sessions are indented), then the project name (bright on the current project, dim otherwise) followed by a **trailing** expand/collapse chevron, with the `+` (new session) and `...` (project menu) icons revealed on hover / while the project is current. The project path lives on the row's `title`: there is no path line and no session count. An expanded project lists its **sessions**, indented: a status dot (green = running, yellow = waiting on input, none when idle; it hangs in the row indent, so names stay aligned), the name, and a trailing `...` menu that appears on hover / when active. A session created by `delegate_session` or by Fork session is a **sub-session**: it sits directly under the session that spawned it (or that it was forked from), one indent deeper, with a small branch glyph before the name and a `Sub-session of <parent>` tooltip; its row keeps its own status dot and menu. Deleting a session also deletes its sub-sessions. The active session is a full-width rounded pill. The per-row `...` menu holds Rename (via inline input), Fork session, Copy session ID, Stop (when running) and Delete. The project `...` menu holds Open, Open in VS Code, Git, Open Folder, Open Terminal (a real OS terminal window via `openSystemTerminal`) and Remove. The `+` button activates a draft session; deleting a project's last session transitions the workspace to a draft session pane, and adding a folder as a project (`Choose folder…` in the draft footer) registers the project only — no default `meow` session is created. Creating a backend session is deferred until the user sends their first message. Expanded state persists in `localStorage` (`meow.sidebar.expanded`). The footer carries two buttons: `Settings` opens the Settings dialog and `Theme` opens the theme picker dropdown above it (no Providers entry and no Check update — both live in Settings). Projects with sessions waiting on a permission/question prompt show a red count badge (and a dot on the collapsed-rail avatar). |
| `NoticeStack.tsx` | Non-modal cards above the composer, shown only while something needs the user: a Chrome extension asking to connect (Allow / Deny; shown alone and above open dialogs), an agent that needs Chrome while no extension is connected (opens Settings → Browser), a downloaded update (body opens the update dialog, "Restart now" installs, "Later" dismisses it for that version). Hides the native browser view through `useBrowserOcclusion` when it overlaps it. |
| `SessionPanes.tsx` | Session layout of one project: **every session stays mounted** (inactive ones carry the `hidden` attribute, hidden by CSS and never unmounted) so a session that is not showing keeps streaming/answering. The active session is **controlled** by `App` (`activeId` + `onActiveChange`, remembered per project path so switching workspaces restores the session that was showing); it reports the first session when the stored id no longer exists |
| `Pane.tsx` | One session: `ChatPanel` only — there is no header row, the session identity lives in the title bar; background badge mode |
| `SessionTitle.tsx` | The active session's identity in the title bar, between the brand and `PanelToolbar`: the status dot (which carries the status as its accessible name — `role="img"` + the status label, with any exit code folded in), the name (ellipsized with the full name on `title`, so a long name never pushes the tools), and the `...` menu (Open Folder / Open in VS Code / Fork session and Copy session ID, hidden for a draft / Delete session, with a confirm dialog). The `...` button is the shared `.icon-btn`. No status word (the dot already shows it) and no git readout (the chip under the composer, `chat/BranchChip.tsx`, owns branch, push state and changed files) |
| `remote/RemoteButton.tsx` | Phone button after the `...` menu: switches remote control on or off for this session. Accent with the word `Remote` while on, yellow while on but not connected, disabled for a draft. Its menu shows the state, watching screens and `Copy link`; while the computer is not linked it only offers **Link…** (Settings → Remote control). A shared session also has a phone icon in its sidebar row, and messages sent from the web carry a `Remote` label. See [8.7](08-integrations.md#87-remote-control-meow-chatui) |
| `EmptyState.tsx` | No-pane hint (differs for "no workspace" vs "workspace open") |
| `PanelToolbar.tsx` | Title bar buttons for the active project: the **pane toggle** (`PanelRight`, `Ctrl/Cmd+backslash`; carries the browser agent dot while the pane is hidden) and a More menu (Open Folder, Open in VS Code). Terminals, browser pages, files, Tasks, Git and sub-agents are pane tabs, so they have no title-bar buttons. |
| `RightPanel.tsx` | Resizable panel with a fixed header; **both tabs stay mounted** for instant switching (**parked** — nothing renders it since the Files panel took its slot) |
| `RightPanelTree.tsx` | Lazy directory tree; auto-expands the project root; background refresh (**parked**) |
| `RightPanelArtifacts.tsx` | `.md` files agents created/edited (**parked**) |
| `file-content/FileContentView.tsx` | Body of a file: CodeMirror editor (line numbers, live auto-indent), rendered Markdown, or an image. Controlled by `path`, `root`, `active`, `view` (`rendered` / `source`), `buffer` / `onBufferChange` (reads disk only when there is no buffer) and `extraExtensions`; its toolbar (path, the single Markdown view toggle that shows the other view's label, Fold all, Save) is portaled into the pane toolbar through `PaneToolbar`, and Ctrl/Cmd+S is bound only while `active`. |
| `preview/open-preview.ts` | `openFilePreview(payload)` calls `window.api.openFile` (main classifies the path) and, for a `viewer` answer only, emits a `PreviewOpenRequest` (`{ path, root, agentId }`) on a small renderer bus that `App` subscribes to with `onPreviewOpen`. Every "open this file" caller uses it; no window is created |
| `files/FileTabBody.tsx` | The body of a `file` tab: `FileContentView` plus the send-line gutter extension (built once, target read through a ref). |
| `files/FilesSidebar.tsx` | The Files sidebar inside the pane: filter, Refresh, Collapse all and `FilesTree`; splitter persisted as `meow.pane.filesWidth`; stays mounted with `hidden`; `focusToken` focuses the filter. Exports `FILES_SIDE_MIN_WIDTH` / `FILES_MAIN_MIN_WIDTH`. |
| `pane/file-buffers.ts` | Pure per-project unsaved-text store: `bufferFor`, `setBuffer`, `markSaved`, `dropBuffer`, `dropProject`, `isDirty`, `dirtyPaths`. |
| `files/FilesTree.tsx` | Lazily loaded tree of the overlay; lists dotfiles and `node_modules`; `?`-prefixed filter searches file contents and lists `path:line` hits; refreshes on context changes. A directory row is its chevron plus the name (no folder icon) and a file row puts the typed `file-icon` in the same slot; rows are tall rounded pills (`--menu-hover`/`--menu-active`, `--radius`, 1rem indent per level); in a git repository a changed file tints its name and shows its status letter at the row's right edge, a changed directory shows a dot, and the status comes from `git-decorations` (one `gitGetStatusDetail` call per debounce, on mount, on `reloadToken` and on context changes). A row click opens a preview; a file row double click opens permanent |
| `processes/TasksPanel.tsx` | The Background tasks tab body (`TasksPanel` default export): **one flat list of cards** — background sub-agents (from `chat/subagentStore`), background sessions, background shells, polled commands and delegations. The group caption is the header (`Running <n>` + `Stop all`), finished rows fold into a collapsed `Done <n>` group. A card is `label · caret · run time · square stop` (`tcard`; no badge, no state chip, no `kind · id` line; a shell's label is prefixed `bash · `); clicking it expands it in place (multi-open) to its detail: a sub-agent's `View transcript` (opens its pane) plus its steps (`toolDetail` + each step's time), a session's facts / last two messages (`listChatMessages`) / `Open session`·`Stop`·`Delete`, a shell's command/cwd/started/exit plus the live output box (`backgroundProcSubscribe` on expand, `backgroundProcUnsubscribe` on collapse) and `Kill process`, or a watch's facts, resolved result, `Stop watching`/`Dismiss` (`monitorsCancel`) and `Open session`. A foreground sub-agent shows no stop (only the turn's Stop ends it); a background one stops through `subagentCancel`. It has no header of its own and Esc collapses the open cards. Polls `backgroundProcsList`/`monitorsList` every ~1.5s; its optional `focus` prop (`{ monitorId?, subagentId?, shellId?, seq }`, applied once then dropped through `onFocusApplied`) lets the chat's background tasks card — or a background-shell row in the feed — expand one row. |
| `files/line-send-gutter.ts` | `buildSendText` / `languageLabel` / `lineSendGutter`: a gutter before the line numbers with a `+` on the hovered line; sends the line or the selected lines to the composer via `meow:composer-insert`, fenced with a run longer than any backticks in the code |
| `files/file-icon.tsx` | `fileIconKind` / `fileIconFor` / `FileIcon`: a file name → icon (`components/icons.ts`) + colour class (code, JSON, Markdown, image, styles, config, `.gitignore`, generic); colours are theme tokens in `styles.css` |
| `files/git-decorations.ts` | Pure git status helpers: `buildGitDecorations` (porcelain path → `{ letter, kind }` plus ancestor directories; `M`/`A`/`D`/`R`/`T`/`U`, untracked-directory prefixes, quote stripping), `decorationFor`, `directoryDecoration`, `projectRelativePath` |
| `files/file-path.ts` | `baseName` / `joinProjectPath` / `relativePath` — renderer-side path helpers (the renderer must not import `node:path`) |
| `files/tree-filter.ts` | `filterTree` — name filter over already-loaded directories, keeping the ancestor chain of every match |
| `FileContextMenu.tsx` | Context menu for tree/artifact entries and the Files sidebar (Copy path when `showCopyPath`) |

### Pane (`components/pane/`)

| Component | Responsibility |
|---|---|
| `pane-tabs.ts` | Pure tab model of the unified right-hand pane: `PaneTabRef` (`terminal` / `browser` / `file` / `tasks` / `git` / `subagent`), `PaneState { tabs, active, open, filesSidebar }`, `tabKey`. Transitions `openTab` (focus when present, else insert after the active tab; a preview file tab is replaced in place, `permanent` promotes it), `closeTabs` (active falls to the right neighbour, else the left; `open` unchanged), `activate`, `move`, `promote`, `togglePinned` (pinned file tabs first among file tabs), `setFileView`, `reconcile(kind, liveIds)` (append ids main reports, drop gone ones, other kinds untouched), `setOpen`, `setFilesSidebar`, `filesSidebarVisible` (tree only beside a file tab or in an empty pane), `showFiles`. `tasks` and `git` are singletons. |
| `WorkspacePane.tsx` | The pane of one session (`App` renders it only for the active session while `PaneState.open`): left-edge width splitter (`meow.pane.width`, min 320 px, 640 px while the active tab is a browser tab; capped to the window so the chat keeps 39rem, gap included — enough for every composer button — which wins over the browser minimum but not over 320 px, and never overwrites the stored width; the drag counts as an `overlay` occlusion reason; it continues through the title bar, and hovering or dragging either part lights one accent line from top to bottom), the tab strip (portalled into the title bar's `.title-bar-pane` slot through `stripHost`, inline when no host is given; the slot's width is written before paint as the bar's right edge minus the width the tools group plus its caption-strip margin reserve, measured that way rather than from the tools' current left edge because the slot's own width feeds back into the bar's layout — that loop overflowed the row on a maximized pane and slid the title-bar buttons under the OS caption strip, and `.title-bar.pane-open` drops the session title's leading padding so the slot starts exactly at the pane's left edge), a toolbar row (only for the tabs whose body fills the slot through `PaneToolbar` — file, browser and git; terminal, Tasks and sub-agent tabs have none), a dismissible error row, the active tab's body, and, with no tab open, the launcher (`PaneLauncher`: Changes `Ctrl/Cmd+Shift+D`, Browser `Ctrl/Cmd+Shift+B`, Files `Ctrl/Cmd+Shift+F`, Terminal `` Ctrl/Cmd+` ``, Background tasks; terminal, browser and tasks are disabled in a draft). The toolbar row is hidden while no tab is open. Maximize/Restore lives in the title bar next to the pane
toggle (`PanelToolbar`), so the pane keeps no header row of its own. `App` handles `Ctrl/Cmd+Shift+D` (open the Git tab) and `Ctrl/Cmd+Shift+F` (show the pane and the Files sidebar, focus its filter) at window level, outside text fields. Maximized, it is `position: absolute` over `.main` (it is always a direct child of `.main`, so toggling never remounts). Keyboard with focus inside it: `Ctrl/Cmd+W` closes the active tab, `Ctrl/Cmd+Tab` / `Shift+Tab` step tabs. Owns terminal tab renaming and the terminal tab menu (Rename, Restart, Kill). |
| `PaneTabBody.tsx` | Switches on the active tab's kind and renders one body (`TerminalTabBody`, `BrowserTabBody`, `FileTabBody`, `GitPanel`, `SubagentDetails`, the `tasks` node); inactive tabs are unmounted. The terminal and file bodies load on demand (§9.8). |
| `PaneMaximizeButton.tsx` | The maximize/restore button, in `PanelToolbar` or at the end of an inline tab strip (Bento skins). |
| `PaneToolbar.tsx` | `PaneToolbarContext` + `PaneToolbar`: a body portals its toolbar content into the pane's single toolbar row. |
| `PaneTabStrip.tsx` | The pane's one tab strip: horizontally scrolling `.pane-tab` row (icon, label, close; a dirty tab shows a dot until hovered, a preview file tab is italic; middle click closes, drag reorders, the active tab scrolls into view), a `+` `BaseDropdown` (each item with an icon: New terminal, New browser tab, Files — `onOpenFiles`, shows the tree rather than opening a tab —, Tasks, Git; `newDisabled` greys an item with its reason as tooltip), a `⌄` overflow `BaseDropdown` listing every tab (shown only while the strip overflows) and a per-tab context `BaseDropdown` (Close, Close others, Close to the right, then the caller's `contextActions(key)`). Arrow keys and `Ctrl/Cmd+Tab` step tabs; `stepTabKey` is the pure wrap-around helper. Tab styles are `.pane-tab*` (the old `.panel-tab*` stay until the grid is removed). |

### Terminal (`components/terminal/`)

| Component | Responsibility |
|---|---|
| `TerminalTabBody.tsx` | Body of a terminal tab: its `PaneToolbar` row (status dot, title, exit code, Restart once exited) over the always-dark `TerminalView`. Tabs, renames, kill and the tab menu live in `WorkspacePane` / `PaneTabStrip`. |
| `terminal-routing.ts` | Pure `pickTerminalForCommand(terminals, activeId)`: write to the active running terminal, else the first running one, else restart an exited one, else create. |
| `TerminalView.tsx` | Individual xterm.js instance: fit addon, IPC data/resize/exit event subscriptions, always-dark `--terminal-*` theme, right-click context menu (Copy, Paste, Clear, Send to Chat via `meow:composer-insert`). |

### Browser (`components/browser/`)

| Component | Responsibility |
|---|---|
| `BrowserTabBody.tsx` | Body of the active browser tab: toolbar row (`BrowserToolbar` + console toggle through `PaneToolbar`), control banner, error row, viewport, drawer. Activates its page with `browserTabActivate`; mounted only while the tab is active, so unmounting detaches the native view. Also exports `browserTabTitle`. |
| `BrowserToolbar.tsx` | Back/forward/reload-stop, address field (edit on focus, Enter navigates, Escape reverts), Open in default browser. |
| `BrowserControlBanner.tsx` | Control-state banner and Take over / Hand back / I'm signed in actions. |
| `BrowserViewport.tsx` | Placeholder that attaches/detaches the native panel and streams its rect; empty, crashed and failed-load states. |
| `BrowserErrorPage.tsx` | Chrome-style page for a failed load; `describeLoadError` maps the `ERR_*` code to its text. |
| `normalizeUrlInput.ts` | Pure URL-field normalizer (bare → https, loopback → http, paths kept, other text → Google search, unsupported schemes → null). |

### Dialogs

`AddProjectDialog`, `UpdateDialog` (update status, progress, restart),
`InstallGuideDialog` (extension install steps).

### Chat (`components/chat/`)

| Component | Responsibility |
|---|---|
| `ChatPanel.tsx` | The container: subscribes to chat events, owns feed state (items / todos / queue / pendingPrompt), rAF-batches stream deltas, and merges transcript loads with live rows by stable id. Tool start/result events upsert the same row, and a result recreates a missing start row, so an in-flight transcript-load race cannot hide tool output. At render time the feed map folds **every** `tool` item into a `cluster` row via `clusterToolRows` (a pure helper that walks `items`) — so the agent's back-to-back tool bursts read as one tight group, and even a lone tool call renders as a 1-tool cluster with the same chrome. The helper also drops empty assistant messages (no text / reasoning / images) entirely from the feed; the agent's loop persists these between tool batches, so without that drop otherwise-consecutive tools would scatter across 1-tool clusters on reload. State stays flat, so paging and live upserts are unchanged. A message carrying a `notice` renders as `BackgroundShellCard` instead of a bubble, and the `message-appended` event appends that row live. Renders feed (`FeedMessage.tsx` with hover copy action bar for assistant messages) + composer + context footer. A long user message (over 6 lines or 350 characters) collapses to five whole lines (`max-height: 5lh`) behind a full-bleed `Xem thêm` bar at the bubble's bottom edge; the fade is a CSS mask on the text, not a bubble-coloured gradient, so it also holds on the gradient and transparent bubbles. The todo list is a feed row (`TodoCard`) rendered after the transcript rows and right above the pending prompt, so it scrolls with the feed (not sticky): a neutral hairline card headed `Tasks` + `done/total`, one row per todo with a status mark (check / spinner / circle / x); the in-progress task spins and pulses (off under `prefers-reduced-motion`). The header toggles it collapsed, where it keeps naming the active task. It disappears when the list is empty. An incoming delegated message renders as a user bubble with a `delegation` badge and a `From session: <name>` label (`.chat-delegation-label`); the metadata travels on `FeedItem`/`toFeedItem` so a reload reproduces it, and `direction: 'result'` rows stay unlabelled. The permission/question prompt with type badge tag is the **last row of the chat feed** (the meow-chatui `PromptCard` placement), not a composer child: it scrolls with the transcript it interrupts, and a prompt that arrives while the user is reading history is scrolled into view, since the agent stays blocked until it is answered. Answering a `question` prompt also lands the answer in the feed as a user bubble (the loop's `user-message` event, right after the tool row), so the transcript reads as a conversation. The composer is two stacked blocks — the **queued-messages card** (`.chat-queue`, rendered only while the queue is non-empty: a header with the count and a caret that collapses it, then one row per message with always-present send-now / edit / remove actions) directly above the **input card** (`ChatInput`) — plus a one-line **footer** (`chat-footer-project-group` on the left: project folder name and a git branch chip that opens the Git view; `chat-footer-controls` on the right: the context readout — `ModePicker` moved into the input card's control row). In a **new session** (the draft, before the first message) the folder name is a `BaseDropdown` project picker — `Start from scratch` on top (chat without a project folder: the session runs in the shared `userData/scratch` directory, registered once as the `Scratch` project and hidden from the list below; the footer then reads `Start from scratch` with a chat icon), the known projects (current one checked) plus `Choose folder…`, which adds the picked folder as a project and starts the session there; once the session has started its cwd is fixed and the footer shows plain text. Memoized. |
| `chat/BackgroundTasksCard.tsx` | **One button** with the number of the session's running background tasks (sub-agents from `useSubagents`, watching `monitorsList` entries, running `backgroundProcsList` shells), above the todo list and scrolling with the transcript. It lists nothing and stops nothing: a click calls `onOpenPane()` and the Tasks tab shows the rows. Renders `null` when nothing runs; refetches on `onMonitorsChanged`. |
| `chat/SessionWelcome.tsx` | New-session screen of a draft session with an empty feed: hero, artwork and three starter tiles that insert their text in the composer (never send it). Hidden by default CSS; only the Bento skins show it. |
| `chat/BackgroundShellCard.tsx` | A **finished background shell** as a feed row, rendered for a message whose `notice.kind === 'background-shell'` (the model still reads the message text): status mark, `Background command` label, the command with `stripCdPrefix`, the exit code; opening it shows the full command and the shell's own output via `backgroundProcSubscribe` (subscribed only while open) plus `Copy output` and `Open in tasks`. `ChatPanel` renders it from `toFeedItem`'s `notice`, and main's `message-appended` event adds the row live. |
| `ChatInput.tsx` | Composer, **one rounded card** with everything inside it: a 36px mascot (`MeowPet`) perched on the card's top border (absolutely positioned, so it costs no layout), image/mention chips, the auto-growing field (`rows=1`, `field-sizing: content`, capped at 8 lines and then scrolling) and, on its own bottom row (`chat-input-bar`), the `+` add menu, the model picker, then the right group — variant picker + one 2rem icon-only button (no fill; the glyph carries the colour): Send (accent arrow) at rest, disabled while empty, Stop (red square) while a turn runs. Enter sends, Shift+Enter inserts a newline, Esc closes an open menu, and Alt+Enter sends the head of the queue now. Placeholder: `Ask anything, @ to mention, / for actions`, or `Processing...` while running. Paste/drop/pick attachment chips (≤20 per message; images ≤5MB inline as data URLs, any other file — PDF, Office, … — by path). A chip is a 2.5rem badge (the image itself, or the typed `FileIcon` on the code surface) beside two lines: the name at `--fs-base` and a mono meta line `XLSX · 42 KB` (`attachment-meta.ts`), with a round remove button — sent bubbles render the same shape as clickable file chips. The whole card is a drop target: `dragenter`/`dragleave` are counted (they fire per child crossed) and a `.chat-input-drop` overlay — dashed accent frame, `--accent-dim` wash, paperclip, `Drop to attach` — covers the card with `pointer-events: none`, so the drop still lands on the card. `@` file-mention dropdown + chips, `/` command menu. The imperative handle exposes `insertText` and `setDraft(text, images)` — the latter is how the queue card's pencil loads a queued message back into the composer. Memoized, **uncontrolled**. |
| `ImageLightbox.tsx` | Full-window viewer for a chat image attachment (opened by clicking a `.chat-thumb`): the picture is laid out at its natural size and moved with `translate`/`scale`, so zoom (10–800%) and pan are plain numbers. Wheel zooms at the pointer (one notch ×1.1, trackpad pinch ×1.5), drag pans within the picture edges, double-click toggles fit ⇄ actual size, `+` / `−` / `0` / `Esc` work from the keyboard. Controls are a bottom-centre pill (zoom out, % that resets to fit, zoom in, fit, 1:1) and a round close button top-right; only a click on the backdrop closes — a click on the picture does not. It starts under the title bar and counts as a `cover` occlusion reason (no page capture, so the native browser view cannot flash over it while it opens). The pure math (`fitZoom`, `panLimits`, `clampView`, `zoomAt`) lives in the same file and is unit-tested in `tests/unit/image-lightbox.test.tsx`. |
| `useChatScroll.ts` | Feed scroll controller: follow / anchored / manual modes, turn-top anchoring, jump-to-end button. Detach is gesture-driven: only wheel, touch, keyboard nav, or a scrollbar drag leaves follow mode — a `scroll` event observed off the bottom while the DOM itself grows (streamed deltas, `content-visibility` rows resolving their height, history paging) must NOT detach it, so `scrollEventAction()` classifies each scroll event into none/follow/detach instead of trusting the position alone. After the user scrolls away (manual mode) following only resumes at the literal bottom — re-arming from the loose 80px follow zone would make a slight upward nudge on a long, still-streaming turn snap the viewport back down next delta (up/down jitter). Pure geometry helpers live in `chat-scroll-geometry.ts`. |
| `ToolCallCard.tsx` | One tool call in a compact micro-bar layout (badge, file/command summary, status hairline, expandable diff/output body). Memoized. When `collapseWhileRunning` is true (set by `ToolCluster`), the card never auto-opens — even while the call is `pending` — so a long run of tool steps stays collapsed. Edit-style calls (`edit`, `write`, `apply-patch`) show their `+N −M` line counts (from `diffStats`) in the header. Inside a cluster a step renders as a plain list row (no coloured left rule, no caret, lowercase badge; the ✓/✗ carries status), and a bash row drops the leading `cd <dir> &&` (`stripCdPrefix`; the hover title keeps the full command). A sub-agent call (`task`, `delegate_session`, `delegate_cli`) is badged `sub-agent` and named by its **task title** (`subagentCallTitle`: the `task` description, the delegation `title`, else the prompt's first line), never by the raw prompt — so the group step shows exactly which sub-agent was dispatched. |
| `ToolCluster.tsx` | **Every** tool call renders inside a cluster, even lone ones. Takes `steps` (`ClusterStep`: a tool call or a `thought` — reasoning-only messages between the calls render as quiet `thought` rows in the list) and `live` (newest row of a running turn: with no step pending the line reads `Thinking…`). A run of consecutive tool calls folds into one Claude-style line, **collapsed by default** and without card chrome: a summary of what the run did built by `toolSummary.ts` (`summarizeCalls`, e.g. `Read 2 files, edited a.ts, ran a command`), the run's `+N −M` line counts (`diffStats`), a red `· N failed` when a step was denied or errored, and a trailing caret. While a step is `pending` the line instead names that step with a spinner and progress (`Running npm test… 2/3`, via `describeRunning`); a pending sub-agent call reads `Running sub-agent “<title>”…`, and a finished one folds into the summary as `delegated “<title>”`. Opening it shows the inner `.tool-call` cards in one framed list, stacked with a 1px hairline between them. Always passes `collapseWhileRunning` to every inner `ToolCallCard` so clustered steps stay collapsed even while running (the cluster header already shows progress). Inner rows keep their own expand toggle, so the user can still drill into one tool by clicking it. Clustering happens at render time inside `ChatPanel.tsx`. |
| `toolSummary.ts` | Pure helpers for the cluster line: `summarizeCalls` (groups calls by kind in first-seen order, names a single file by basename), `describeRunning` (present-progressive label for the active step), `stripCdPrefix`, `diffStats` (lines added/removed by edit/write/apply-patch; an edit's shared leading/trailing lines are context, denied/failed calls count nothing). |
| `ComputerAccessCard.tsx` | Approval card for desktop apps (prompt kind `computer-access`): the model's reason as plain text under **Meow says**, then icon, name, warning and access level per app. Focus starts on **Deny**; the 1/2/3 keys of the permission prompt do not apply. With `fullControl` it asks to take over the computer and explains Esc |
| `ComputerControlBar.tsx` | Bar above the composer while the session uses a desktop app: `Meow is using <app>`, or that it controls the computer, and **Stop** |
| `DiffView.tsx` | Inline diff for edit-style tool calls |
| `MarkdownText.tsx` | `marked` + `DOMPurify.sanitize`; with `onRunCommand` (assistant feed only) a shell fence becomes a `.chat-cmd` box with Run in terminal / Copy command; every other fence becomes a `.chat-code` panel (language header + Copy) |
| `markdownTable.ts` | `normalizeMarkdownTables` — repairs table pipes before rendering |
| `markdownPaths.ts` | Turns file paths in markdown into clickable `openFile` links |
| `commandBlocks.ts` | `shellLanguage` (which fence languages get a command box; `console`/`terminal` excluded) and `toTerminalInput` (a fenced block → one PTY write) |
| `highlight.ts` | Shiki syntax highlighting |
| `ContextFooter.tsx` | Context readout — a 24 × 24 icon-button ring; hovering shows a popover with session tokens in/out + cost. Hover-only, not clickable |
| `ProviderUsageChip.tsx` | Plan usage (`5h 30%`) beside the context ring for a session on OpenCode Go, or the balance on OpenCode Zen; opens the limits with their reset times and the balance. See [7.9](07-providers-and-connections.md#79-usage-limits-and-balance-opencode) |
| `BaseModal.tsx` | Base modal overlay portaled to `document.body` with backdrop click, Escape key, and size modifiers |
| `BaseDropdown.tsx` / `Dropdown.tsx` | Base popover component with auto-flip / smart positioning (portaled to `document.body`, so a pane's `overflow: hidden` cannot clip it) & model / variant / build-plan mode selection |
| `parseCommandInput.ts` | `parseCommandInput(raw) → { isCommand, prefix }` for the `/` menu |
| `AnsweredQuestionRow.tsx` | A **finished `question` call** as plain text in the feed (no card): the question and its answer, or `Skipped`; it opens to the rest of the question and the offered choices, the picked ones marked, a typed answer last. `clusterToolRows` takes it out of the tool cluster and folds the echoed user message into it, so the answer shows once; the row carries the echo's `data-chat-message-id` because the scroll anchor looks it up. A question still waiting, or one that failed for another reason, stays a cluster step |
| `questionAnswer.ts` | `buildQuestionAnswer` for permission/question responses; `answeredQuestion` turns a finished `question` call back into title, choices, picked labels and typed text |

Chat conventions:

- **Transient status lines** (compaction, retry) live only in feed state — never written to the
  transcript, so they vanish on reload. That is deliberate.
- **Error card.** A failed turn is the exception: it is persisted as an `error` transcript item and
  rendered as `.chat-error-card` (red left rule, title, message, Copy). When the error is retryable
  the card also shows a **Retry** button (`.chat-error-retry`) that calls
  `window.api.retryChat(agentId, errorId)`; main drops the item and resumes the turn with a
  continuation instruction, so the card disappears via the `error-removed` event. Non-retryable
  errors (hook block, missing API key) show no Retry button.
- **Recovery notice.** `step-discarded` with a `recovery` level shows a transient
  `[meow] Model started repeating itself — recovering (n/3)` notice; once automatic recovery is
  exhausted (level 4, no `recovery` on the event), the notice reads
  `[meow] Model kept repeating itself — waiting for your answer` next to the question popup
  (Continue / Stop / custom text). Choosing Stop, or dismissing the prompt, ends the turn with a
  `Stopped: …` error (stream or tool wording depending on `stuckCategory`). With `reason: 'interrupted'`
  the notice reads `[meow] The model stream was interrupted — retrying (n/3)` and the step's bubbles and
  announced tool rows are removed.
- **Command boxes.** A fenced block in an assistant message whose language is a shell (`bash`, `sh`,
  `shell`, `zsh`, `fish`, `ksh`, `dash`, `powershell`, `pwsh`, `ps1`, `cmd`, `bat`, `batch`) renders as a
  command box instead of a bare `pre`: the command on the left, `Run in terminal` and `Copy command` on
  the right (`.chat-cmd`, always visible but dimmed until hover/focus). Run opens this session's
  pane on a terminal tab and types the whole block there (`App.handleRunCommand` →
  `pickTerminalForCommand`); Copy writes the command to the clipboard and flashes a check for 1.5 s.
  `console`/`terminal` fences are not runnable — they mix a prompt with its output, so replaying them
  would run the wrong thing. Question prompts, sub-agent output, the Preview panel and the update dialog
  render `MarkdownText` without `onRunCommand`, so their shell fences are code panels.
- **Code panels.** Every fence that is not a command box renders as `.chat-code`: a header with the fence's
  language (`Code` when it has none) and a `Copy` button (reads `Copied!` for 1.5 s), over code that scrolls
  horizontally inside the panel, so Copy stays in place. The rendered Markdown file view uses the same panel.
- **Prompt placement.** The permission/question prompt is the **last row of the feed**
  (`.chat-prompt` inside `.chat-feed-content`, before the `chat-latest-boundary` anchor) — the
  meow-chatui `PromptCard` placement — so it scrolls with the transcript it interrupts instead of
  sitting above the composer. The agent stays blocked until it is answered, so a prompt that arrives
  while the user is reading history calls `jumpToEnd()` to bring it into view. The card has no height
  cap and no overflow of its own: the feed is already the scroll container, so a long question grows
  the card and the transcript scrolls, rather than nesting a second scrollbar inside the card (and
  the prompt header is not sticky, since with no inner scroll container it would resolve against the
  feed and pin itself to the feed's top edge while the card is in view). A question prompt has a
  header **×** (`.chat-prompt-close`, next to the collapse chevron) and, when options are present,
  one footer action row: `[Submit] [Skip]` for multi-select, `[Skip]` for single-select (clicking a
  row answers immediately). The footer never duplicates itself: the hint block no longer renders its
  own Skip. Skip — ×, the footer button, or Esc outside the field — declines to answer and ends the
  turn through the same `stopChat` the composer's Stop uses, so the tool reports the question as
  unanswered and the next turn still sees it, and the prompt is cleared locally too (it must not
  wait for a `done` event that may never arrive). A free-text answer is **input-only**: no Send
  button beside the field; Enter submits, Esc closes an optional field or skips a text-only
  question. Multi-select rows use a filled-square checkbox (`.chat-check`) and selected rows carry a
  soft accent tint without a left accent bar; the confirm/skip/free-text labels come from the
  model (`submitLabel` / `skipLabel` / `customLabel`, defaults `Submit` / `Skip` / `Type your own
  answer`). Permission prompts are unchanged — Deny already covers them. Pinned by
  `tests/e2e/prompt.spec.ts` and `tests/e2e/chat-lane.spec.ts`.
- Feed items are updated **copy-on-write**; never mutate in place, or `memo()` stops working.
- Images travel as data URLs inside `ImageAttachment`; only `image/*` is accepted.
- **The queued-messages card lives in the composer, not the transcript.** `.chat-queue` sits directly
  above the input card inside `.chat-composer` — a header (`Queued Messages` + count +
  `Sends after agent finishes working`, caret toggles the list) and one `.chat-queue-row` per message
  with three always-present actions at 0.55 opacity (full on hover/focus): **send now** (arrow →
  `window.api.sendQueuedNow`, aborts the running turn so the message starts immediately), **edit**
  (pencil → `window.api.removeQueued` takes the message out of the queue and `setDraft` loads its
  text and attachments into the composer as a normal draft; pressing Enter/Send sends it again, and
  while a turn is still running that puts it back in the queue card — if the turn ended meanwhile it
  starts a new turn) and **remove** (trash → `window.api.removeQueued`). Alt+Enter in the field is
  the keyboard path to send-now for the head of the queue. The queue only owns that card: the user row
  in the feed comes from main's `user-message` echo when the message is actually persisted (a drained
  turn and a steered message both emit it), and the echo replaces the optimistic `u-…` row — the renderer
  never synthesizes a second row from a `queue-updated` diff, which used to draw the same send twice when
  the panel's `running` flag and main's disagreed.
- **Chat media from the agent.** Assistant replies are split by `splitChatMedia` (`chatMediaBlocks.ts`)
  into markdown and media blocks: markdown image syntax `![alt](src)` (images and videos), markdown
  links to video files, and `<img>`/`<video>` tags. Local paths resolve against the session cwd,
  `file://` is unwrapped, and `https?://`/`data:` URLs pass through; media syntax inside fenced or
  inline code is left as text. Images render clickable into the shared `ImageLightbox`
  (`.chat-media-img`), videos as a `<video controls>` player (`.chat-media-video`), and a failed load
  falls back to a muted filename chip. Local files stream through the `meow-media://media/<encoded path>`
  custom protocol (main: `media-protocol.ts`, 206 range responses for video seeking, `no-store` so a
  rewritten file reloads); the renderer CSP allows `meow-media:`, `https:`, `http:`, `blob:` and `data:`
  in `img-src` and `media-src`. A tool-call cluster whose steps touched image files
  (`read`/`edit`/`write`/`apply-patch`) or returned images shows up to four 2rem thumbnails at the right edge of its
  summary line (`.tool-cluster-thumbs`); clicking one opens the lightbox without toggling the cluster, and
  hovering one opens a portaled `BaseDropdown` preview (`.cluster-thumbs-menu`) showing only that
  hovered image, with a caption naming it and its `{index} of {total}` position among every image
  the steps touched (clicking the preview opens the lightbox too).
  An open `ToolCallCard` shows the images its call returned (`.tool-call-images`), also in the sub-agent
  pane; a deleted file reads `Image no longer available`.
  The system prompt's identity section (`CHAT_MEDIA_NOTE` in `src/main/agent/prompt.ts`) tells the
  model to reference local images/videos with markdown image syntax.
- **Math is `$$…$$` only.** `marked-katex-extension` runs in its non-standard mode, where ANY
  `$…$` pair is a formula; two prices in one sentence (`… $10 … $10`) therefore rendered as an
  italic KaTeX run with the words jammed together — and KaTeX logged `unicodeTextInMathMode`
  warnings for the Vietnamese diacritics. `markdownMath.ts` (`escapeSingleDollars`) escapes every
  lone `$` outside code before parsing, so prices stay prose and only explicit `$$` delimiters reach
  KaTeX (block and inline). Code fences, inline code spans and an existing `\$` are untouched.
- **Tool-call clustering.** Every `tool` item renders inside a `.tool-cluster` group at render time
  (see `ToolCluster.tsx`) — even a lone tool call gets a 1-tool cluster. The cluster is a single
  collapsed summary line (`Read 2 files, ran a command  +12 −3 ›`), not a card, so a long run of tool
  calls costs one line of feed until the user opens it.
  Assistant text with actual content (or images) breaks the run and stays its own bubble. A
  reasoning-only assistant message (thinking between tool calls, no text) does **not** break it: it
  joins the cluster as a `thought` step (dim `thought` badge, italic first-line preview, full text on
  open), so a think → tool → think loop reads as one line instead of alternating rows. Every row of
  the opened list shares one optical type size — mono text (badge, command, `+N −M`, `10/11`) at
  `--fs-mono-scale`, UI text (the thought preview, `running…`, `· N failed`) at `--fs-md` — and one
  fixed line box (`line-height` in `rem`, not a ratio of the row font), so a thought row is exactly as
  tall as a tool row and the list never alternates between a small and a large line. Thoughts that
  never meet a tool stay ordinary bubbles. While the cluster is the newest row of a running turn and
  no tool is pending, its line reads `Thinking…` with the spinner. A step's deltas are pinned to the bubble that step opened
  (`stepBubbleIdRef`), and a `tool-start` flushes the pending rAF buffer before appending its row —
  a step streams reasoning, announces a tool call, then keeps streaming, so without both the tool row
  lands mid-thought and the rest of the SAME thought opens a second bubble after it (one thought
  reading as two, the second one cut). A loose thinking note (a thought that never meets a tool)
  is **chrome-less, like a tool-cluster header**: no box, no fill, no left rule — just a `Thought`
  label, a mono word count, and a trailing caret, so it reads as the same pattern as the
  `Ran a command` line instead of a third row style. The count is words, not tokens — the renderer
  has no tokenizer, and a guessed `≈N tokens` would contradict the real number in the context
  readout. It stays visible when the note opens (a header that reflows on toggle reads as a
  glitch). Empty assistant messages (no text / reasoning / images)
  are dropped entirely from the rendered feed — the agent's loop persists these between tool
  batches (`if (textBuffer || calls.length > 0 || reasoningBuffer)` in
  `src/main/agent/loop.ts`), and without that drop the stored transcript would scatter otherwise-
  consecutive tools across 1-tool clusters on reload. `FeedMessage` already drops them at render,
  so the visible result matches a fresh live session. `content-visibility: auto` is preserved on
  each inner `.tool-call` — clustering changes layout only, not the perf budget.
- **Steps inside a cluster stay collapsed by default** — `ToolCluster` passes `collapseWhileRunning`
  to every inner `ToolCallCard`, so even a `pending` step renders closed. The cluster line
  already names the running step (`Running npm test… 2/3`); a long run of steps that each pop open
  would scatter the feed and defeat the cluster. The user can still click any step to peek.
  A `pending → done` transition re-keys the card so it closes even if the user had clicked it open
  during the run.
- **A finished background shell is a row, not a sentence.** When a `bash` run in the background exits,
  the agent appends an assistant message whose text is the model-facing
  ``[background bash <id>] `<command>` exited (code N). Read its output with bash_output({ id: "<id>" }).``
  — but the message also carries a `notice` (`{ kind: 'background-shell', shellId, command, exitCode }`),
  and the feed renders `BackgroundShellCard` from it instead of the text: one chrome-less line with the
  status mark (✓ exit 0 / ✗ non-zero / ■ stopped), a `Background command` label, the command with
  `stripCdPrefix`, and the exit code (the Bento themes draw it as a neutral card, with the status color on the
  icon and the exit code only). Opening it shows the full command and the shell's own output read through
  `backgroundProcSubscribe` (only while open; the store keeps an exited shell's buffer for a few minutes,
  after which the row says the output is no longer available) plus `Copy output` and `Open in tasks`.
  The notice travels on `ChatMessage` (`toFeedItem` copies it), so a reload reproduces the row, and main
  pushes a live `message-appended` event so it also appears without one.

### Settings (`components/settings/`)

Full-screen tabbed overlay editing `MeowSettings`; it opens on **Providers**. Loads with
`getSettings()`, edits a **draft** through `patch()`, and writes only on Save via
`saveSettings(settings)` (which returns the normalized settings).

| Tab | Edits |
|---|---|
| `ProvidersTab` | Master–detail. Left: connected providers and "Add provider". Right: the selected one, edited in place — API key, address, type, **Test connection**, a Save / Discard bar only while something changed, the model list (sync, add by name, remove, **Accepts images** switch: catalog value unless the user changed it), Set Default and Disconnect (asks inline). Adding happens in the same place in two steps: service, then key |
| `PermissionsTab` | Per-tool allow / ask / deny; the gated browser tools (`browser_evaluate`, `browser_click`, `browser_type`, `browser_select`) have their own rows shown as Ask until chosen, and Allow on `browser_*` writes their explicit allows too |
| `McpTab` | MCP server configs + connection status |
| `BrowserTab` | Default browser backend, site approval, clear browsing data; Chrome extension status, install steps and trusted extensions |
| `ContextTab` | Basic: max steps (empty = unlimited), auto-compact, MCP output max tokens. Advanced (collapsible): buffer / keepTokens / tailTurns / toolOutputMaxChars / maxBytes / maxLines + Notifications. **Empty optional fields mean auto**, and the placeholder shows the auto value for the active agent |
| `ComputerTab` | Windows only. Computer use on/off (a dialog states the risks before it turns on), whether the helper works, whether to work with the user's mouse and keyboard (`mode`), minimizing other apps (`hideOtherApps`), the drawing over the window in use (`showPointer`), denied apps picked from the installed ones |
| `CommandsTab` | Slash-command editor ("+ Add command" in the header) |
| `UpdatesTab` | Update channel, check, install |
| `ExternalTab` | External delegation enable, status, config file / CLI paths, copy token (to clipboard, via main) / regenerate token with a confirmation notice, install Claude skill |
| `RemoteTab` | Remote control: link steps (address, code, account confirmation), linked account and connection, shared sessions of all projects, stop sharing all, unlink with a confirmation |
| `CliAgentsTab` | Antigravity CLI readiness page, nothing to configure: install + version check on open, *Check again*, *Run test* (one short prompt that proves the sign-in works), install command when `agy` is missing |
| `PersonalizeTab` | Color theme (the Bento pair as two large preview cards, the other eleven in a grid), font-size presets and the interface language (English / Tiếng Việt); the language pick applies immediately and persists through the debounced save |

| `Modal.tsx` | Reusable modal shell (built on `BaseModal`) |

Adding a setting touches three places: `MeowSettings` in `src/shared/types.ts`, the normalize path in
`src/main/agent/config.ts`, and the tab here.

### Git tab (`components/git/`)

`GitPanel.tsx` is the body of the **Git** pane tab (a singleton `{ kind: 'git' }` per session; the pane's `+`
menu, the sidebar project menu's **Git** item and the branch chip under the composer open it — the last two also
activate the project and use its remembered session's pane, or the draft pane). It is **read-only**: no
staging, commit, branch switching, compare or blame. It has no header of its own: the Changes / History
toggle, a read-only branch chip and Refresh are portaled into the pane toolbar. The toggle is two text
tabs where the active one is a filled `--bg-active` pill with the shared radius (a boxed `btn` pair
read as two extra controls next to the chip); the branch chip is a mono pill. The panel polls
`gitGetStatusDetail` every 2.5s and reloads the
log only when the status signature (branch, upstream, ahead/behind, changed files) moves — a commit
made by the agent or in a terminal appears on its own, and an unchanged poll never collapses an open
diff or commit. The chip carries the sync state parsed from the status header:
`↑N` (commits not pushed), `↓N` (commits behind the upstream) and a cloud-off icon when the branch has
no upstream, with the full sentence (upstream name, counts, or "not published") in its tooltip.

- `GitChangesView.tsx` — a master-detail working tree: a diff pane on the left and the changed
  files on the right (`Staged` above `Changes`, each group a sticky header with a count pill). The
  list's inset sits on an inner `.git-side-list` wrapper rather than the scroll container, so the
  sticky group headers pin flush to the card's top edge with no gap for scrolling rows to show
  through. With no file selected the diff pane shows a centred prompt (a `Diff` glyph tile, title
  and hint), which fills the pane in the Bento skins. The
  left pane's header names the comparison (`branch → working tree`), repeats the selected file and
  its `+N −N`. The toggle that hides the file list sits in the pane toolbar, next to Refresh
  (`GitPanel` owns `listOpen`; shown on Changes while there are changes). The file column
  drags from its left edge like the Files sidebar (180px column / 240px diff minimums, double-click
  resets) and remembers the width in `localStorage` (`meow.pane.gitChangesWidth`). Rows are
  `status badge + file-type icon + name + dimmed directory + +N −N` (the badge is a small hairline
  square holding `M`/`A`/`D`/`R`/`?` in its status colour; the counts come from the status call's
  `--numstat` side maps, so untracked files — which have no diff — show the badge only). Selecting a
  row fetches `gitGetDiff(projectPath, path, staged)` into the diff pane; selecting it again clears
  the pane. A file with staged and unstaged edits appears in both groups and each row shows its own
  side; an untracked file has no index side, so it renders as a whole-file addition. Untracked files
  are listed one row per file (the status call asks for `--untracked-files=all`), and
  `splitChangePath` keeps a trailing slash on the directory part so a collapsed `dir/` entry never
  renders as a file whose name is the whole path.
- `GitHistoryView.tsx` — a filter field and a flat commit list (subject, short sha, author, relative
  time, `Load more` in pages of 50). A commit the upstream does not have ends its row with a yellow
  circled up-arrow (`getCommits` marks it from `git rev-list @{upstream}..HEAD`). A click fetches
  `gitGetCommitDiff` and expands the commit's message and changed files (`+/−` counts); clicking a
  file swaps that list for the file's diff with a back row. In the Bento skins (`usePaneStripInline`)
  the list is split into one card per local day (`commit-groups.ts`: `groupCommitsByDay`, `daysAgo`),
  each row led by the author's initial on a stable tint (`authorTone`), and an open commit becomes a
  raised block with its sha, date and totals.
- `GitDiffView.tsx` + `parseDiff.ts` — unified-diff parser and the compact hunk renderer (add/del
  tints come from `--git-diff-add` / `--git-diff-del`). Hunks longer than 24 lines start folded
  behind `Show N more lines`, and the unchanged stretch between two hunks is named with a
  `N unmodified lines` bar instead of silently jumping the line numbers.

## 9.5 Styling

`src/renderer/src/styles.css` — one file, CSS variables only.

- Root font size 13px; sizes `--fs-xs` 10px … `--fs-lg` 16px. `--fs-chat` (14.3px) is the
  transcript/composer size, one step above `--fs-md` so the conversation reads larger than the chrome
  around it (sidebar rows, tool headers and other labels stay on `--fs-md` and below); every theme's
  `.chat-text` and `.chat-input-field` consume it.
- `--fs-mono-scale` (0.9) compensates for the mono face reading ~10% larger than the UI face at
  equal px (taller x-height/cap height). Mono that shares a row with UI text multiplies its size by
  it — e.g. `.tool-call-summary` (the tool-call args line) is
  `calc(var(--fs-md) * var(--fs-mono-scale))` so it sits optically level with the thought/prose text
  around it. Pure code surfaces (outputs, diffs, logs) keep their own `--fs-*` size.
- **No left accent bars on cards.** Status never rides on a coloured `border-left` or an inset left
  `box-shadow`: a card's edge stays the same `--hairline` in every state and the state reads from the
  dot, the chip, the icon or a surface tint (the Tasks panel cards are the reference). Do not reintroduce
  the pattern when building or restyling a card list; the older surfaces that still carry one
  (`.tool-call.status-*`, `.chat-error-card`, `.command-item.selected`) are grandfathered,
  not a template.
- Two hairline weights: `--hairline` (the default 1px edge — card borders, separators) and
  `--hairline-strong` (one step up, for rules that must read as a *deliberate* edge:
  `.theme-card-btn:hover`). A border drawn with an
  undefined token silently computes to `0px`, so a rule that "doesn't show up" is usually a missing
  variable rather than a specificity problem.
- Fonts: `--font-ui` (Segoe UI Variable / system-ui) for all UI text (including tool call headers, chat feed metadata, subagent status badges, prompt option marks, and context popover counts), reserving `--font-mono`
  (JetBrains Mono / Nerd Font) exclusively for code, scripts, outputs, logs, and diffs. `--font-display` aliases
  `--font-ui`: the display fonts were never loaded via `@font-face` (CSP is `'self'` only) and
  silently fell back to mono, which made uppercase labels look like terminal output.
- Spacing on a 4px scale; controls use Tailwind default sizes.
- Radii: `--radius-xs` 3px (`.icon-btn` — the sidebar `+`/`...` and the session title `...` — and the chat context readout), `--radius-sm` 4px, `--radius` 6px (the global
  `*` default), `--radius-lg` 8px.
- Menus share one metric set (tokens in `:root`, px at the 12px CSS root): `--menu-radius` 8px
  (container corner), `--menu-pad` 4px (container padding), `--menu-item-h` 24px,
  `--menu-item-pad-x` 8px, `--menu-icon` 16px, and `--menu-fs` = `--fs-md` — menu rows read at
  body size (the 24px row still leaves room around a 12px face). Rows are
  **contiguous** (`gap: 0`) and each is `min-height: 24px` with `padding: 0 8px`. `.menu-sep` is an inset hairline between groups; `.menu-head` is a muted
  non-interactive context row (it ellipsizes, `min-width: 0`, so a long project path never stretches
  the menu). Every menu container is 12rem wide with an 18rem ceiling (`min-width` / `max-width`):
  the rows are label-only, so the width follows the longest label instead of the trigger. A floating menu paints `--bg-menu` — a surface that sits above
  `--bg`/`--bg-chat` in both themes — separates from the page with `--shadow-3`, and draws one faint
  rim: `border: 1px solid var(--menu-border)`, a token a step *below* `--hairline` (white 6% dark /
  black 7% light). The rim is there to give the menu edge definition against whatever it floats over,
  never to read as an outline; `--hairline` was too dark for that job.
- **Selector triggers** carry one shared caret, `.dropdown-caret` (`ChevronDown` of `components/icons.ts`, 14px), which
  rotates 180° while its menu is open. Rotation is driven purely by the trigger's
  `[aria-expanded="true"]`, so any new select trigger gets it by setting that attribute (`Dropdown.tsx`
  sets it; `ModelPicker` and `GitBranchSwitcher` set it on their own buttons).
- **Menus anchor to the trigger's edge by default (`BaseDropdown.tsx`) with auto-flip and auto max-height overflow scrolling**. The sidebar rows and the composer's right-hand pickers hug their
  container's right edge, so right-aligning keeps the menu inside it. A trigger at the container's
  *left* edge (the composer's "+" add menu, and the model picker in the card's bottom bar) must align
  the menu's **left** edge instead: right-aligning there pushed the 158px menu 134px outside the
  composer card, over the transcript.
- **A menu that can overflow the pane must be portaled, not absolutely positioned.** `.pane` is
  `overflow: hidden`, so an in-flow menu is cut at the pane's edge — the model picker's 25rem menu
  anchored to a trigger near the card's left edge was sliced off at the sidebar. `ModelPicker` now
  goes through `BaseDropdown` (portal to `document.body`, `position: fixed`, `z-index: 9999`, left
  clamped to the viewport) and `.model-menu` carries only metrics — no `position`/`z-index` of its
  own. Pinned by the "model menu is portaled" case in `tests/e2e/composer.spec.ts`.
- **A selected selector row** is `background: var(--bg-active)` + accent label + a trailing tick, never a
  left accent bar. Rows are `[.menu-item-label][.menu-item-check]`: the label grows and ellipsizes, the
  check column is a fixed `var(--menu-icon)` (16px) and is rendered on **every** row (empty when
  unselected) so labels do not shift when selection moves. The slash-command palette
  (`.command-item.selected`) and the settings nav (`.settings-nav-item`) are not selectors and still use
  the left-bar idiom.
- **Menus are label-only; the trailing check is the only graphic.** No menu row carries a leading
  icon: it cost a 16px column plus the gap in every popup, and the labels read on their own. Groups
  are separated with `.menu-sep` where a menu has more than one (the session row menu is a single
  group, so it carries none). The pickers (mode, variant, model, git branch) add the fixed-width
  `.menu-item-check` column, rendered on every row so labels never shift. `.command-item` is excluded
  from the family — it stacks a name + description and would clip at the 24px row.
- **The chat context readout is a button that opens the context panel.** `ContextFooter`'s ring sits at the
  right end of the composer footer, after the project + branch group. It is a
  1.75rem (23px at the 13px root) box with `--radius-xs`, transparent at rest and `--bg-hover` while
  hovered or open (`aria-expanded`), holding a 14px SVG with a 2.5px stroke. It shares the `.icon-btn`
  *look* but not its class; the click opens a 20rem panel through `BaseDropdown` (`placement="top-end"`,
  portaled to `<body>`), so the breakdown can be tall without being clipped by the composer or the pane.
  The panel opens with the three summary rows (`context` / `tokens` / `cost`, `white-space: nowrap`) and
  then the **breakdown**: a stacked `.context-bar` (one segment per bucket, plus free space) over one row
  per bucket — `System prompt`, `Instructions`, `Memory`, `Memory index`, `Skills`, `Mode`, `Tools`,
  `MCP tools`, `Messages`, `Free space` — each with its token count and share of the window. Rows are
  totals only, with no drill-down: per-tool and per-file detail was removed on request. The numbers are
  estimates (`estimateTokens`, 3.5 chars/token, the compaction measure) while the header count is the
  provider-reported usage; the bar is scaled so the estimated buckets fill exactly the used span and
  free space closes it at the window limit. Colours come from the
  `--ctx-system` / `--ctx-tools` / `--ctx-mcp` / `--ctx-messages` / `--ctx-free` tokens (dark + light).
  The panel refreshes when it opens, so the breakdown reflects the transcript as it is now.
- **Attachments read the same before and after sending.** One chip shape: a badge (the image, or the
  typed `FileIcon` on `--bg-code`), the file name at `--fs-base` in `--text`, and a mono meta line
  (`XLSX · 42 KB`, `--fs-xs`, `--text-faint`) so the chip says what the file *is* without opening it.
  The composer's `.chat-attachment` (with a round remove button) and the sent bubble's
  `.chat-msg-file` share those parts; both cap at 20rem and ellipsize the name.
- **The composer is one card, so its controls live in a bar, not in a toolbar row beside the field.**
  `.chat-input` is a column: edit banner, chips, the field, then `.chat-input-bar` (add menu, model
  picker and effort variant on the left; `ModePicker` and the round send/stop button on the right).
  The mascot is positioned against the card's top border rather than laid out
  in that column, so the send button stays the card's trailing element. The field's `max-height` is
  `calc(8 * 1.5rem + 0.916667rem)` — 8 line boxes plus the field's own vertical padding — so the
  8-line cap stays exactly the field box at any root font size. The bar-scoped picker overrides keep
  the triggers quiet inside the card (smaller type, no pill background at rest), while the selected
  value itself (`.model-label`, `.variant-label`, `.mode-label`) is white and semibold so the
  committed state reads above the chrome. The footer under the card carries project + branch on the
  left (white and semibold) and the context ring on the right.
- **The composer mascot is decoration with a mood, not a control.** `MeowPet.tsx` renders the logo's
  cat head at 36px in the **Calico** colourway — cream body,
  charcoal patch over the left ear, orange patch over the right, round blue eyes and an
  orange-brown mouth, not the logo's black coat or cursor pupils — perched on the input card's top border 7.5rem in from
  the right edge (`.meow-pet--edge`: absolute, `bottom: calc(100% - 0.166667rem)`, so the feet land on
  the hairline and the shadow falls on the card). The horizontal inset is load-bearing: the
  queued-messages card sits right above the input card, and its send-now / edit / remove block is
  ~6.2rem wide at the row's trailing edge — a pet anywhere over that block swallowed the clicks
  (`composer.spec.ts` failed on `.chat-queue-action.edit`). At 7.5rem the pet clears every control and
  only ever covers the tail of a long queued message, which is text, not a target. Every colour is a
  custom property on `.meow-pet` (`--meow-shell-1..3`, `--meow-rim`, `--meow-eye`,
  `--meow-mouth`, `--meow-patch-dark`, `--meow-patch-warm`, `--meow-foot`), so another colourway is a one-block change
  and the light theme can override the rim without touching the SVG. It is `aria-hidden`,
  never focusable, and has no hit area outside its own 36px box. Nine moods, driven by `ChatPanel`
  and by the pet's own idle clock: `idle` at rest; `look` on hover; `think` while a turn is running
  but has not produced its first token, `type` once it streams (the panel flips a `turnOutput` flag
  once per turn, not per delta); `sleep` after 45 s with no activity — typing, hovering, clicking or a
  new turn wakes it; `happy` when a turn finishes or the pet is clicked (hearts burst); `notify` when a
  permission/question prompt arrives, or when a turn lands while the window is in the background;
  `error` when a turn fails (shake + red halo); `drag` while the pointer is down (squashed, and a press
  that slides away is not a click). A user Stop is not an outcome and leaves the mood alone. One-shots
  revert to the resting mood, so the pet cannot get stuck celebrating. `walk` / `run` from the design
  mockup are the only ones left out — a small pet on a border has nowhere to walk. It costs no layout:
  it is absolutely positioned, so the card's height is unchanged; it hangs 34px above the border, and
  the composer's top padding plus the feed's bottom padding absorb most of that.

- **The chat surfaces share one centered lane (`--chat-lane-w`, 64rem = 768px).** Transcript (the todo card
  and prompt popup included — they are the feed's last rows), input card and composer footer all sit on the same
  centered column, ChatGPT/Claude style. The width lives in the token; the side inset is derived once on `.chat-panel` as
  `--chat-inset: max(1.166667rem, calc((100% - var(--chat-lane-w)) / 2))` — the `max()` makes the base
  14px padding win on a pane narrower than the lane, so the lane shrinks with the pane. The composer
  spans the full width and takes the inset as padding / margin (its background and border
  still reach the panel edge). **The feed is the exception**: it also spans the full panel so its
  scrollbar stays on the panel edge (never pulled inside the lane), and it reserves the scrollbar gutter
  on both sides (`scrollbar-gutter: stable both-edges`, size from `--scrollbar-w`) while taking
  `calc(var(--chat-inset) - var(--scrollbar-w))` as its own padding. Without that compensation the
  transcript rows end a scrollbar width short of the input card, because the inset is measured from the
  border box, which includes the gutter; `both-edges` (not one-sided `stable`) is what keeps the lane
  centered rather than shifted left by the gutter. Pinned by `tests/e2e/chat-lane.spec.ts`.
- **The jump-to-end button floats above the feed on its own token, `--bg-elevated`.** It has to be
  *brighter* than the feed in **both** themes, which no existing surface token provides: `--bg-raised`
  is the card grey, and `--bg-active` means "selected", so it goes *darker* toward the light theme
  (`#e8e8e8` → `#d4d4d4`) — hard-coding it left the button a dark grey chip on the white feed. Dark:
  `#383842` at rest / `#484854` on hover; light: `#f7f7f7` / `#ffffff`. Its label follows the theme via
  `--text-strong`, never a literal `#fff`: white text over the white light-theme hover made the label
  disappear on hover.
- Numeric displays use tabular-nums.
- UI labels are English.

### The `border-radius` trap

Radii come from the theme tokens (`--radius*`, `--menu-radius`), and each skin sets
its own values. Never hard-code a radius on a control: use
`var(--radius-sm)` / `var(--radius)` and let the skin decide, and reserve `border-radius: 0` for a
surface that must stay flush (a full-bleed row, the pane's tab strip). A blanket
`.git-panel * { border-radius: 0 }` used to square the Git pane; it hid the skin's rounding and had to
be re-opened control by control, so the pane now reads the tokens like every other panel.

**Icon-only buttons.** `.icon-btn` (fixed 24 × 24, `--radius-xs`) is the one class for every
icon-only button — the sidebar's project `+` / `...` and session-row `...` (`Sidebar.tsx`) and the
session title's `...` (`SessionTitle.tsx`). Its geometry must live on that class: composing `.btn small`
and overriding the padding from a container rule does not work — `.project-actions .btn` and
`.btn.small` are both `(0,2,0)`, so source order decides, and the override lost. The sidebar buttons
render 34 × 25 with the `.btn` 6px radius until `.icon-btn` replaced them, and the old pane header
button measured 31 × 21 with the same 6px radius for the same reason.

**CRLF note:** `styles.css` and the test files use CRLF line endings, which can make exact-match
string edits fail. Edit them with a script (e.g. python) if the edit tool cannot match.

## 9.6 Theming

- Six themes live in `styles.css` as full blocks on `<html>`; `:root` is the default and the other
  five are attribute blocks. `theme.ts` owns the list (`THEME_OPTIONS`: id, label, description, kind,
  preview swatches), so the settings cards and the sidebar menu cannot drift.
  - **`dark`** (default) mirrors VS Code's **One Dark Pro Darker** (Atom One Dark): `#1e2227`
    chrome (`--bg`, `--bg-panel`, `--bg-sidebar`, `--bg-tab-inactive`) around a `#23272e` work area
    (`--bg-chat` — the chat, the panes and the title bar, plus `--terminal-bg`), with cards and floating
    menus a step above it (`--bg-raised`, `--bg-menu`: `#2c313a`), `--bg-hover` `#323842`, `--bg-active`
    `#3a4150`, `--bg-code` `#1d1f23`, `#bec5d2` text (`--text`/`--chat-text`; `--text-strong` `#e6e9ef`, `--text-dim` `#b0b8c6`, `--text-faint` `#9198a3` — one step lighter than Atom One Dark so body text does not read as dim). The accent is One Dark's blue: `--accent`
    (`#4d78cc`) is the fill under the user bubble and primary buttons, `--accent-hover`
    (`#3f66b0`) its hover/pressed fill and `--accent-strong` (`#61afef`) the link/edge blue. Semantic
    hues follow One Dark's syntax palette (green `#98c379`, yellow `#e5c07b`, orange `#d19a66`, red
    `#e06c75`).
  - **`light`** — the VSCode Light+ palette.
  - **`macos`** — *Sequoia*: macOS material. The sidebar and the title-bar brand are a
    translucent fill over a soft wallpaper (`backdrop-filter`); the title bar therefore leaves the
    brand column transparent (a hard-stop gradient paints `--bg-chat` from the brand's right edge on,
    `--title-brand-w` mirroring the sidebar width) so the brand composites over the same wallpaper as
    the sidebar instead of over the chat surface, which read as two different tones. The content is a plain white canvas,
    cards are 12px with a hairline (the feed cards sit flat — a soft shadow on white reads as a
    smudge — and only the composer floats), the title bar keeps the skin's 1px `--hairline` rule
    under it (without it the bar melts into the transcript and the tab strip floats over the
    feed), pane tabs keep the app's shape with the skin's 8px radius, the user bubble is the
    system-blue gradient and the composer is a 17px card with a 4px blue focus ring. Accent fills
    use `#0068d9` (not `#007aff`) so white ink clears
    the 4.3 contrast guard; links use `#0066cc`. Inline formats are deliberately loud: inline code
    sits on a stronger well (`--inline-code-bg`, 22% / 14%) in the theme's own code ink
    (`--code-text`: `#b3140f` light, `#ff9585` dark, ≥4.5:1 on that well), a path inside code
    becomes a blue chip (`--accent-dim` + `--accent-hover` ink) with no underline, and links are
    underlined with `text-underline-offset: 0.2rem` in `--accent-hover` so the line clears the
    descenders. The well is reset inside `pre` — an inline background splits into one rounded band
    per line, so a fenced block must stay a single panel as it is in One Dark.
  - **`macos-dark`** — *Sequoia Dark*: the same rules over dark tokens (window `#141416`, canvas
    `#1e1e20`, cards `#2c2c2e`, accent `#0077e6`, links `#0a84ff`). Both ids share one set of
    structural rules through the `[data-theme^="macos"]` prefix selector.
  - **`bento-light`** / **`bento-dark`** — *Bento Light* / *Bento Dark*: large rounded cards on a canvas with
    **no borders**; regions, components and text are told apart by background and ink only. Shared through
    the `[data-theme^="bento"]` prefix, at the end of `styles.css`. Status colours are tint/ink pairs
    (`--tint-*` / `--ink-*`), UI text is Inter, code is JetBrains Mono (both bundled), and an
    open pane is one `--bg-pane` card **below** the title bar: its tab strip is inside it
    (`usePaneStripInline`), the title bar keeps only the pane toggle. In a narrow pane the Git tab stacks
    the file list (at most 40% of the height, scrolling) over the diff. No field
    draws a focus ring or outline: focus lightens the whole field (`--field-focus`, `--field-focus-pane`).
    The palettes are white, black and cool near-neutral grays with one deep blue: light is white cards on
    `#eceef2` with accent `#1d56d0`, dark is black with cards from `#15171c` and accent `#2b69ec`. There is no
    violet; `--tint-violet` / `--ink-violet` keep their names but hold gray. The accent always carries white ink
    (`--on-accent`); blue text uses `--tone-blue`. The accent fill is kept for the primary action; a selected
    row is `--accent-dim` with `--accent-strong` text, the active segment is an ink pill (`--seg`, `--on-seg`),
    the body paints a soft blue `--glow` over the canvas and the welcome hero uses the `--brand` gradient. The
    composer's stop button is solid red with a white square (`--stop`, `--stop-hover`), and the
    send/stop circle matches the 2.416667rem height of the composer row's pickers; the todo card's
    item pills are separated by a 0.25rem gap. Each hue has four tokens: `--tint-*` (fill of
    a small control) with `--ink-*` on it, `--tone-*` (the hue as text on a neutral surface) and `--wash-*` (fill of
    a large area: prompt cards, diff rows). In dark, surfaces are neutral blacks and grays only (the pane is a
    lighter gray), colored fills are vivid with white ink (amber keeps dark ink), and washes are neutral. Menu rows are
    rounded and separated by a small gap. On/off settings use `common/Switch.tsx`; checkboxes are filled rounded
    squares. Green, red and amber mean status only,
    and the permission buttons follow them: green allow, gray always, red deny (`--act-green`, `--gray-soft`,
    `--act-red`). Resize handles sit in the middle of the gap between two cards. Model replies (`.chat-md`)
    keep the classic document look with small radii and hairlines (`--border-doc`). Dialog close buttons are
    circles concentric with the dialog corner. The Windows caption overlay is transparent for both ids (`src/main/window-chrome.ts`), so the
    renderer's colour shows through. The draft session's `SessionWelcome` screen is only shown here.
- Icons come from `components/icons.ts`, Meow's own set, in every theme: 24 grid, solid shapes
  with cut-outs and no outline; the few line marks (chevrons, plus, check, search) use the 1.75 weight of
  `.lucide` in `styles.css`. Do not import
  `lucide-react` anywhere else.
- Skins are still one `data-theme` flip: the structural rules are scoped
  `[data-theme^="macos"] .session-row { … }` and sit next to the token block, so no component knows
  about them. Radius tokens (`--radius*`, `--menu-radius`), `--font-ui`/`--font-display` and
  `--shadow-*` do most of the work; the per-skin rules restyle tabs, the composer, cards and the
  title bar.
- `--on-accent` is the ink painted on an `--accent` fill (primary buttons, the user bubble, the
  send-line gutter). It is white in every current theme, but a bright accent could not
  carry white text. Never hardcode
  `#fff` on an accent fill, and restate `:disabled`/`:hover` for the send button when a skin changes
  it (the base rules come later in the file).
- The choice persists in `localStorage` under `meow.theme`. Two pickers read `THEME_OPTIONS`: the
  Settings → Personalize cards and the Sidebar footer's `Theme` dropdown (selector rows with check
  marks). The footer's other button opens Settings directly; Providers and Check update are reachable
  there (Settings opens on the Providers tab, and the Updates tab checks for updates).
- An unknown stored id (including the removed `terminal`, `paper`, `glass`, `sticker`, `cobalt` and
  `kuromi-*` skins) falls back to `dark`.
- `applyTheme(theme?)` sets `data-theme` **and** calls `window.api.setTitleBarTheme(resolved)` so the
  Windows `titleBarOverlay` min/max/close buttons follow the app theme (without this they stay dark
  in light mode). The bar itself paints `var(--bg-chat)` — the same surface as that overlay strip (see [11.5](11-conventions-and-pitfalls.md) for the subpixel seam behind this).
- `watchTheme()` listens for `storage` events, which fire across same-origin windows, so a theme
  change made elsewhere is applied without a reload.
- `window-chrome.ts`'s `TITLE_BAR_COLORS` has one entry per theme (it must equal that theme's
  `--bg-chat`); `window-chrome.test.ts` iterates them. Shiki uses `light-plus` for `light` / `macos` /
  `bento-light` and `dark-plus` for the dark themes (`highlight.ts`). `theme-tokens.test.ts` asserts every theme
  defines every token and that text/ink contrast stays readable.
- App-wide font size persists in `localStorage` under `meow.fontSize` (default 13, range 8–40px,
  integer). `applyFontSize()` in `font.ts` sets `font-size` on `<html>`/`<body>`; `watchFontSize()`
  re-applies on `storage` events across same-origin windows. The control lives in the
  Settings → Personalize tab. `watchWheelZoom()` (attached once in `main.tsx`) binds Ctrl/Cmd +
  mouse wheel to the same size: each wheel notch steps the base size by 1px within the same clamps
  (a 50px accumulated delta counts as one notch, so mouse notches step once and smooth trackpads
  do not run away), calls `setFontSize()` (persisting it and announcing `FONT_SIZE_EVENT`, which
  keeps an open Settings → Personalize tab in sync), and uses a capture-phase non-passive listener
  that `preventDefault`/`stopPropagation`s so the gesture neither page-zooms nor scrolls the chat
  feed or a terminal. The image lightbox is exempt: Ctrl+wheel stays its own pinch zoom.

## 9.7 Localization (i18n)

The interface ships in **English** and **Tiếng Việt**. `src/renderer/src/i18n/index.ts` is the whole
runtime: `t(key, params?)` and the `useT()` hook; the Vietnamese dictionary lives in
`src/renderer/src/i18n/vi/`.

- **English is the source language — the key is the text.** `t('Settings')` renders `Settings` in
  English and the dictionary value in Vietnamese, so an untranslated key still renders readable
  English and a partial dictionary never breaks a screen. Do not invent symbolic keys.
- **`useT()` subscribes.** A component that renders text calls `const t = useT()` once; a language
  switch re-renders every subscriber. Pure helpers outside components import `t` instead of the hook.
- **Interpolation is `{name}`** — `t('{n} files', { n })`. Never concatenate translated fragments
  into a sentence; when a sentence contains inline markup, translate it whole with `useRichT()` from
  `i18n/rich.ts` and pass the elements as placeholders (`rich('Click {action} below.', { action: <strong>…</strong> })`).
- **One fragment per surface** (`settings`, `settings-tabs`, `mcp-providers`, `shell`, `chat`,
  `chat-cards`, `common`, `browser`), merged in `vi/index.ts`, so two surfaces never edit the same
  file. `tests/unit/i18n.test.ts` fails on an empty value, a mismatched `{placeholder}` or the same
  key defined twice with different text.
- **Never translate** brand/product names, provider/model/CLI/theme names, file paths, code
  identifiers, keyboard shortcuts, log lines, values compared in logic, or strings sent to main.
  Language names in the picker are self-labelled (`English`, `Tiếng Việt`).
- **Storage:** the setting is `meow.json`'s `language` (`MeowSettings.language`) because the main
  process needs it for the agent's reply language; the renderer mirrors it to `localStorage`
  (`meow.language`) so the first paint is already translated.
- **Agent replies:** `languageNote()` in `src/main/agent/prompt.ts` adds the `Language` section to
  the system prompt for non-English languages (empty for English, so the cached prefix is unchanged).
  It asks for translated prose while code, paths and repository files stay English.
- **Outside the renderer:** the tray menu and the OS notifications go through `src/main/i18n.ts`
  (`setMainLanguage` + `t(key, params?)`), fed from the same `meow.json` value at boot and on every
  settings save. The `[meow]` marker stays, its text is translated; logs and agent-facing text stay
  English.
- **Coverage check:** `npm run check:i18n` scans `src/renderer/src` for `t('…')` literals and fails on
  a key with no translation (unless it is listed in `scripts/i18n-ignore.txt` as an identical
  technical term), on an empty value, on a mismatched `{placeholder}`, or on a key with two different
  translations. The same invariants run in `tests/unit/i18n.test.ts`.

## 9.8 Performance rules

These come from a real, measured chat-input lag investigation (Chromium trace via CDP — not
guesswork). Treat them as requirements, not suggestions.

1. **Limit animations on frequently-updating elements.** Animations run on the UI thread; combined
   with dense re-renders (token streaming, continuous keystrokes) they cause visible jank. Use
   instant `scrollIntoView()` for streaming; reserve smooth scroll for discrete one-off actions.
2. **Long lists need `content-visibility: auto`** on each row (`.chat-msg`, `.tool-call`) plus an
   estimated `contain-intrinsic-size`. Measured: a project with ~250 items / ~3000 DOM nodes made
   *every* keystroke in the chat box trigger a full-page layout (~39ms) — the browser needs a
   synchronous layout to position the caret (`TypingCommand::InsertText`), and that layout spans the
   whole DOM including off-screen content. Adding this cut it ~6–7× (39ms → 5.7ms/keystroke).
3. **The chat input is uncontrolled (ref), not controlled.** `setState` on every keystroke forces a
   re-render even when the value affects nothing else. Read `e.target.value` via ref; only
   `setState` when a derived value actually changes (e.g. opening the `/` menu), and return the same
   object reference when nothing changed so React skips the render.
4. **Callbacks passed to `memo()`ed components must be stable** (`useCallback` with correct deps).
   Otherwise any parent re-render — including the 5-second git-status poll — cascades through the
   whole subtree. Row components should take primitive props, not objects whose reference changes
   every render.
5. **Measure before optimizing.** `requestAnimationFrame` is not free. An attempt to move a cheap
   string comparison out of the input handler via rAF made things *slower*, because rAF is a real
   browser API call. Use a CPU profile / Chromium trace or the Event Timing API
   (`processingStart` / `processingEnd`) before and after.
6. **Heavy, on-demand code stays out of the startup bundle.** `PaneTabBody` loads `FileTabBody`
   (CodeMirror) and `TerminalTabBody` (xterm) through `common/onDemand` (not `React.lazy`, whose
   fallback stays up for at least 300ms); a static import of either, of
   `line-send-gutter` or of `TerminalView` from startup code pulls the library back in. `xterm.css` is
   imported in `main.tsx`, before `styles.css`, so the app's overrides keep winning. Together with
   minification this took the startup script from 3.5 MB to 1.4 MB.

## 9.9 Testing the renderer

Renderer modules do have unit tests — pure helpers and components rendered with `react-dom/server`
(there is no jsdom), e.g. `session-panes.test.ts` and `session-guard.test.ts`. Coverage mostly comes from:

- `npm run typecheck` (which includes `tsconfig.web.json`)
- Playwright e2e (`npm run build && npm run e2e`), which launches the real app:
  `smoke.spec.ts`, `prompt.spec.ts`, `composer.spec.ts`, `context-footer.spec.ts`,
  `chat-scrollbar.spec.ts`, `chat-lane.spec.ts`, `sidebar-sessions.spec.ts`, `selectors.spec.ts`,
  `menus.spec.ts`

`playwright.config.ts` deletes `ELECTRON_RENDERER_URL` / `NODE_ENV_ELECTRON_VITE` at load time. The dev
app exports them to every process it spawns, and a shell started from inside it inherits both; with a
leaked value `src/main/index.ts` loads the renderer from the vite dev server and the suite renders the
current `src/` instead of the built `out/` — every assertion would silently test the wrong tree.

After touching IPC or UI, add or extend a smoke assertion so the regression is caught there.
