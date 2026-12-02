# Meow Shell Implementation Plan

Status: Tasks 1–10 done

**Goal:** Implement [Meow Shell — Design](../specs/2026-12-02-meow-shell-design.md). Read the spec first; it
holds the exact behavior and is not repeated here. The mockup
([2026-12-02-meow-shell-mockup.html](../brainstorms/2026-12-02-meow-shell-mockup.html)) is the visual
reference for spacing, colors and motion; copy values from its `<style>` block rather than inventing new
ones.

**Tech Stack:** React 19, TypeScript strict, Electron 41, Vitest, Playwright.

## Global Constraints

- Work on branch `feat/meow-shell`. Do not push or merge.
- Commit once per task with a Conventional Commit message. **No `Co-Authored-By` trailer.** Stage files by
  explicit path, never `git add -A`.
- Source code, UI labels, test names and docs are in English. Comments only for non-obvious decisions.
- Menus, popups and selectors use `BaseDropdown` / `BaseSelect` / `BaseModal`. No new custom overlay
  positioning code.
- IPC channels only through `Channels` in `src/shared/ipc.ts`. This plan should need no new channel; if a
  task does, stop and note why in the commit body.
- `SessionPanes` keeps every session mounted; hidden rooms stay mounted like `workspace-hidden` projects
  today. Never unmount a session or a project to hide it.
- The Files panel keeps rendering through its single portal host, so unsaved edits survive moving between
  slots.
- Shell becomes the default in Task 10; until then Classic stays the default so the other e2e specs keep
  testing it.
- Update `AGENTS.md` (`src/renderer/AGENTS.md`, `src/renderer/src/components/AGENTS.md`, new
  `src/renderer/src/shell/AGENTS.md` + sibling `CLAUDE.md` containing `@AGENTS.md`, `tests/e2e/AGENTS.md`
  when e2e changes) and the matching `docs/reference/` pages (`09-ui-guide.md`, `06-data-and-storage.md`
  for new `localStorage` keys, `02-architecture.md` for the shell module) in the same commit as the code,
  editing only the affected entries.

## Verification for every task

```bash
npm run typecheck
npm test
```

Both must pass before committing. E2E needs a build first:

```bash
npm run build
npm run e2e
```

Before Task 1, run the full e2e suite once on a clean build and record the failing tests in this file
under "Baseline". Later tasks must not add failures beyond that list.

Baseline (recorded 2026-12-02 on `7269cfc2`, 12 failed / 71 passed):

- `browser-agent.spec.ts:486` › a non-loopback site needs approval: Deny blocks, session allow lets it through
- `browser-ipc.spec.ts:271` › panel IPC drives bounds, metrics, freeze and logs
- `menus.spec.ts:69` › every menu shares one metric set
- `menus.spec.ts:116` › action menus carry icons, a divider and a path header; pickers do not
- `selectors.spec.ts:66` › selector triggers carry one shared caret that rotates while open
- `selectors.spec.ts:117` › a selected row is bg-active with a trailing tick in a reserved column
- `sidebar-sessions.spec.ts:115` › the project row "+" creates a session that appears in the session list
- `sidebar-sessions.spec.ts:144` › switching sessions does not stop the running one, and only one pane is shown
- `sidebar-sessions.spec.ts:264` › the session row menu deletes a session
- `smoke.spec.ts:29` › settings opens below the title bar and returns to the app
- `smoke.spec.ts:91` › native meow agent renders a chat panel and sends a message
- `smoke.spec.ts:224` › providers screen connects a provider and returns to the app

## Task 1: Visual system

Files: `package.json`, `package-lock.json`, `src/renderer/src/main.tsx`, `src/renderer/src/styles.css`,
`src/renderer/src/theme.ts`, `src/renderer/src/components/settings/PersonalizeTab.tsx`,
`src/main/window-chrome.ts`, `tests/unit/window-chrome.test.ts`, new `tests/unit/theme-accent.test.ts`.

1. Add `@fontsource-variable/geist` and `@fontsource-variable/geist-mono` (`npm install`), import them in
   `main.tsx`, remove the Bricolage and Instrument Sans imports and packages. Set `--font-ui` and
   `--font-mono` to Geist / Geist Mono with the current stacks as fallbacks.
2. Remap the `:root` (dark) and `[data-theme="light"]` tokens to spec 3.1. Keep variable names; add
   `--ac`, `--ac-soft`, `--ac-line`, app color tokens and the light-mode darker shades. Point the
   existing `--accent*`, `--focus-ring` and `--status-bg` variables at `--ac`.
