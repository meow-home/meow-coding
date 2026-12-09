# Unified Pane Tabs — Design

Date: 2026-12-08 · Status: approved
Touches: `src/renderer/src/App.tsx`, `src/renderer/src/components/PanelToolbar.tsx`,
`src/renderer/src/right-panels-layout.ts` (delete), `src/renderer/src/components/{browser,terminal,preview,files,processes,git,chat/SubagentOverlay}`,
new `src/renderer/src/components/pane/`, `src/renderer/src/styles.css`, unit + e2e tests, `AGENTS.md` files,
`docs/reference/09-ui-guide.md`.

## 1. Problem

The right side of a session is a grid of up to seven independent panels (Files, Preview, Tasks, Browser,
Terminal, Sub-agents, Git), laid out by `right-panels-layout.ts` with row/column splitters, each with its own
open flag, its own expand state (`filesFull`, `previewFull`, `terminalFull`, …) and its own button in
`PanelToolbar`. Browser, Terminal, Preview, Files and Sub-agents each carry their own tab strip inside
their panel header, so with three panels open the user sees three tab strips, and every panel gets a third of
the space.

## 2. Goals and non-goals

Goals:

- One right-hand **pane** per session with **one tab strip**. Every view is a tab: each terminal, each
  browser page, each open file, Tasks, Git and each sub-agent transcript.
- One button hides/shows the whole pane. Hiding keeps every tab alive.
- Opening a file from the Files tree, from a chat link or from a tool result opens a tab on the same strip.
  Preview and Files-editor tabs become one kind: `file`.
- The Files tree is a collapsible sidebar on the pane's right edge, not a tab. It belongs to the file viewer: it shows beside
  a file tab (or in an empty pane) only, never beside a terminal, browser, Tasks, Git or sub-agent tab.
- The pane can be maximized over the chat area.

Non-goals:

- Showing two tabs side by side (split view). The grid goes away; a split can be designed later on top of the
  tab model.
- Dragging tabs out to new windows, or between sessions.
- Persisting the tab list across app restarts (panel state is in-memory today; it stays so).
- Changing the main-process side of terminals, browser tabs, tasks or git.

## 3. Decisions

### 3.1 Layout

```
┌ chat ──────────────────────────┬ pane ─────────────────────────────────────────┐
│ title …                 [▣]    │ [>_ Terminal 1][>_ Terminal 2][📄 AGENTS.md ×]  │
│                                │ [🌐 localhost:5173][🌐 Google] [+]  [⌄]         │
│                                ├─────────────────────────────────────┬─────────┤
│                                │ tab toolbar (per kind)      [⤢][⊟] │ filter  │
│                                │                                     │ ▸ docs  │
│                                │ active tab body                     │ ▸ src   │
│                                │                                     │ AGENTS… │
└────────────────────────────────┴─────────────────────────────────────┴─────────┘
```

- `[▣]` is the **pane toggle**, at the right end of the title bar where the panel buttons were.
- The tab strip is not a row of the pane: it sits in the title bar, in a slot that starts at the pane's
  left edge and ends at the pane toggle, so the pane body starts right under the title bar.
- The strip scrolls horizontally; `[⌄]` (a `BaseDropdown`) lists every tab when they overflow.
- `[+]` (a `BaseDropdown`) offers: New terminal, New browser tab, Tasks, Git. Items that need a real
  session are disabled in a draft session, with the existing "Unavailable in draft sessions" tooltip.
- The tab toolbar row is owned by the tab kind (address bar for browser, path + view toggle for files,
  Restart for an exited terminal). `[⤢]` maximizes the pane, `[⊟]` toggles the Files sidebar.
- The pane keeps one width splitter on its left edge (`meow.pane.width`, min 320 px; 640 px min while the
  active tab is a browser tab, as today). The Files sidebar has its own splitter (`meow.pane.filesWidth`).

### 3.2 Tab model

A new pure module `components/pane/pane-tabs.ts`:

```ts
type PaneTabRef =
  | { kind: 'terminal'; id: string }       // PtyManager terminal id
  | { kind: 'browser'; id: number }        // main browser tab id
  | { kind: 'file'; path: string; preview: boolean; pinned: boolean }
  | { kind: 'tasks' }
  | { kind: 'git' }
  | { kind: 'subagent'; taskId: string }

interface PaneState {
  tabs: PaneTabRef[]          // strip order
  active: string | null       // tabKey() of the active tab
  open: boolean               // pane shown
  filesSidebar: boolean
}
```

