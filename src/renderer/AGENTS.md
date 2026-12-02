# AGENTS.md — src/renderer

React renderer (no direct Node/Electron access).

## Structure

- `index.html` + `src/main.tsx` — entry; render `<App>`; if `window.api` is missing, show a guidance
  fallback (preload not loaded). `main.tsx` also patches `console.log/info/warn/error` to forward
  each call to the system logger via `window.api.writeSystemLog` (no-op when `window.api` is missing).
- `src/App.tsx` — state hub: workspaces, the mounted `WorkspaceRuntime` per kept-alive
  project; defines `PaneModel` (agent + state + git) for each pane; owns the active session per
  project path (`activeSessionByPath`, persisted to localStorage `meow.activeSessionByPath`) so
  switching workspaces restores the previously active session. It also owns the right-side panels state, kept **per project folder** in `panelsByPath` (`{ files, git }`) and **per session** in `sessionPanelsMap` (keyed by agent id: `{ tasks, terminal, browser, subagentsHidden }`; both in memory, and only the active session of the active project renders its session-scoped panes, so switching sessions shows that session's panes and coming back restores the previous ones; the `full` flags stay global and reset on a project switch). Those panes are Files, Tasks, Terminal, Browser, and one Sub-agents panel holding a tab per opened sub-agent (each with the `common/PanelHeader` tabs-in-header, toggled from `PanelToolbar` in the title bar), rendered in a dynamic multi-panel grid layout (`right-panels-layout.ts`: the cells are filled column by column, each column spreading its panels over the rows, so a short column's panel spans the leftover rows instead of leaving an empty cell — three panels = two stacked on the left, the third spanning the right column; the width splitter resizes every docked panel at once and a row splitter appears wherever a column holds two or more panels). The Files panel holds unsaved edits in React state, so it renders through one portal whose host node moves between the two slots instead of remounting. An **expanded** (`full`) panel is rendered OUTSIDE that container, as a direct child of `.main` (and excluded from the grid's row/column count): `.full` is `position: absolute` and covers the pane area edge to edge, and `.right-panels-container` is `position: relative` (its resizer anchors to it), so nesting an expanded panel in the container confines it to the docked column instead of covering the pane area — `tests/e2e/right-panels-full.spec.ts` guards the containment. On startup, if no workspace path is
  active and workspaces exist, automatically opens the first workspace with a draft session (`DRAFT_SESSION_ID`).
  Also tracks `needsInput`
  (project path → agent ids waiting on a permission/question prompt, for the sidebar
  badges) and handles `onActivateAgent` (OS notification click) by opening the target
  workspace and activating the waiting agent's session. When `meow.layout` is `shell` it renders
  `<ShellRoot>` instead of the title bar + sidebar + `.app-body` + status bar tree, handing the shell one
  memoized props object plus a `ShellRoomView` per mounted project (its `WorkspaceView` panes and the panel
  nodes for that room's open flags); every dialog renders in both layouts. It also keeps the shell's live
  status: `sessionActivityMap` (the current tool/target/context progress each `ChatPanel` reports through
  one stable callback) and `unreadFinished` (a turn that ended while its session was not the shown one),
  feeding the top-bar ticker and the shelf avatars. It also owns the command palette (`paletteOpen` /
  `paletteSection`): a mount-once window listener opens/closes it on `Ctrl/Cmd+K` in both layouts — except
  while an xterm has focus, where the key stays with the terminal (readline kill-line) — and the palette
  runs its items through the same App handlers (session jump, room switch, panel toggles, settings, theme,
  layout). It also owns the shell's toasts (`shellToasts`, pushed on a finished turn, a new needs-input
  prompt and a downloaded update, capped at 3) and Do not disturb (`meow.shell.dnd`, muting toasts and
  pausing the ticker).
- `src/components/` — `Sidebar` (project list; expand a project to see its session rows with a
  status dot and a per-row rename/stop/delete menu, plus a `+` that creates and activates a
  session; a delegated sub-session is indented under its parent with a branch glyph), `SessionPanes`, `Pane`, `SessionTitle`, `EmptyState`,
  `StatusBar`, `TitleBar`, `UpdateDialog`, `UpdateToast`,
  `BrowserDialog`, `InstallGuideDialog`, `browser/` (the built-in browser panel: `BrowserOverlay`, `BrowserToolbar`, `BrowserControlBanner`, `BrowserViewport`, `normalizeUrlInput`), `files/` (the Files panel:
  `FilesOverlay`, `FilesTree`, `file-path`, `tree-filter`, `file-icon`, `git-decorations`, `open-tabs`,
  `line-send-gutter`),
  `processes/` (the Tasks panel: `TasksPanel`),
  `file-content/FileContentView`, `chat/`, `settings/`.
- `src/styles.css` — neutral graphite palette (default; chrome `#111216`, work area `#16171c`, raised cards/menus `#1c1d23`) with a light variant activated via
  `[data-theme="light"]` on `<html>`; every accent token derives from `--ac` (the user's accent). All colors use CSS variables so theme switching is a single
  attribute flip. Spacing on a 4px scale, controls use Tailwind default sizes. Font: Geist (bundled via
  `@fontsource-variable/geist`) for all text, Geist Mono for data/code labels, the JetBrains Mono Nerd Font stack
  (`--font-terminal`) for the terminal. Mono sharing a
  row with UI text is scaled by `--fs-mono-scale` (it reads larger at equal px).
  Theme toggle lives in the Sidebar footer dropdown menu (Sun/Moon icon). Theme preference is
  persisted in `localStorage` (`meow.theme`), default is `dark`.
- `src/right-panels-layout.ts` — pure placement math for the docked right-side grid: `rightPanelsLayout(count)`
  (`cols`/`rows` + one `{ col, row, rowSpan }` per panel, filled column by column so a column's panels spread
  over every row), `placementStyle`, `rightPanelsRowSplits` (the internal row boundaries that get a splitter,
  one per column that really splits there) and `evenRowFractions`. Unit-tested in
  `tests/unit/right-panels-layout.test.ts`; `App` consumes it for the grid template and the row drag.
- `src/theme.ts` — shared theme helpers: `applyTheme` (set `data-theme` on `<html>` from
  localStorage; also re-applies the Windows caption overlay with the current layout's bar height), the
  accent list (`ACCENTS`, `getAccent`, `parseAccent`, `applyAccent` — inline `--ac` on
  `<html>` from `meow.accent` —, `setAccent`) and `watchTheme` (re-apply theme or accent on `storage` events).
  `setTheme`/`subscribeTheme` are the one writer and observable for the theme (Sidebar, top bar, Personalize
  and the palette read it through `useSyncExternalStore`), so every toggle stays in sync. `main.tsx` calls
  `applyTheme`, `applyAccent` and `watchTheme` before first paint.
- `src/layout.ts` — the layout preference (`Layout = 'classic' | 'shell'`, `localStorage` `meow.layout`,
  default `shell`; an explicit `classic` is kept): `getLayout`, `setLayout` (persists and notifies), `subscribeLayout` (same-window
  listeners plus a `storage` listener) and `LAYOUT_TITLE_BAR_HEIGHT` (32 classic / 42 shell) for the
  Windows caption overlay. `App` and `PersonalizeTab` read it through `useSyncExternalStore`.
- `src/shell/` — the shell layout: `ShellRoot` (top bar, shelf and wallpaper around the project's panes),
  `TopBar`, `Shelf`, `Wallpaper`, `shell.css` and the pure `window-manager.ts` / `project-color.ts` —
  see its own AGENTS.md.
- `src/font.ts` — shared font-size helpers: `applyFontSize` (set `font-size` on `<html>`/`<body>`,
  default 13, range 8-40px) and `watchFontSize` (re-apply on `storage` events). `main.tsx` calls both
  before first paint.
- `src/session-guard.ts` — pure `isLastSession(projectPath, sessionId, runtimes, workspaces)`: whether
  removing a session would leave its project with none (the mounted runtime is the truth for an open
  project, the sidebar summary for a project that was never opened). `App.tsx`'s `removeSessionGuarded`
  is its only caller, so the "≥ 1 session per project" invariant is unit-testable.

## Conventions

- All main access goes through `window.api` (typed `AgentApi` from shared). Do not import Node/electron.
- Common UI components: UI popover overlays, action menus, context dropdowns, and value selectors MUST use common components (`src/renderer/src/components/common/BaseDropdown.tsx`, `BaseSelect.tsx`) rather than creating custom overlay positioning or popup logic.
- Browser shortcuts: the native page forwards app-level keys through `onBrowserShortcut`; `Pane.tsx` handles them for the active, non-draft pane only (and `Ctrl/Cmd+Shift+B` in the window listener). The URL bar handles `focus-url`.
- Session layout: `SessionPanes` mounts **every** session of the active project and hides the
  inactive ones with the `hidden` attribute (CSS only). Never unmount or re-key a session on
  switch — doing so stops its run. The active session is tracked in `App` per project path (passed
  to `SessionPanes` as `activeId`/`onActiveChange`).
- Cross-project keep-alive: kept-alive projects stay mounted under `.workspace-hidden`
  (`display: none`) for the same reason — hidden `ChatPanel`s keep consuming ChatEvents.
- Functional components + hooks; declare the `Props` interface in the same file.
- UI labels in English. Use tabular-nums figures when displaying numbers.

## CSS — border-radius & style scope

Lessons learned from the Git panel screen (don't repeat them):

- **`src/styles.css` has a global rule `* { border-radius: var(--radius) }`** — it rounds EVERY element
  unless explicitly overridden. When you want a "square" area (no rounded corners), don't just set
  `border-radius: 0` on each rule — you'll miss some (tab, panel, cell) and easily get the syntax wrong.
- **Standard pattern for a screen/popup that wants square corners:**
  ```css
  /* Top of section: */
  .git-panel * { border-radius: 0; }          /* square everything */
  .git-panel .btn,
  .git-panel .icon-btn { border-radius: var(--radius-sm); }  /* only keep for buttons */
  ```
  Only list the elements that ACTUALLY need rounded corners (buttons, inputs, dropdown content, options...).
- Before editing: check whether the element is being rounded by the `*` rule (`grep "border-radius"` +
  trace the class). Don't assume.
- **Icon-only buttons use `.icon-btn`** (fixed 24 × 24, `border-radius: var(--radius-xs)` = 3px) —
  the sidebar's project `+`/`...` and session-row `...`, plus the session title's `...`. Never `.btn small`
  with a container padding override. `.project-actions .btn` and `.btn.small` are both `(0,2,0)`, so
  source order decides and the override is silently ignored (the project `+`/`...` rendered 34 × 25
  and the old pane header's `...` 31 × 21 with the `.btn` 6px radius before the dedicated class existed).
- **The title bar paints `var(--bg-chat)`** — `.title-bar`, `.title-bar-right` and the Linux window-control buttons share the chat surface, so the header and the conversation read as one panel. On Windows the OS paints the caption strip ~0.5px narrower than the reserved `11.5rem`, so a transparent bar exposed `body`'s radial gradient as a 1px line beside the min/max/close buttons. Don't reintroduce a transparent title bar, and keep `TITLE_BAR_COLORS` on the same token (`window-chrome.test.ts` parses this rule). `.title-bar-brand` (when expanded) and `.sidebar` draw a `--hairline` right border; when collapsed (`.title-bar-brand.collapsed`), it has `background: var(--bg-chat)` to match the chat pane background and `border-right: none`.
- **Dropdowns share the `--menu-*` metric tokens** (`--menu-radius`, `--menu-pad`, `--menu-item-h`,
  `--menu-item-pad-x`, `--menu-icon`). New menu surfaces must consume them, not hardcode padding.
- **Floating menus carry one faint rim, never an outline.** They paint `--bg-menu` (a step above
  `--bg`/`--bg-chat` in BOTH themes), separate from the page by `--shadow-3`, and draw
  `border: 1px solid var(--menu-border)` — a token a step *below* `--hairline` (white 6% dark / black 7%
  light), just enough to separate the menu from the surface behind it. A `--hairline` border read as a
  hard outline against the panels; dropping the border entirely left the menu edge mushy over the
  chat. `menu-surface.test.ts` guards the token, the rim and that it stays fainter than `--hairline`.
- **Chat surfaces share one centered lane** (`--chat-lane-w` = 64rem on `:root`, side inset derived once on `.chat-panel` as
  `--chat-inset`). Transcript, todo card, prompt popup, input card and composer footer sit on that column; the composer and
  todo card keep the inset as padding/margin so their background still reaches the panel edge. The feed also spans the full
  panel (its scrollbar must hug the panel edge) and reserves its scrollbar gutter on both sides
  (`scrollbar-gutter: stable both-edges`) while taking `calc(var(--chat-inset) - var(--scrollbar-w))` as its padding — drop
  that compensation and the transcript rows end a scrollbar width short of the input card. `--scrollbar-w` is the single
  source for that width; the global `*::-webkit-scrollbar` rule consumes it. Guarded by `tests/e2e/chat-lane.spec.ts`.
- **Right-side panels are flush, square surfaces** — no border, radius or shadow. `.right-panels-grid`
  has no padding/gap: its own `--hairline` background shows through the 1px gaps (and 1px left padding),
  which is the only divider between cells and against the chat. A maximized panel is inset `0` on every
  edge. `tests/unit/right-panels-layout.test.ts` guards this.
- **Selector rows use `.menu-item-label` + `.menu-item-check`**, and triggers use `.dropdown-caret`.
  A selector trigger must set `aria-expanded={open}` (the caret's rotation is CSS off that attribute;
  `Dropdown.tsx` does it for `ModePicker`/`VariantPicker`, the other two set it themselves). The check
  column is fixed-width and present on unselected rows too — dropping it there makes labels shift.
  Action menus (project / session / footer / pane / file context) carry a 16px `aria-hidden` icon per
  item plus `.menu-sep` dividers; pickers stay icon-free by design. `Sidebar.tsx`'s `MENU_WIDTH`
  constant must stay in sync with the `.project-menu-dropdown` / `.sidebar-footer-dropdown` CSS
  `min-width` — those menus are positioned from the trigger rect and clamp to it.
- Edit CSS with python when the file uses CRLF (the edit tool won't match strings) — see `tests/*.test.ts`,
  `styles.css` are all CRLF.

## Performance

Lessons from a real chat input lag debugging session (measured with Chromium trace via CDP, no guessing):

- **Limit unnecessary animations**, especially on elements that update frequently (scrolling on every
  token stream, transitions on an input being typed into). Animations run on the UI thread; combined
  with dense re-renders (streaming, continuous keystrokes) this causes noticeable jank. For fast
  repeated updates, use instant scrolling (`scrollIntoView()` without `behavior: 'smooth'`); only use
  smooth scroll for discrete, one-time actions (e.g. a new message fully appearing, not every delta).
- **Long lists (chat feed, tool-call list) must have `content-visibility: auto` on each row**
  (`.chat-msg`, `.tool-call`) + an estimated `contain-intrinsic-size`. Measured in practice: a project
  with ~250 items / ~3000 DOM nodes caused EVERY keystroke in the chat box to trigger a full-page
  layout (~39ms) — the browser needs a synchronous layout to position the text caret
  (`TypingCommand::InsertText`), and that layout spreads across the entire DOM including parts long
  scrolled off-screen if not marked with content-visibility. Adding this property reduced the cost
  ~6-7x (39ms → 5.7ms/keystroke).
- **The main text input field (chat input) uses uncontrolled (ref) instead of controlled
  (`value` + `onChange` + `setState`)**. `setState` on every keystroke forces React to re-render even
  when the content doesn't affect other UI. Read `e.target.value` directly via ref; only `setState`
  when a derived state ACTUALLY changes (e.g. opening/closing the "/" command menu), and bail out by
  returning the same object reference when the value is unchanged so React skips the re-render.
- **Don't optimize before measuring.** `requestAnimationFrame`/`cancelAnimationFrame` are NOT free —
  once tried using rAF to "split" a cheap check (string comparison) out of the input handler, the result
  was SLOWER than the old synchronous version because rAF is a real browser API call, not a no-op.
  Before adding any perf optimization: measure with real tools (CPU profile / Chromium trace via CDP
  `Profiler`/`Tracing`, or Event Timing API `processingStart`/`processingEnd`) — don't guess from a
  familiar pattern and call it done.
- **Callbacks passed down to `memo()`-ized components** (e.g. `ChatPanel`, `FeedMessage`,
  `ToolCallCard`, `CommandMenuItem`) must be stable via `useCallback` with correct dependencies —
  otherwise every re-render of the parent component (including from unrelated state, e.g. polling git
  status every 5s) will force re-renders to cascade down the entire subtree. Row/item components should
  take primitive props, avoiding receiving whole objects whose reference the parent changes every
  render, otherwise `memo()` is ineffective.

## Testing

- No renderer unit tests yet; ensure `npm run typecheck` passes and the e2e smoke test
  (`npm run build && npm run e2e`) doesn't break.