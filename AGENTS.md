# AGENTS.md

Meow Coding — desktop app (Electron + React) built around a single native "meow" coding agent. The
parallel unit is a **session** (the UI term): one chat per session, listed per project in the sidebar
and rendered in its pane, with only the selected session shown while the others keep running. Sessions
are backed by the internal `agent` runtime — the backend keeps the identifier `agent`, the UI
vocabulary is "session".

## Technology

- Electron 41 + electron-vite 5 + React 19 + TypeScript (strict).
- PTY: `@lydell/node-pty` (runtime parked, still shipped); terminal UI: `@xterm/xterm` +
  `@xterm/addon-fit` — used by the session terminal panel.
- Test: Vitest (unit + integration), Playwright (e2e).

## Structure

3 separate processes, communicating via a centralized IPC contract:

- `src/main` — main process: PTY, stores, services, IPC handlers, app lifecycle.
- `src/preload` — contextBridge, expose `window.api` (implement `AgentApi`).
- `src/renderer` — React UI: sidebar with per-project session rows, session panes + native-agent chat.
- `src/shared` — shared types + IPC contract. **DO NOT** import Node/Electron here.
- `src/browser-extension` — Chrome MV3 extension (built separately with esbuild → `out/browser-extension`,
  copy to `userData/browser-extension/` to Load unpacked on a real Chrome profile).
