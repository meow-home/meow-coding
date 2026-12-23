# Bento Light / Bento Dark themes — implementation plan

Goal: add two themes, `bento-light` and `bento-dark`, matching the approved mockups in
`docs/superpowers/specs/bento-mockups/*.html` (static HTML, 1600x1000; read the inline styles for exact
values; `MainDark.html` shows the dark palette on the same markup). The eleven existing themes must not
change visually.

## Design rules

1. **No borders and no shadows.** Regions, cards, controls and text separate by background and ink contrast
   only. Keep a visible `:focus-visible` outline.
2. **Surface ladder:** canvas `--bg` > panel `--bg-chat` / `--bg-sidebar` > card `--bg-raised` > control
   `--bg-active`. A row inside a card goes back to the panel color.
3. **Radii:** floating panels 28px, cards 22px, composer 24px, rows 14px, buttons/chips/tabs full pill.
4. **Floating layout:** sidebar, chat and pane are separate rounded panels on the canvas with gaps
   (about 12-16px). Title bar and status bar have no surface of their own: they paint the canvas.
5. **The open pane is one colored sheet** (`--bg-pane`) running from the top of the window (tab strip,
   title-bar tools, caption-button area) to the bottom of the pane. When the pane is closed, the title bar
   area returns to the canvas color.
6. Hue meaning: blue = primary/selected, violet = sub-agent and Build mode, amber = needs approval,
   red = stop/delete, green = done/added, cyan = search/read.
7. All rules are scoped `[data-theme^="bento"]`; palettes live in `[data-theme="bento-light"]` and
   `[data-theme="bento-dark"]`. Sizes in rem (root is 12px by default: 28px = 2.333333rem).

## Palettes

| token | light | dark |
| --- | --- | --- |
| `--bg` (canvas) | #e4e9f5 | #090c18 |
| `--bg-chat`, `--bg-sidebar`, `--bg-panel` | #ffffff | #151a2e |
| `--bg-raised`, `--bg-input`, `--bg-bubble`, `--bg-code` | #f0f3fa | #1f2640 |
| `--bg-active`, `--bg-hover`, `--bg-input-hover`, `--bg-elevated` | #dde4f5 | #2b3454 |
| `--bg-menu` | #d3ddf8 | #323d66 |
| `--menu-active` (selected menu row) | #ffffff | #46538a |
| `--bg-pane` (new) | #d6ccfb | #2c2560 |
| `--pane-ink-dim` (new, inactive ink on the pane sheet) | #453c70 | #cdc4f5 |
| `--text`, `--chat-text` | #12162b | #edf0fc |
| `--text-dim` | #4a5270 | #b4bcda |
| `--text-faint` | #5f6784 | #96a0c4 |
| `--accent`, `--bg-bubble-user` | #2f49e0 | #4c63f5 |
| `--accent-hover` | #2338b5 | #3a50e6 |
| `--on-accent` | #ffffff | #ffffff |
| `--accent-dim` (soft fill) / `--accent-strong` (ink on it) | #d5deff / #1e3fae | #28346e / #bacbff |
| blue tint / ink | #dbe6ff / #1e3fae | #22305f / #bacbff |
| violet tint / ink | #e8e1ff / #5430b8 | #35295f / #d6c9ff |
| cyan tint / ink | #d0effc / #0a5775 | #133d53 / #a8e4fc |
| green tint / ink (`--git-diff-add` / `--green`) | #d3f4e3 / #0a5f40 | #143f35 / #96edc7 |
| red tint / ink (`--git-diff-del` / `--red`) | #ffe0e5 / #a01c36 | #4b2136 / #ffbac6 |
| amber tint / ink (`--yellow`) | #ffe9bf / #6e4400 | #473519 / #ffd794 |

Name the tints `--tint-blue`, `--ink-blue`, ... and define them in both blocks. Every other token the light
block defines must be defined too (`tests/unit/theme-tokens.test.ts`). `--hairline` and `--hairline-strong`
are `rgba(18, 22, 43, 0.001)` and `--menu-border` is `rgba(18, 22, 43, 0)`: this removes hairline borders
everywhere at once and still satisfies `menu-surface.test.ts`. Shadow tokens use a zero-size shadow
(`0 0 0 transparent`). Because hairlines vanish, find everything that relied on one to be visible (unchecked
checkboxes, switches, text inputs, table cells, menu separators, splitters) and give it a background step.

## Task 1 — register the themes, palettes, structural skin

Files: `package.json`, `package-lock.json`, `src/shared/types.ts`, `src/main/window-chrome.ts`,
`src/renderer/src/theme.ts`, `src/renderer/src/styles.css`,
`src/renderer/src/components/chat/highlight.ts`,
`src/renderer/src/components/file-content/FileContentView.tsx`, `src/renderer/src/i18n/vi/settings.ts`,
theme unit tests, `src/renderer/AGENTS.md`, `docs/reference/06-data-and-storage.md`,
`docs/reference/09-ui-guide.md`.

- Font: `npm install @fontsource-variable/plus-jakarta-sans`, `@import` its CSS in `styles.css` next to
  katex (the package must emit self-hosted woff2 including the `vietnamese` subset; CSP is `'self'`).
  Only bento sets `--font-ui: 'Plus Jakarta Sans Variable', 'Segoe UI Variable', 'Segoe UI', system-ui,
  sans-serif`. Do not change the mono face.
