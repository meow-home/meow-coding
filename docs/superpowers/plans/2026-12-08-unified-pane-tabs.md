# Unified Pane Tabs Implementation Plan

Status: implemented
Spec: [Unified Pane Tabs](../specs/2026-12-08-unified-pane-tabs-design.md)

**Goal:** the right side of a session is one pane with one tab strip. Each terminal, each browser page,
each open file, Tasks, Git and each sub-agent transcript is a tab. One title-bar button (`Ctrl/Cmd+\`)
hides/shows the pane, the Files tree is a sidebar inside it, and the pane can be maximized over the chat.
The seven-panel grid, the per-panel tab strips and the per-panel title-bar buttons are removed.

**Architecture:**

- `src/renderer/src/components/pane/pane-tabs.ts` — pure tab model (`PaneTabRef`, `PaneState`, transitions).
- `src/renderer/src/components/pane/WorkspacePane.tsx` — the pane: strip, per-kind toolbar row, active body,
  Files sidebar, width splitter, maximize.
- `src/renderer/src/components/pane/PaneTabStrip.tsx` — tabs, `+` menu, overflow menu, per-tab context menu
  (all `BaseDropdown`).
- `src/renderer/src/components/pane/PaneTabBody.tsx` — switches on `kind` and renders one body.
- Bodies cut out of the overlays: `terminal/TerminalTabBody.tsx`, `browser/BrowserTabBody.tsx`,
  `files/FileTabBody.tsx`, `files/FilesSidebar.tsx`, plus header-less `TasksPanel`, `GitPanel`,
  `SubagentDetails`.
- `src/renderer/src/components/pane/file-buffers.ts` — per-project unsaved file contents.
- `App.tsx` — `paneBySession` replaces `sessionPanelsMap`, `panelsByPath`, `previewTabsBySession`,
  `previewOpenBySession` and the seven `*Full` flags.

**Tech Stack:** React 19, TypeScript strict, Vitest + Testing Library, Playwright. No new dependency.

## Global Constraints

- Code, UI labels, `[meow]` notices, test names and docs in **English**.
- Git commits: one per task, **no** `Co-Authored-By` trailer.
- No IPC change: terminals, browser tabs, git and files keep their current `window.api` calls. IPC strings
  only via `Channels`.
- Menus/popups use `BaseDropdown` / `BaseSelect`; confirmations use the existing `ConfirmDialog`.
- Every code change updates the matching `AGENTS.md` entry and `docs/reference/09-ui-guide.md` section in
  the same commit, touching only the entries that changed and keeping each file's format.
- Comments only for non-obvious decisions (native view detach, buffer map vs. undo history).
- Single test file: `npx vitest run <path>`. Before completion: `npm run typecheck`, `npm test`,
  `npm run build && npm run e2e`.
- Tasks 3–6 run with the old grid still present for the panels not yet moved. Each of those tasks removes
  its panel from `dockedPanels`, the `*Full` slots and `PanelToolbar` in the same commit, so a view never
  shows twice.

## Facts the plan relies on

- Panel state today: `ProjectPanels { files, git }` per path and `SessionPanels { tasks, terminal, browser,
  subagentsHidden }` per session (`App.tsx:68–90`), `previewTabsBySession` (`:197`), and seven `*Full`
  flags reset together on project switch (`:728–734`). `dockedPanels` / `rightPanelsLayout` build the grid
  (`:1284–1300`, `:1516–1560`).
- `files/open-tabs.ts` already implements preview/permanent/pinned tab rules as pure transitions
  (`openTab`, `activateTab`, `closeTabs`, `promoteTab`, `togglePinned`), tested in
  `tests/unit/open-tabs.test.ts`.
- Terminals live in main: `terminalList`, `terminalCreate`, `terminalKill`, `terminalRestart`,
  `terminalRename`, and `onTerminalsChanged({ agentId, terminals })`. `TerminalOverlay` holds the selection,
  the auto-create on open and the `pendingCommand` routing (`TerminalOverlay.tsx:41–160`).
- Browser tabs live in main: `browserTabsList`, `browserTabCreate`, `browserTabActivate`, `browserTabClose`,
  `onBrowserTabsChanged({ tabs, activeTabId })`. `BrowserViewport` attaches on mount and detaches on unmount
  (`setBrowserPanelAttached`); a project switch hides the native view by unmounting it.
- `FileContentView` already has `readOnly`, `active`, `toolbarActions`, `toolbarHost`, `onDirtyChange`,
  `extraExtensions` and renders markdown/images. `FilesOverlay` keeps unsaved edits in its own React tree,
  which is why it is portalled and pinned while dirty (`App.tsx:317–345`).
- `` Ctrl/Cmd+` `` is handled in `Pane.tsx:51`; `Ctrl/Cmd+Shift+B` and the page-focus shortcuts are
  forwarded by main into the same toggle callbacks (`onToggleTerminal`, `onToggleBrowser`).

---

## Task 1 — Pure tab model

**Files:** `src/renderer/src/components/pane/pane-tabs.ts` (new), `tests/unit/pane-tabs.test.ts` (new)

1. Types from spec 3.2: `PaneTabRef`, `PaneState`, `EMPTY_PANE: PaneState = { tabs: [], active: null,
   open: false, filesSidebar: true }`, `tabKey(ref)`.
2. Transitions, each returning a new state:
   - `openTab(state, ref, { permanent? })` — focus when present (a permanent open promotes a preview file
     tab); otherwise insert after the active tab. A preview file tab replaces the existing preview file tab
     in place. Sets `open: true`.
   - `closeTabs(state, keys)` — active falls to the right neighbour, else the left; `open` is unchanged.
   - `activate(state, key)`, `move(state, key, toIndex)`, `togglePinned(state, path)` (pinned file tabs
     first among file tabs), `promote(state, path)`.
   - `reconcile(state, kind: 'terminal' | 'browser', liveIds)` — append missing ids at the end, drop gone
     ids (with the close rule for the active one); order of surviving tabs is kept.
   - `setOpen`, `setFilesSidebar`.
3. Tests cover every rule above, singletons (`tasks`, `git` opened twice → one tab), and that `reconcile`
   never touches other kinds.

Commit: `feat(pane): add the pane tab model`

## Task 2 — Tab strip

**Files:** `src/renderer/src/components/pane/PaneTabStrip.tsx` (new), `src/renderer/src/styles.css`,
`tests/unit/pane-tab-strip.test.tsx` (new)

1. Props: `tabs: { key, kind, label, icon, dot?, dirty?, preview?, pinned? }[]`, `activeKey`, `onSelect`,
   `onClose(keys)`, `onMove`, `onNew(kind)`, `newDisabled: Partial<Record<kind, string>>` (tooltip when
   disabled), `contextActions(key)` returning extra menu items.
2. Horizontal scroll strip; active tab scrolled into view. `+` `BaseDropdown`: New terminal, New browser tab,
   Tasks, Git. Overflow `BaseDropdown` (`⌄`) listing all tabs, shown when the strip overflows.
3. Per-tab context menu (`BaseDropdown`, opened on right click): Close, Close others, Close to the right,
   then `contextActions(key)`. Middle click closes. Preview file tabs render the label in italics; dirty
   tabs show a dot instead of `×` until hovered.
4. Keyboard: `Ctrl/Cmd+Tab` / `Ctrl/Cmd+Shift+Tab` and `Ctrl/Cmd+W` when focus is inside the pane root
   (handled in Task 3 at pane level; the strip exposes `selectNext(delta)`).
5. Styles reuse the existing tab tokens from `PanelHeader` tabs (`.panel-tab*`), renamed `.pane-tab*`.
6. Tests: renders, select, close, context actions, overflow menu lists every tab, disabled `+` item shows
   its reason.

Commit: `feat(pane): add the pane tab strip`

## Task 3 — Pane shell, toggle and terminal tabs

**Files:** `src/renderer/src/components/pane/{WorkspacePane,PaneTabBody}.tsx` (new),
`src/renderer/src/components/terminal/{TerminalTabBody.tsx (new),TerminalOverlay.tsx (delete),terminal-routing.ts (new)}`,
`src/renderer/src/components/PanelToolbar.tsx`, `src/renderer/src/components/Pane.tsx`,
`src/renderer/src/App.tsx`, `src/renderer/src/styles.css`, `tests/unit/terminal-routing.test.ts` (new),
`tests/unit/workspace-pane.test.tsx` (new)

1. `App`: `paneBySession: Record<string, PaneState>` keyed by session id or `draft:<cwd>`, with
   `updatePane(key, fn)` and `openPaneTab(key, ref, opts)`. Remove `terminal` from `SessionPanels`,
   `terminalFull` and the terminal entry of `dockedPanels`.
2. `WorkspacePane` props: `sessionKey`, `agentId | null` (null in drafts), `projectPath`, `state`,
   `onChange`, `maximized`, `onToggleMaximize`, `renderBody`. Layout per spec 3.1: strip row, toolbar row
   (body-provided slot + `⤢` + Files-sidebar toggle), body, sidebar slot. Left-edge width splitter persisted
   in `meow.pane.width` (min 320, 640 while the active tab is a browser tab); the splitter counts as an
   `overlay` occlusion reason during a drag, as the grid resizer does. Placed in `<main>` where the grid
   container starts; the remaining grid renders after it until Task 7. Empty state per spec 3.7.
3. Maximize: `paneMaximized` in `App`, reset with the other `*Full` flags; when set the pane takes the
   `*Full` overlay slot.
4. `PanelToolbar`: add the pane toggle (`PanelRight` icon, title `Toggle pane (Ctrl+\)`), remove the terminal
   button. `Ctrl/Cmd+\` in `Pane.tsx` toggles `open`.
5. `terminal-routing.ts` (pure): `pickTerminalForCommand(terminals, activeId)` → `{ kind: 'write', id } |
   { kind: 'restart', id } | { kind: 'create' }`, the exact order `TerminalOverlay` uses today; tests.
6. `TerminalTabBody({ agentId, terminalId, active })` mounts `TerminalView` for that terminal, its toolbar
   slot shows status/exit code and Restart when exited. Context actions: Rename, Restart, Kill. Closing the
   tab calls `terminalKill`.
7. `App` subscribes to `onTerminalsChanged` and `terminalList` for the session with an open pane and calls
   `reconcile('terminal', ids)`. `` Ctrl/Cmd+` `` and "New terminal" focus the last terminal tab or
   `terminalCreate` then open it; `terminalRunRequest` uses `pickTerminalForCommand`, then activates the
   chosen tab. Loopback links from a terminal open a browser tab (Task 4 wires the browser half; until then
   it keeps calling the old browser panel).
8. Renderer test: opening two terminals gives two tabs; hiding and showing the pane keeps them; switching
   session shows that session's tabs.
9. Docs: `09-ui-guide.md` "Session terminal panel" rewritten for terminal tabs; `components/AGENTS.md`
   (or the renderer `AGENTS.md`) lists `pane/`.

Commit: `feat(pane): host terminals as pane tabs`

## Task 4 — Browser tabs

**Files:** `src/renderer/src/components/browser/{BrowserTabBody.tsx (new),BrowserOverlay.tsx (delete)}`,
`src/renderer/src/components/pane/PaneTabBody.tsx`, `src/renderer/src/components/PanelToolbar.tsx`,
`src/renderer/src/App.tsx`, `tests/unit/workspace-pane.test.tsx`

1. `BrowserTabBody({ agentId, tabId, visible })` = `BrowserToolbar` (in the pane toolbar slot) +
   `BrowserControlBanner` + `BrowserViewport` + `BrowserDrawer`. `BrowserViewport` is rendered only while
   `visible` (tab active, pane open, session selected, not covered by a maximized other view); unmounting
   detaches, per spec 3.6.
2. Activating a browser tab calls `browserTabActivate(agentId, id)`. Closing calls `browserTabClose`.
   Context actions: Reload, Open in default browser. Tab icon shows the agent/approval dot.
3. `App` subscribes to `onBrowserTabsChanged` / `browserTabsList` and calls `reconcile('browser', ids)`;
   when the event's `activeTabId` comes from an agent request for the active session, open the pane and
   activate it (`onBrowserPanelRequest` rule unchanged). `Ctrl/Cmd+Shift+B` and "New browser tab" focus the
   last browser tab or `browserTabCreate`. Terminal loopback links create and activate a browser tab.
4. Remove `browser` from `SessionPanels`, `browserFull`, the grid entry and the Globe button; the dot moves
   onto the pane toggle while the pane is hidden.
5. Test: activating a terminal tab unmounts the viewport (mocked `setBrowserPanelAttached(false)`).
6. Docs: `09-ui-guide.md` "Built-in browser panel" (toggle, layout, occlusion bullets).

Commit: `feat(pane): host browser pages as pane tabs`

## Task 5 — File tabs, Files sidebar, buffers

**Files:** `src/renderer/src/components/pane/file-buffers.ts` (new),
`src/renderer/src/components/files/{FileTabBody.tsx (new),FilesSidebar.tsx (new),FilesOverlay.tsx (delete),open-tabs.ts (delete)}`,
`src/renderer/src/components/preview/{PreviewPanel.tsx (delete),open-preview.ts}`,
`src/renderer/src/components/file-content/FileContentView.tsx`, `src/renderer/src/App.tsx`,
`tests/unit/file-buffers.test.ts` (new), `tests/unit/open-tabs.test.ts` (delete; cases moved into
`pane-tabs.test.ts`), `tests/unit/preview-panel.test.tsx` → `tests/unit/file-tab-body.test.tsx`,
`tests/unit/preview-open.test.ts`

1. `file-buffers.ts`: `{ [projectPath]: { [path]: { content, saved } } }` with `setBuffer`, `markSaved`,
   `dropBuffer`, `isDirty`, `dirtyPaths(project)`; tests.
2. `FileContentView`: new `view?: 'rendered' | 'source'` and `onViewChange`; `content` / `onContentChange`
   props so the text comes from the buffer map when present (falls back to disk). `readOnly` stays for
   nothing else and is removed if unused after this task.
3. `FileTabBody({ projectPath, path, view, active, agentId })`: Rendered/Source toggle in the toolbar slot
   for markdown and images only; Source is editable with Save (`Ctrl/Cmd+S`, only when `active`) and the
   send-line gutter (`lineSendGutter`) when `agentId` is set. Context actions: Pin/Unpin, Copy path, Reveal
   in folder, Open in editor.
4. `FilesSidebar({ projectPath, onOpen(path, permanent) })` = filter + `FilesTree` + git decorations, own
   splitter persisted in `meow.pane.filesWidth` (`FILES_SIDE_MIN_WIDTH` kept). Toggled by the pane toolbar
   button; available in drafts with a folder.
5. `open-preview.ts`: a `viewer` result calls `openPaneTab(key, { kind: 'file', path }, { permanent: true,
   view: 'rendered' })`; `system` / `missing` unchanged. Tree single click → preview tab in Source, double
   click → permanent. Editing a preview tab promotes it.
6. Dirty handling: closing a dirty tab, closing others/right, or removing a session raises the existing
   discard `ConfirmDialog`; the `filesDirty` pinning, the `filesHost` portal and `previewTabsBySession` go.
7. Remove the Files and Preview buttons, `files` from `ProjectPanels`, `filesFull`, `previewFull` and both
   grid entries.
8. Tests: buffer survives a session switch and a pane hide; chat link opens Rendered; tree opens Source;
   preview tab replacement; dirty close prompts.
9. Docs: `09-ui-guide.md` "Files overlay", "Files panel: saving" and "Preview panel" merged into one
   "File tabs and Files sidebar" section.

Commit: `feat(pane): open files as pane tabs with a Files sidebar`

## Task 6 — Tasks, Git and sub-agent tabs

**Files:** `src/renderer/src/components/processes/TasksPanel.tsx`, `src/renderer/src/components/git/GitPanel.tsx`,
`src/renderer/src/components/chat/SubagentOverlay.tsx`, `src/renderer/src/components/pane/PaneTabBody.tsx`,
`src/renderer/src/components/PanelToolbar.tsx`, `src/renderer/src/App.tsx`,
`tests/unit/tasks-panel.test.tsx`

1. `TasksPanel` and `GitPanel` drop `full`, `onToggleFull`, `onClose` and their `PanelHeader`; their header
   actions move to the pane toolbar slot. `SubagentOverlay` is reduced to an exported `SubagentDetails` body
   and its tab label helper.
2. Tasks focus requests (`focus`) open/activate the `tasks` tab. The `+` menu opens `tasks` / `git`
   singletons (`git` needs a project folder). `handleOpenSubagent` opens `{ kind: 'subagent', taskId }`;
   the tab label and status dot come from `openSubagents` items, and an item that disappears closes its tab.
3. Remove `tasks` and `subagentsHidden` from `SessionPanels`, `git` from `ProjectPanels`, `tasksFull`,
   `gitFull`, `subagentsFull`, their grid entries and title-bar buttons. `PanelToolbar` now holds only the
   pane toggle and the More menu.
4. Update `tasks-panel.test.tsx` for the header-less body.
5. Docs: `09-ui-guide.md` "Tasks panel", "Git panel" and sub-agent notes.

Commit: `feat(pane): open tasks, git and sub-agents as pane tabs`

## Task 7 — Remove the grid

**Files:** `src/renderer/src/right-panels-layout.ts` (delete), `tests/unit/right-panels-layout.test.ts`
(delete), `src/renderer/src/App.tsx`, `src/renderer/src/styles.css`,
`src/renderer/src/components/common/PanelHeader.tsx` (delete if unused), `tests/unit/panel-header.test.tsx`

1. Delete `dockedPanels`, `rowFractions`, the row/width grid resizers, `.right-panels-*` and
   `.right-panel-cell` styles, `ProjectPanels` / `SessionPanels` / `CLOSED_*` if empty.
2. Delete `PanelHeader` and its test if nothing imports it any more.
3. `rg "right-panels|PanelHeader|previewTabsBySession|sessionPanelsMap|terminalFull|browserFull"` is empty.
4. Docs: `09-ui-guide.md` 9.2 layout diagram gains the pane; 9.3 state hub lists `paneBySession`,
   `paneMaximized`, `fileBuffers`; 9.4 inventory adds `pane/` and drops removed components.

Commit: `refactor(pane): remove the right-panels grid`

## Task 8 — e2e

**Files:** `tests/e2e/pane-tabs.spec.ts` (new), `tests/e2e/{right-panels-full,panels-per-project}.spec.ts`
(delete), `tests/e2e/{browser-panel,files-panel,session-title}.spec.ts`, `tests/e2e/AGENTS.md`

1. `pane-tabs.spec.ts`: open a terminal, a browser tab and a file → one strip with three tabs; pane toggle
   hides and restores them; second session shows its own tabs; maximize covers the chat and resets on
   project switch; `Ctrl+W` closes the active tab.
2. `browser-panel.spec.ts`: selectors move from the panel header to pane tabs; the native view is detached
   while a terminal tab is active.
3. `files-panel.spec.ts`: sidebar + file tabs; an unsaved edit survives a session switch; closing it prompts.
4. `session-title.spec.ts`: update any title-bar button selectors.
5. `npm run build && npm run e2e`.

Commit: `test(e2e): cover the unified pane tabs`

## Task 9 — Verify and close out

1. `npm run typecheck`, `npm test`, `npm run build && npm run e2e` all pass.
2. Manual check in `npm run dev`: browser page never paints over a non-browser tab, over the `+` menu or
   over the context menu; terminal keeps its output after switching tabs; Ctrl+S saves only the active file.
3. Plan status → `implemented`, spec status unchanged; root `AGENTS.md` Conventions line about the
   per-session terminal dock updated to "per-session pane tab".

Commit: `docs(pane): mark the unified pane plan implemented`