- `tabKey(ref)` = `terminal:<id>`, `browser:<id>`, `file:<path>`, `tasks`, `git`, `subagent:<taskId>`.
- Pure transitions, unit-tested: `openTab` (focus if present, else insert after the active tab),
  `closeTabs`, `activate`, `reconcile(kind, liveIds)` (append ids main reports that the strip lacks, drop ids
  that are gone), `move` (drag reorder). Closing the active tab activates its right neighbour, else its left.
- File tabs keep today's `open-tabs.ts` rules: a single click in the tree opens a `preview` tab that the next
  single click replaces; a double click, an edit or a chat link opens it permanent; pinned file tabs sort
  first among file tabs. `open-tabs.ts` is folded into `pane-tabs.ts`.
- `tasks` and `git` are singletons.

### 3.3 Scope and ownership

- `App` keeps `paneBySession: Record<string, PaneState>`, replacing `sessionPanelsMap`, `panelsByPath`,
  `previewTabsBySession`, `previewOpenBySession`, `openSubagents` placement and all seven `*Full` flags.
  A draft session is keyed `draft:<cwd>` as Preview is today.
- Terminals and browser tabs stay owned by main. The pane listens to `terminalList` / the terminal change
  event and `onBrowserTabsChanged`, and calls `reconcile` so tabs created by the agent or by a terminal link
  show up, and tabs closed elsewhere vanish.
- The `git` tab and the Files sidebar show the session's project. Unsaved file edits move out of
  `FilesOverlay`'s React tree into a per-project buffer map in `App`
  (`fileBuffers[projectPath][path] = { content, savedContent }`), so switching session or closing the pane
  never loses them. Undo history is per mounted editor and is lost when its tab body unmounts; this is
  accepted.
- Closing a dirty file tab, or removing a session whose pane holds one, raises the existing discard
  `ConfirmDialog`.

### 3.4 Tab bodies

Each panel becomes a header-less body rendered by `components/pane/PaneTabBody.tsx`:

| Kind | Body (from) | Mount rule |
|---|---|---|
| `terminal` | `TerminalView` (from `TerminalOverlay`) | Only the active terminal tab mounts xterm (as today); output replays from main |
| `browser` | `BrowserToolbar` + `BrowserControlBanner` + `BrowserViewport` + `BrowserDrawer` | Viewport attached only while the tab is active and the pane is visible |
| `file` | `FileContentView` | Active tab only; content comes from the buffer map or disk |
| `tasks` | `TasksPanel` body | Active only |
| `git` | `GitPanel` body | Active only |
| `subagent` | `SubagentDetails` | Active only |

The overlay components (`TerminalOverlay`, `BrowserOverlay`, `PreviewPanel`, `SubagentOverlay`,
`FilesOverlay`) lose their `PanelHeader`, close and expand props, and are renamed/reduced to these bodies.
Their tab-level actions move to the strip's per-tab context menu (`BaseDropdown`):

- all: Close, Close others, Close to the right;
- terminal: Rename (also double click), Restart, Kill;
- browser: Reload, Open in default browser;
- file: Pin/Unpin, Copy path, Reveal in folder, Open in editor.

Closing a terminal tab kills its PTY and closing a browser tab closes the page, as today.

### 3.5 File tabs: preview and edit merged

`FileContentView` already renders markdown, images and highlighted code, and has an editable CodeMirror
mode. A file tab has a **Rendered / Source** toggle in its toolbar (only for markdown and images; code is
always source). Chat links and tool results open a file in Rendered mode; the tree opens it in Source mode.
Source mode is editable and has Save (`Ctrl/Cmd+S`). The Preview panel's separate "Edit" hand-off disappears.
`window.api.openFile` stays the classifier: only `viewer` results open a tab; `system` and `missing` behave
as today.

### 3.6 Native browser view

The page is a `WebContentsView` that paints above HTML, so the pane must hide it whenever its placeholder
is not on screen. The viewport is mounted only while its browser tab is active, the pane is visible and
the session is selected; unmounting detaches the panel (`setBrowserPanelAttached(false)`), which is how a
project switch already hides it, so no new occlusion reason is needed. Re-activating a browser tab calls
`browserTabActivate` and re-attaches with the current rect. Main already keeps the view hidden across tab
switches, so no capture is needed.