- `AppTheme` gains both ids. `THEME_OPTIONS` lists Bento Light and Bento Dark FIRST; `themeOption()` must keep
  falling back to `dark` (find it by id, no longer `THEME_OPTIONS[0]`), and the default stays `dark`.
  Descriptions: 'Rounded panels, no borders, soft color tiles.' and 'The same rounded panels on night blue.'
  with Vietnamese entries. Swatches: canvas, accent, pane color.
- Windows caption strip: use a fully transparent overlay (`#00000000`) for both ids with `symbolColor` = the theme's
  `--text`, so the strip shows whatever the page paints below it (canvas, or the pane sheet when open).
  Extend `window-chrome.test.ts`: the bento ids expect the transparent color rather than the surface token.
  Paint `.title-bar`, `.title-bar-right` accordingly under bento (canvas; `--bg-pane` when `.pane-open`).
- `highlight.ts` `LIGHT_THEMES`, `FileContentView.tsx` `LIGHT_EDITOR_THEMES` include `bento-light`; the CodeMirror
  surface and gutter follow the card color.
- Structural rules to cover (compare each with the mockups): title bar, brand, session title, pane tabs, title
  bar tools, sidebar (soft-blue pill "New session", session rows with solid accent selection, sub-sessions,
  footer pills), collapsed sidebar rail and popover, chat feed, user bubble (radius 24/24/8/24px, solid accent;
  collapsed bubble fade must match), tool summary lines and tool cards, sub-agent card (violet), running
  tasks card (Task 2 reduces it to one row, so style only its surface now), todo card (current item on `--accent-dim`), queue card, permission prompt (amber) and question
  prompt, error card, composer with pill pickers, round send button and red-tint stop button, footer,
  attachments, pane sheet with Files, Git (diff lines as rounded tint rows), Terminal, Browser, Tasks and
  sub-agent bodies, pane launcher, maximized pane, status bar, dropdown menus, modals (28-36px radius, scrim),
  settings dialog, git history, update toast, context panel, markdown (tables as zebra rows, no lines).
- `.workspace-pane, .workspace-pane *` squares the pane; bento must round it back deliberately.
- The title-bar slot width is measured by `WorkspacePane.syncStripHost` from the pane's left edge: keep that left
  edge aligned with the sheet, and keep window buttons clickable (nothing above the caption strip).
- Never use `!important` unless overriding an existing one.

## Task 2 — collapse the background tasks card to one count card (all themes)

User request (2026-12-23): the conversation shows ONE card with the number of running background tasks;
clicking it opens the Tasks pane. No task rows, no "Done" row and no "Stop all" in the conversation.

Files: `src/renderer/src/components/chat/BackgroundTasksCard.tsx`, `styles.css`, the Vietnamese fragment holding the
card's strings, `tests/unit/background-tasks-card.test.tsx`, `src/renderer/src/components/chat/AGENTS.md`,
`docs/reference/09-ui-guide.md`; `processes/TasksPanel.tsx` (+ its test) only if "Stop all" is missing there.

- The card is a single `<button className="chat-tasks">`: icon, "{count} background tasks running" (singular form for
  1; Vietnamese "{count} tác vụ nền đang chạy"), a running dot, a chevron. Count = running sub-agents + shells
  (`status === 'running'`) + monitors (`status === 'watching'`), exactly as today.
- Click, Enter or Space calls `onOpenPane()` with no arguments, so the pane opens on the running list and no row is expanded.
- It renders nothing when the count is 0, as today, and keeps its stable place in the feed.
- Drop the one-second `now` ticker, `TaskRow`, `stopRow`, `stopAll` and every CSS rule and string only they used
  (including per-theme `.chat-tasks-*` rules). Keep the `monitorsChanged` refresh and the sub-agent store.
- "Stop all" must stay reachable: if the Tasks pane's Running section has no such button, move it there.
- Visual: see `Main.html`. The other themes keep their own card surface, border and radius.

## Task 3 — new-session welcome and settings previews

Files: new `src/renderer/src/components/chat/SessionWelcome.tsx`, `ChatPanel.tsx`,
`settings/PersonalizeTab.tsx`, `styles.css`, `src/renderer/src/i18n/vi/chat.ts`, `i18n/vi/settings.ts`,
a new unit test, the matching AGENTS.md files and `docs/reference/09-ui-guide.md`.

- `SessionWelcome` renders inside the feed area of a DRAFT session while its feed is empty. It is
  `display: none` by default and shown only under `[data-theme^="bento"]`, so old themes keep their blank draft.
  Layout per `NewLight.html`: blue hero ("What are we coding today?" / "Hôm nay mình code gì nào?"), the
  illustration tile, three suggestion tiles (Fix a bug / Add a feature / Understand the code). Do not duplicate
  the project picker: the composer footer already has it, so the hero shows no picker.
- A tile click puts starter text in the composer through the existing `ChatInputHandle.insertText` and focuses
  it; it never sends. Starter texts go through `t()`.
- It must fit without breaking at narrow widths and short windows: container queries; drop the illustration,
  then the tile art, then stack; the feed scrolls as a last resort.
- `PersonalizeTab`: the two Bento options render as two large cards with a mini SVG preview above the remaining themes,
  per `SettingsLight.html`. This applies in every theme, so it must use tokens. Replace the "Eleven themes…" text
  with a "Thirteen themes…" one and its Vietnamese entry.

## Verification

- `npm run typecheck`
- `npm test`
- `npm run check:i18n`
- `npm run build` then `npx playwright test tests/e2e/pane-tabs.spec.ts tests/e2e/chat-lane.spec.ts tests/e2e/menus.spec.ts tests/e2e/smoke.spec.ts tests/e2e/new-session-project-picker.spec.ts`