3. `theme.ts`: `Accent` type, `ACCENTS` list, `getAccent()`, `applyAccent()` (inline `--ac` on
   `<html>`, `localStorage` `meow.accent`, default Indigo), applied at startup next to `applyTheme`, and
   kept in sync across windows through the existing `storage` listener.
4. Personalize tab: accent swatches (5) under the theme cards, using existing card/grid styles.
5. `window-chrome.ts`: overlay `color` = each theme's top-bar color, `symbolColor` = text dim; update the
   test so it reads the new `styles.css` tokens.
6. Walk the classic UI in both themes (sidebar, chat, every panel, settings, dialogs) and fix contrast
   regressions with token changes first, selector edits second.
7. Unit test: accent parse/default/invalid value, `applyAccent` sets the variable.

Commit: `feat(ui): new visual system with Geist and accent colors`

## Task 2: Window manager core

Files: new `src/renderer/src/shell/window-manager.ts`, new `src/renderer/src/shell/project-color.ts`, new
`tests/unit/shell-window-manager.test.ts`, new `tests/unit/shell-project-color.test.ts`.

1. Pure module, no React. Types: `WindowKind` (spec 3.4 table), `WindowGeom` (fractions of the work
   area), `WindowState` (`geom`, `prev`, `mode: 'normal' | 'max' | 'snap-left' | 'snap-right'`,
   `minimized`, `z`), `RoomWindows` (`Record<WindowKind, WindowState>` + `focused`).
2. Reducer actions: `open`, `close`, `focus`, `minimize`, `restore`, `toggleMax`, `snap`, `move`,
   `resize`, `dragStartFromMax` (restore size under the cursor), `clampAll`. Default placement and cascade
   from spec 3.4.
3. `toPixels` / `fromPixels` helpers for a given work-area rect; `serialize` / `parse` for
   `meow.shell.windows.<projectPath>` with defaults on bad input.
4. `projectColor(path)` stable hash into the six colors.
5. Tests for every action and edge listed in spec section 4.

Commit: `feat(shell): add the window manager state model`

## Task 3: Shell skeleton and layout setting

Files: `App.tsx`, `PersonalizeTab.tsx`, `theme.ts` (or new `layout.ts`), new `shell/ShellRoot.tsx`,
`shell/TopBar.tsx`, `shell/Shelf.tsx`, `shell/Wallpaper.tsx`, `shell/shell.css` (imported from
`main.tsx`), `src/main/window-chrome.ts` (overlay height), `tests/unit/window-chrome.test.ts`.

1. `meow.layout` (`classic` default) with a Layout selector in Personalize (`BaseSelect`). Switching goes
   through the existing Files unsaved-changes confirm.
2. `App` renders `<ShellRoot>` instead of the sidebar/main/status-bar tree when the layout is `shell`,
   passing the same state and handlers (group them into one props object instead of duplicating 30
   props twice).
3. Top bar: rooms (open, reorder, context menu, `+`, running count, waiting dot), clock, theme toggle,
   Git chip, browser status dot, update badge, placeholder for the ticker and the Search button. Drag
   region and per-platform reservations from spec 3.3; raise the Windows overlay height to 42 px only
   in the shell layout (re-apply on layout switch).
4. Shelf with logo, app launchers (wired in Task 4) and user menu (Settings, Providers, Check for
   updates, Layout → Classic).
5. Wallpaper with room glow. Switching rooms calls the existing `openWorkspace` path so runtimes and
   keep-alive behave exactly as in classic.

Commit: `feat(shell): add the shell layout with top bar, shelf and wallpaper`

## Task 4: Windows hosting the existing panels

Files: new `shell/ShellWindow.tsx`, new `shell/WindowLayer.tsx`, new `components/SessionList.tsx`,
`components/Sidebar.tsx`, `App.tsx`, `shell/Shelf.tsx`, `shell/shell.css`.

1. Extract the per-project session list (rows, status dots, sub-session indent, row menu, `+`) from
   `Sidebar` into `SessionList`; `Sidebar` uses it unchanged in behavior.
2. `ShellWindow`: frame, controls, drag/resize/snap with pointer capture and the snap preview,
   double-click maximize, keyboard snaps, running scan line. Geometry from the reducer; persisted per
   room on change (debounced).
3. `WindowLayer` per room: maps open flags from `panelsByPath`, `sessionPanelsMap`, preview and sub-agent
   state to windows. Opening/closing a window writes those same flags, so the chat toolbar buttons and
   the agent (browser) keep working without changes. Pass `full={false}` and hide each panel's own
   expand button in the shell.
4. Chat window = `SessionList` rail + `SessionPanes` + context breakdown. It cannot be closed, only
   minimized.
