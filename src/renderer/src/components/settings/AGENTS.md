# AGENTS.md — src/renderer/src/components/settings

The Settings dialog: a centered popup modal (size `xl`, `BaseModal` shell) editing the non-provider parts of the `meow.json`-backed `MeowSettings` object.
Reads via `window.api.getSettings()`, saves via `saveSettings(settings)`; changes propagate to the
main process config.

## Key files

| File | Responsibility |
|---|---|
| `SettingsDialog.tsx` | Centered modal popup (size `xl` via `BaseModal` shell): loads settings/MCP status/provider catalog, vertical tab switching, `patch()` draft state, save flow. Debounced auto-save (`saveSettings` can be slow — it reloads agents/MCP), and the normalized save result is only adopted if the draft hasn't changed while the save was in flight so edits made during a save are never clobbered. |
| `ProvidersTab.tsx` | Provider management tab, list on the left and the selected provider on the right. Connection card: API key (a saved key is never shown; "Change key" replaces it), address, type, **Test connection** (`testProvider`, uses what is being typed) and a Save / Discard bar that appears only for unsaved changes. Models card: sync, add by name, remove, and an **Accepts images** switch per model, saved in `imageModels` only where it differs from the catalog. Disconnect asks inline. "Add provider" (also shown when nothing is connected) opens the add form in the same place: pick a service or a custom address, then paste the key. Calls `onFlush` before any provider action so pending draft edits are not lost. |
| `CliAgentsTab.tsx` | "Antigravity CLI" settings tab ("Intelligence" group): a readiness page with nothing to configure. Runs `checkCli` on open (installed, version) and offers Check again, Run test (`testCli`, a one-line prompt that proves the sign-in works) and the install command when `agy` is missing. `CliStatusCard`/`checkRows` are pure and exported for tests. |
| `BrowserTab.tsx` | Which browser the agent uses (Built-in / My Chrome), site approval and clearing data for the built-in one, extension status, install steps, folder and trusted extensions for Chrome. |
| `PermissionsTab.tsx` | Tool permission rules (allow/ask/deny). The gated browser tools (`browser_evaluate`, `browser_click`, `browser_type`, `browser_select`) have their own rows: with no explicit rule they show Ask (their in-page gate asks even though `browser_*: allow` runs the tool), and Allow writes the explicit per-tool rule that makes `isPreapproved` skip the gate; picking Allow on `browser_*` writes all four explicit allows, Ask/Deny drops them. |
| `McpTab.tsx` | MCP server configs + connection status: redesigned with server cards (HTTP vs Stdio command), status badges, exposed tools summary chips, empty state card, test connections button, server editing modal, JSON header paste import, and transport mode selection (Auto SSE/HTTP, SSE, Streamable HTTP). |
| `ContextTab.tsx` | Context/compaction settings: cards, 2-column grid layout, `Switch` rows for on/off options, and collapsible Advanced compaction tuning section. Clearing "Max steps per turn" saves `maxSteps: 0` (unlimited). |
| `CommandsTab.tsx` | Slash-command editor (project-level). "+ Add command" button in header (top). Displays delete button only for custom user commands (`!builtIn` and not `system`). |
| `PersonalizeTab.tsx` | App-wide language, font size & theme controls: theme-compatible background cards, interface-language picker (English / Tiếng Việt — applies at once through the i18n store, then persists through `patch()`), Color Theme selector (two large preview cards for the Bento pair, `ThemePreview`, above a grid of the other eleven), font size preset buttons (10px–20px, `13px — Default`), and live text preview box; listens for `FONT_SIZE_EVENT` so Ctrl+wheel zoom updates the readout while the tab is open. |
| `UpdatesTab.tsx` | Update channel + check/install: one card with status badges, progress bar, and version info. Copy reflects the background flow: downloads happen automatically and install on quit, with "Restart Now" as the early-apply shortcut. |
| `ExternalTab.tsx` | External delegation tab ("Controls & Context" group): enable/disable the loopback API, status line, config file path, CLI path, copy token (clipboard write happens in main, the token is never sent to the renderer), regenerate token (shows a confirmation notice), and install the Claude skill. Uses `window.api.getExternalApiStatus/setExternalApiEnabled/copyExternalApiToken/regenerateExternalApiToken/installClaudeSkill/onExternalApiStatus`. |
| `ComputerTab.tsx` | Computer use tab ("Controls & Context" group, Windows only through `TabItem.platform`): on/off with a `ConfirmDialog` that states the risks each time it is turned on, whether the helper works, whether Meow works with the user's mouse and keyboard (`mode`) and minimizes other apps meanwhile (`hideOtherApps`), whether it draws over the window in use (`showPointer`), and the denied apps picked from the installed ones (`listComputerApps`, called only while it is on). |
| `Modal.tsx` | Inner settings modal wrapper wrapping `BaseModal` with standard Cancel/Save footer actions. |

## Conventions

- `MeowSettings` shape lives in `src/shared/types.ts`; adding a setting touches shared types + `src/main/agent/config.ts` normalize + this dialog.
- Edits go through `patch()` on a draft — nothing writes until Save; `saveSettings` returns the normalized settings.
- Type and controls: four sizes only — page title, group title, body, note (`--set-page`, `--set-group`, `--fs-md`, `--set-note`) — and one control height (`--set-ctl`), set in one block at the end of `styles.css`. A new tab uses `.settings-card`, `.settings-item`, `.settings-note` and `.btn` instead of its own font sizes.
- UI labels are English source text wrapped in `t()` from `src/renderer/src/i18n` (see `src/renderer/src/i18n/AGENTS.md`); a new label also needs its `vi` entry in the matching fragment.