An agent request for a tab (`onBrowserPanelRequest`) opens the pane and activates that browser tab only when
the session is the active session of the active project (unchanged rule). The browser-activity dot moves
from the title-bar Globe button to the browser tab's icon, and onto the pane toggle while the pane is hidden.

### 3.7 Entry points and shortcuts

| Action | Result |
|---|---|
| Pane toggle / `Ctrl/Cmd+\` | Show or hide the pane (tabs kept) |
| `Ctrl/Cmd+Shift+D` | Open/focus the Git tab; opens the pane |
| `Ctrl/Cmd+Shift+F` | Show the pane and the Files sidebar, focus its filter |
| `` Ctrl/Cmd+` `` | Focus the last terminal tab, or create one; opens the pane |
| `Ctrl/Cmd+Shift+B` | Focus the last browser tab, or create one; opens the pane |
| `Ctrl/Cmd+W` with focus in the pane | Close the active tab |
| `Ctrl/Cmd+Tab` / `Ctrl/Cmd+Shift+Tab` with focus in the pane | Next / previous tab |
| Chat file link, tool result path | Open/focus a `file` tab (Rendered) |
| Files sidebar row | Open a `file` tab (single click preview, double click permanent) |
| "Run in terminal" in chat | Existing `terminalRunRequest` rules, then activate that terminal tab |
| Loopback link in a terminal | New browser tab, activated |
| Sub-agent card in chat | Open/focus its `subagent` tab |

`PanelToolbar` keeps only the pane toggle and its More menu (Open Folder, Open in VS Code). Opening any tab
shows the pane. With no tab open the pane shows a launcher instead of a toolbar and body: Changes
(`Ctrl/Cmd+Shift+D`, the Git tab), Browser (`Ctrl/Cmd+Shift+B`), Files (`Ctrl/Cmd+Shift+F`, shows the Files
sidebar and focuses its filter), Terminal (`` Ctrl/Cmd+` ``) and Background tasks. The Files sidebar starts
hidden.

### 3.8 Maximize

`[⤢]` makes the pane cover the session's chat area (the old `*Full` overlay position), for any tab. It
resets when the session or project changes, as the `*Full` flags do today.

## 4. Data flow

```
chat link / tree / agent / terminal link / shortcut
        │
        ▼
App: openPaneTab(sessionKey, ref) ──► paneBySession[sessionKey] = openTab(state, ref), open = true
        │                                        ▲
        │                         reconcile() on terminal/browser change events from main
        ▼
WorkspacePane ─► PaneTabStrip (order, active, context menus)
              ─► PaneTabBody(active)  ─► window.api.* (terminal, browser, files, git)
              ─► FilesSidebar (project root, fileBuffers)
```

## 5. Removed

- `right-panels-layout.ts` and its tests, `.right-panels-grid`, row splitters, `.right-panel-cell`.
- Per-panel open flags and the seven `*Full` flags in `App`.
- `PanelHeader` usage in the five overlays; the Preview panel as a separate concept.
- Title-bar buttons for sub-agents, terminal, tasks, browser, files, preview and git.

## 6. Testing

- Unit (`pane-tabs.test.ts`): open/focus/insert position, close neighbour rule, `reconcile` add/remove,
  preview-tab replacement and promotion, pinned ordering, singletons, move.
- Renderer test: the browser viewport unmounts (detaches) when another tab becomes active.
- Renderer tests for `PaneTabStrip`: overflow menu, context menu actions, keyboard navigation.
- e2e: rewrite `right-panels-full.spec.ts` and `panels-per-project.spec.ts` as `pane-tabs.spec.ts`
  (open terminal + browser + file → one strip; hide/show keeps tabs; switching sessions shows each one's
  tabs; maximize). Update `browser-panel.spec.ts` (native view hidden when a non-browser tab is active) and
  `files-panel.spec.ts` (sidebar + file tabs, dirty edit survives a session switch).
- `npm run typecheck`, `npm test`, `npm run build && npm run e2e`.

## 7. Rollout

One feature, landed in this order so each step keeps the app usable:

1. `pane-tabs.ts` + `WorkspacePane` shell with terminal and browser tabs; the old grid still hosts the rest.
2. File tabs (Preview + Files editor merged), Files sidebar, buffer map.
3. Tasks, Git and sub-agent tabs.
4. Remove the grid, the old toolbar buttons and the `*Full` flags; docs and e2e.

## 8. Open questions

- Should the pane remember its tabs across app restarts? (Not in this design.)
- Is a later "split right" (two tabs side by side) needed, given the grid is removed?