5. Files window renders into the existing portal host. Empty-room card when a room has no open window.
6. Shelf launchers: open/restore/focus/minimize per spec 3.3.

Commit: `feat(shell): host chat and tool panels in movable windows`

## Task 5: Browser view in floating windows

Files: `components/common/useBrowserOcclusion.ts`, `components/browser/BrowserViewport.tsx`,
`shell/WindowLayer.tsx`, new `shell/browser-occlusion.ts`, new `tests/unit/shell-browser-occlusion.test.ts`.

1. Pure `browserCovered(windows, browserKind)` returning whether any higher window intersects the
   browser content rect; unit-test overlap, touching edges, minimized windows above, other rooms.
2. `WindowLayer` adds an `overlay` occlusion reason while covered, while any interaction or transition
   involving the browser or a window above it is in progress, and a `cover` reason when minimized or in
   another room.
3. `BrowserViewport` re-reports bounds after every geometry change and after transitions end.
4. Manual check: drag a window over the browser, snap, maximize, minimize, switch rooms, open the
   palette and a dropdown on top. The native view must never paint over another window.

Commit: `feat(shell): keep the native browser view under shell windows`

## Task 6: Live session status

Files: new `shell/session-activity.ts`, `shell/Shelf.tsx`, `shell/TopBar.tsx`, new `shell/Ticker.tsx`,
`App.tsx`, possibly `components/chat/ChatPanel.tsx`, new `tests/unit/shell-session-activity.test.ts`.

1. Find where the renderer already knows each session's status, current tool call and cost (runtimes,
   `needsInput`, `ChatPanel` state). If tool/cost live only inside `ChatPanel`, lift them with a callback
   into an App-level map keyed by agent id; do not add IPC.
2. `session-activity.ts`: derive ticker items and shelf avatars (code, color, status, unread-finished)
   from that map; unit-test it.
3. Shelf SESSIONS section and the top-bar ticker per spec 3.3; finished-unread clears when the session
   is shown.

Commit: `feat(shell): show running sessions on the shelf and in the top bar`

## Task 7: Command palette

Files: new `shell/CommandPalette.tsx`, new `shell/palette-items.ts`, `App.tsx`, `shell/TopBar.tsx`,
new `tests/unit/shell-palette-items.test.ts`.

1. `palette-items.ts` builds and filters the three sections; unit-test matching and ordering.
2. `CommandPalette` on `BaseModal`, keyboard navigation, runs the item and closes.
3. Global `Ctrl+K` / `Cmd+K` in both layouts. First search the renderer for an existing binding of that
   key and resolve any clash.

Commit: `feat: add a command palette for sessions, actions and projects`

## Task 8: Toasts, quick settings, widgets

Files: new `shell/Toasts.tsx`, new `shell/QuickSettings.tsx`, new `shell/Widgets.tsx`, `App.tsx`,
`shell/TopBar.tsx`, `shell/shell.css`.

1. Toasts per spec 3.7, fed from Task 6's activity map and the updater status. In the shell they replace
   `UpdateToast`.
2. Quick settings on `BaseDropdown`: theme, accent, Do not disturb, plus switches for existing settings.
   Read the settings store first and list the chosen ones in the commit body.
3. Widgets per spec 3.3, hidden below 1280 px or when a window is maximized.
4. Reduced motion: one media query in `shell.css` that disables transitions, the ticker and the scan line.

Commit: `feat(shell): add toasts, quick settings and desktop widgets`

## Task 9: E2E and docs

Files: new `tests/e2e/shell.spec.ts`, `tests/e2e/AGENTS.md`, `docs/reference/*`, `AGENTS.md` files,
`README.md` if it shows screenshots or describes the layout.

1. `shell.spec.ts` per spec section 4, seeded like `tests/e2e/sidebar-sessions.spec.ts` (temp
   `MEOW_USER_DATA`, `workspaces.json`, two temp projects) plus `meow.layout=shell` in localStorage.
2. Full e2e run; compare with the baseline.
3. Re-read every reference page touched by Tasks 1–8 and fix anything still describing One Dark, the
   status bar as the only Git entry, or the docked grid as the only layout.

Commit: `test(shell): cover the shell layout end to end`

## Task 10: make Shell the default layout

Done after the user confirmed (spec section 5): `parseLayout` defaults to `shell` (only an explicit
`'classic'` keeps Classic), the classic e2e specs opt back in through `tests/e2e/helpers/layout.ts`, and
README/reference/AGENTS docs describe the shell as the default. No changelog file: the release notes are
generated from the commit log.