- `src/main/computer` — computer use on Windows (in progress): app approvals, tiers, coordinates, full control, helper process.
- `sidecars/meow-desktop/windows` — the helper `meow-desktop.exe` (C# 5, built with the `csc.exe` that ships in Windows).
- `src/main/browser` — built-in browser (Electron tab host, `EmbeddedBrowser`, CDP commands) + backend router + BrowserBridge (local WS server + extension approval) + Chrome launcher/install guide.

Alias `@shared` → `src/shared` (configured in electron.vite.config.ts, vitest.config.ts, tsconfig).

## Commands

- `npm run dev` — run dev (electron-vite; pre-hook auto-builds the extension).
- `npm run build` / `npm run start` — build / preview (pre-hook auto-builds the extension).
- `npm test` — unit + integration (Vitest).
- `npm run typecheck` — tsc node + web + extension.
- `npm run build:extension` — build Chrome extension (esbuild → `out/browser-extension`).
- `npm run build:desktop-helper` — build the computer use helper → `out/desktop-helper` (Windows only; runs before dev, build and dist).
- `npm run smoke:desktop-helper` — check the helper against two test windows it opens itself (Windows only; run after changing `sidecars/meow-desktop`).
- `npm run e2e` — Playwright smoke (requires `npm run build` first).
- `npm run dist` / `dist:dir` / `dist:linux` / `dist:mac` — package via electron-builder.
- `npm run check:i18n` — verify every `t('…')` key has a Vietnamese entry (or is listed in
  `scripts/i18n-ignore.txt`) and that the fragments have no conflicting keys.
- `npm run regen:models` — regenerate `src/main/models-snapshot.json`.
- `npm run regen:logo` — rasterize the logo SVGs into every icon PNG.

## Windows setup

- After `npm install`, if missing native binding for node-pty:
  `npx @electron/rebuild -f -w @lydell/node-pty`.
- node-pty uses prebuilds; do not modify node-pty code directly.
- On Windows (ConPTY), non-`.exe` commands (opencode, claude, ... are just `.cmd` shims) must be wrapped
  through `cmd.exe` — see `buildSpawnCommand` in `src/main/pty-manager.ts`. Do not break this logic.

## Conventions

- IPC: **do not hardcode** channel strings; only use `Channels` from `src/shared/ipc.ts`.
- Persistent data: `userData/workspaces.json`; per-agent logs in `userData/logs/<agentId>.log`.
- The native "meow" agent is the only agent kind the UI creates; session terminals are back as a
  per-session pane tab backed by a dedicated `PtyManager` (the parked agent PTY channels are still deferred).
- Only the main process may spawn/kill processes; the renderer accesses everything via `window.api`.
- Security: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: false`. Do not expose
  `ipcRenderer` to the window.
- Language: source code, specs, implementation plans, and any project documentation (README, docs/,
  AGENTS.md, changelogs) are English. UI labels are written in English in the source and rendered
  through `t()` from `src/renderer/src/i18n` (English source + Tiếng Việt dictionary). The tray menu
  and OS notifications go through `src/main/i18n.ts`; the `[meow]` marker stays, its text is
  translated. Logs and agent-facing text stay English.
- Do not add unnecessary comments; only comment when explaining a complex decision (e.g. Windows shim, tree-kill).
- Git commits: **do not** add a `Co-Authored-By` trailer to commit messages.
- Agent exits must be handled: kill the entire process tree (`tree-kill`), no orphan processes.
- Browser bridge: only bind `127.0.0.1` (do not expose to the network), an approved extension id required before accepting
  commands; runs on the user's **real** Chrome profile — do not create a separate profile per project.
- Built-in browser: the default backend. Its cookies live in the `persist:meow-browser` Chromium partition under
  `userData/Partitions/` — that is **not** a Chrome profile and must never be pointed at the user's Chrome data. The
  bridge rules above are unchanged for the Chrome backend.
- Custom agents live in `.meow/agents/*.md` (project) or `userData/agents/*.md` (user);
  frontmatter takes `name`, `description`, `tools`, `model`, `deny`, `ask`. There is no `allow` key —
  an agent file can only narrow what the user's own permission rules already grant.
- Common UI components: UI popups, dropdown menus, and option selectors MUST use common components (`src/renderer/src/components/common/BaseDropdown.tsx`, `BaseSelect.tsx`) rather than recreating custom overlay/positioning logic.

## Required testing before completion

- `npm run typecheck` passes.
- `npm test` passes.
- `npm run check:i18n` passes when the change touches UI text.
- If affecting e2e: `npm run build && npm run e2e`.

## Docs

- `docs/reference` — full system reference for agents/LLMs (product, architecture, agent runtime, tools,
  IPC, storage, providers, integrations, UI, build/release, conventions). Start at `docs/reference/README.md`.
- `docs/superpowers/specs` — design specs; `docs/superpowers/plans` — implementation plans.
- `docs/changelogs/changelog-format.md` — changelog format between versions (reused each release).
- Workflow: brainstorm → spec → plan → execute (details in existing docs).

## AGENTS.md — Documentation Sync Rule

Each module directory has an `AGENTS.md` file describing its purpose, status, key files, API endpoints, dependencies, and TODOs. A sibling `CLAUDE.md` only contains `@AGENTS.md` (Claude Code import syntax).

**ALWAYS** update `AGENTS.md` when any of the following changes occur:
- New or changed business logic (endpoints, service methods, DTOs)
- File structure changes (adding/removing/renaming key files)
- Status changes (SKELETON → PARTIAL → IMPLEMENTED)
- New or changed dependencies (entities, modules, packages)
- TODOs completed or new TODOs to add

Principle: **Code changes → AGENTS.md updated before commit.**

**Feature/architecture/system changes also require updating `docs/reference/`.** When you add or change
a feature, an architecture piece, an agent tool, an IPC channel, a setting, a storage format, or any
behavior a reference page describes, update the matching `docs/reference/<NN>-*.md` page in the same
commit — see [11.3](docs/reference/11-conventions-and-pitfalls.md#113-documentation-sync-rule).

When updating any `AGENTS.md` file:
- **ONLY** modify the entries that reflect the code, structure, status, dependency, endpoint, or TODO items that were actually changed or newly added.
- **DO NOT** rewrite the whole file, **DO NOT** "clean up" unrelated sections, and **DO NOT** change wording just because you prefer different phrasing when the current meaning is still correct.
- **DO NOT** change the existing file format on your own, including heading levels, section order, bullet style, checkbox style, tables, label conventions, indentation, line spacing, and the presentation conventions already used in that specific file.
- If new information must be added, insert it into the correct section using the existing format instead of restructuring the whole file.
- If an existing entry is not affected by the code change, leave it unchanged.
- If the current format seems imperfect but is still consistent, **prefer preserving it**; only adjust formatting when the user explicitly asks for that specific file.