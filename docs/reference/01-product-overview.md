# 01 — Product Overview

## 1.1 Problem and positioning

Developers increasingly drive their work through *CLI coding agents* — `opencode`, `claude`,
`aider` and similar. Each of these runs in its own terminal, holds its own conversation, and does
not know about the others. Running three of them across two projects means juggling six terminal
windows, six sets of logs, and no shared view of what changed.

**Meow Coding** solves that by making the agent the unit of work instead of the terminal:

1. **A single window hosting many sessions.** Each session occupies a pane; create, rename, stop or
   delete one from its sidebar row, or push it to the background. Every session stays mounted, so the
   ones you are not looking at keep running.
2. **A first-party agent that is not a black box.** Because most CLI agents cannot be instrumented,
   Meow ships its **native "Meow" agent**: the same class of coding agent, but implemented in-app so
   its transcript, tool calls, permissions, cost, context usage and file edits are all visible and
   controllable inside the UI.
3. **Project-centric ergonomics.** Workspaces map to git project folders. Git status, a file tree,
   a Git tab, and an "artifacts" list of files the agents touched are always one click away.

## 1.2 Primary users

| User | What they do with it |
|---|---|
| Solo developer | Runs the native Meow agent on one project; occasionally keeps a second session running in parallel |
| Multi-project developer | Keeps several workspaces; switches between them; leaves background agents working |
| Agent power user | Configures providers, model variants, permissions, MCP servers, custom slash commands, custom agents and custom tools |
| Team lead / reviewer | Uses plan mode, the `/review` command and a read-only `task` subagent for analysis |

## 1.3 Feature inventory

Grouped by business capability. Each row names the primary implementation site so an agent can jump
straight to the code.

### Workspaces & panes

| Capability | Behavior | Implementation |
|---|---|---|
| Add workspace | Pick a folder; persisted in `userData/workspaces.json`; no session is created — the project opens on a draft session and its `meow` agent is materialized on the first prompt | `src/main/workspace-store.ts`, `Channels.WorkspaceAdd` |
| Open workspace | Registers native agents synchronously (so chat mounts instantly), then loads tools/MCP off the critical path | `MainApp.openWorkspace` / `prepareWorkspace` |
| Session panes | Every session of the active project has a pane and stays mounted; the selected one is shown (inactive ones are hidden, never unmounted) | `SessionPanes.tsx` |
| Session title | Status dot (spawning/running/idle/exited/stopped/error) and name in the window title bar, with the session's `⋮` menu; branch, push state (`↑`/`↓`) and changed-file count live in the chip under the composer | `SessionTitle.tsx`, `BranchChip.tsx`, `git-status-service.ts` |
| Background agents | An agent can be moved to the background and keeps running; listed as rows in the Tasks pane tab with the other async work | `Channels.AgentSetBackground`, `processes/TasksPanel.tsx` |
| Idle / exit alerts | Idle alert after 5 minutes without output; exit alert classified by exit code | `alert-service.ts` |
| Per-agent logs | Every byte of PTY output appended to `userData/logs/<agentId>.log` | `log-manager.ts` |

### Native Meow agent

| Capability | Behavior | Implementation |
|---|---|---|
| Chat turn loop | Streams text/reasoning deltas, executes tool calls, enforces permissions, honors abort | `src/main/agent/loop.ts` |
| Tool registry | `bash`, `read`, `write`, `edit`, `apply-patch`, `glob`, `grep`, `git`, `question`, `todowrite`, `task`, `revert`, `skill`, `webfetch`, `websearch`, `lsp`, `office`, `browser_*` | `src/main/agent/tools/` |
| Permissions | Per-tool `allow` / `ask` / `deny` with wildcard patterns, "always allow" persistence, and a read-only **plan mode** | `agent/permission.ts`, `agent/saved-permissions.ts` |
| Sessions | Create / switch / rename / delete per agent; auto-titled from the first user message; transcript persisted | `agent/session.ts` |
| Fork a session | Copies a chat into a child session of the one it was forked from: whole from the session menus, or up to one answer from its `Fork chat from here` button. Files are shared, not copied | `agent/session-fork.ts`, `MainApp.forkSession` |
| Undo / redo | Per-turn file snapshots; undo restores files *and* truncates the transcript; redo re-applies both | `agent/snapshot.ts`, `MeowAgentManager.undo/redo` |
| Message queue & steering | Messages sent while a turn runs are queued (max 5) and injected at the next step boundary — or at the end-of-turn check before the turn would finish, so a follow-up sent while the final answer streams continues the same turn — resetting the step budget; send-now promotes one to the head and aborts the turn so it starts immediately | `MeowAgentManager.enqueueMessage` / `sendQueuedNow`, `loop.ts` `takeSteers` |
| Context compaction | When the context limit is approached, LLM summarization of the older head with a verbatim tail; hard truncation as a last resort; also runs while idle | `agent/compact.ts` |
| Cost & token accounting | Per-message tokens, per-session cost, per-model aggregate, cache-read/write aware | `agent/usage.ts`, `agent/token.ts`, `Channels.StatsGet` |
| Subagents | `task` tool spawns an isolated agent with its own context, narrowed permissions, a model chosen per call (call `model` → custom agent's `model` → parent session's model), resumable sessions, and background execution | `agent/tools/task.ts`, `agent/subagent-roles.ts` |
| Slash commands | Built-ins `/init`, `/review`, `/new`, `/compact`, `/frontend-design`, 14 Superpowers commands; user commands in `commands.json`; project commands in `.meow/commands/*.md` | `agent/commands.ts` |
| Skills | Markdown skill packs discovered from `.meow/skills`, `userData/skills`, and the bundled `resources/skills`; listed in the system prompt, loaded on demand by the `skill` tool | `agent/skill.ts` |
| Instructions | `AGENTS.md` / `CLAUDE.md` walked up from the agent cwd are inlined into the system prompt; module-level ones attach automatically when a nearby file is read | `agent/instructions.ts` |
| `@`-mentions | `@path` in the composer resolves to an absolute path and is appended as a hint (the agent reads the file itself) | `agent/references.ts`, `file-suggest.ts` |
| Attachments | Paste/drop/pick up to 20 files per message. Images ≤5MB are sent as data URLs; any other file (PDF, Office, …, or a larger image) is attached by path — pasted files without a path are saved under `userData/attachments/` — and the model gets an `<attached-files>` list to open with its tools | `ChatInput.tsx`, `agent/message.ts` |
| Notifications | Native OS notifications when the agent needs input or finishes (only while the window is unfocused). Throttled per agent × kind so a "needs input" is never suppressed by a recent "done". Clicking an "Input needed" notification jumps to the waiting session's project; the sidebar project list shows a red badge with the count of sessions awaiting reply/approval per project | `notification-service.ts`, `Channels.EventPromptState` / `EventActivateAgent` |

### Providers, models & accounts

| Capability | Behavior | Implementation |
|---|---|---|
| Providers | Anthropic, Google, and any OpenAI-compatible endpoint (baseUrl + key + models) | `agent/llm.ts`, `agent/config.ts` |
| Model catalog | models.dev catalog with an offline snapshot fallback; live `/models` sync per provider | `models-catalog.ts`, `models-snapshot.json` |
| Model variants | Reasoning-effort levels derived per model family (e.g. `low`/`medium`/`high`/`xhigh`) | `model-variants.ts` |
| Context/output limits | Resolved from override → learned → live `/models` → catalog → 128k default; provider rejections tighten the learned value permanently | `agent/limits.ts`, `agent/learned-limits.ts` |
| API key vault | Keys stored encrypted in the OS keychain via Electron `safeStorage`; settings hold only a `keyRef` | `vault.ts` |
| Model Connections (Codex) | Multiple ChatGPT/Codex accounts via PKCE OAuth; the active account's requests go through an **account-scoped loopback proxy** so a credential for one account can never route through another | `connections/`, `sidecars/meow-cliproxy/` |

### Project surfaces

| Capability | Behavior | Implementation |
|---|---|---|
| Directory tree | Lazy-loaded on expand, ignores `node_modules`/`.git`/`out`/`dist`/…, expansion state survives tab switches | `RightPanelTree.tsx`, `dir-lister.ts` |
| Artifacts | Lists `.md` files agents created/edited; the file watcher filters spurious events by comparing `(mtime, size)` | `artifact-store.ts`, `file-watcher.ts` |
| Git tab | Pane tab (read-only): working tree with inline diffs, commit log with inline commit detail and file diffs | `components/git/` |
| File tabs | Editable pane file tabs (preview/permanent/pinned) with syntax highlighting, rendered Markdown and image preview (png, jpg, gif, webp, bmp, ico, avif) plus a Files sidebar; non-previewable binaries open with the system app | `file-viewer.ts`, `components/files/FileTabBody.tsx`, `components/files/FilesSidebar.tsx` |
| Session terminals | One pane tab per terminal (the session's right-hand pane) hosting interactive shells via xterm.js and dedicated node-pty instances; survives session switching | `terminal-manager.ts`, `components/terminal/TerminalTabBody.tsx` |

### Platform & desktop

| Capability | Behavior | Implementation |
|---|---|---|
| Frameless window | Custom title bar with min/max/close, re-themed live on dark/light toggle | `window-chrome.ts`, `TitleBar.tsx` |
| Themes | Six themes: One Dark, Light+, and the structural skins Bento Light / Bento Dark / Sequoia (macOS) / Sequoia Dark, CSS-variable driven, persisted in `localStorage` (`meow.theme`) | `styles.css`, `theme.ts` |
| Tray | Closing the window hides to tray so agents keep running; real quit via tray Exit / Cmd+Q | `tray-manager.ts` |
| Single instance | A second launch focuses the existing window instead of starting a duplicate bridge/agents | `app.requestSingleInstanceLock()` in `index.ts` |
| Auto-update | electron-updater; manual, startup and every-4-hours checks; background download and a silent install on quit; a card above the composer announces a ready update and offers an immediate restart ("restart when ready" defers the restart until the download finishes) | `updater.ts`, `UpdateDialog.tsx`, `NoticeStack.tsx` |

## 1.4 Domain glossary

| Term | Meaning |
|---|---|
| **Workspace** | A git project folder registered in the app, with a list of agents. Persisted in `workspaces.json`. |
| **Agent** | A configured worker inside a workspace, backing exactly one session. `native` (the in-app Meow agent) is the only kind the UI creates; the legacy `pty` kind remains in the `AgentKind` type and its runtime still ships, parked. |
| **Pane** | The UI slot rendering one session — its `ChatPanel`; the session's status dot, name and `⋮` menu sit in the window title bar, so the pane has no header row. One pane exists per session of the active project; the ones not selected are hidden, not unmounted. |
| **Session** | The unit of work the UI shows: one chat, listed per project in the sidebar and rendered in its pane. One session per agent — creating a session adds an agent. |
| **Transcript item** | The persisted unit of a session: either a `message` (user/assistant) or a `tool` (a tool call with input/output/permission). It is the single source of truth for what the LLM sees. |
| **Turn** | One user message and everything the agent does in response, until `done` or `error`. |
| **Step** | One LLM request inside a turn. A turn runs many steps; there is no step cap by default (`maxSteps` 0), and a positive `maxSteps` is an opt-in bound on an uninterrupted run. Runaway loops are recovered automatically instead, and only if recovery is exhausted does the session pause and ask the user. |
| **Steering** | Injecting queued user messages at a step boundary of a running turn (rather than waiting for it to finish), including at the end-of-turn check so a message sent during the final answer continues the same turn. Resets the step budget. |
| **Compaction** | Shrinking the transcript so it fits the model's context window: LLM-summarize the head, keep the recent tail verbatim → hard-truncate as a last resort. |
| **Variant** | A provider-specific option bundle for a model, typically reasoning effort (`low`/`medium`/`high`/`xhigh`). |
| **Mode** | `build` (default, full tools) or `plan` (read-only: writes denied, write-shaped bash denied). |
| **Subagent / task** | An isolated agent run spawned by the `task` tool with its own context and a *narrowed* copy of the parent's permissions. Cannot nest. |
| **Custom agent** | A subagent persona defined by a file in `.meow/agents/*.md` or `userData/agents/*.md`: name, description, system prompt, tool allowlist, and permission tightenings. The built-in `subagent` covers the general case. |
| **Skill** | A markdown document (`SKILL.md` or `*.md` with frontmatter `name`/`description`) that the agent can load into context via the `skill` tool. |
| **Command** | A slash command: a prompt template with `$1..$N`, `$ARGUMENTS`, and backtick-shell interpolation. `type: 'system'` commands act on app state instead of prompting the LLM. |
| **Artifact** | A file an agent created or edited during a session, tracked per project for the right-panel Artifacts list. |
| **Connection / account** | An OAuth-authenticated provider account (currently Codex/ChatGPT) managed under `userData/connections`. |
| **Bridge** | The loopback WebSocket server that connects the app to the approved Meow Chrome extension. |
| **Vault** | The `safeStorage`-encrypted secret store; settings and indexes reference secrets by `keyRef`, never by value. |

## 1.5 Design lineage and credits

- **opencode** — the native agent's architecture (slash commands, undo/redo, LSP diagnostics,
  compaction, cost tracking, MCP, skills, steering) is explicitly modeled on it. The feature-by-feature
  comparison lives in `docs/superpowers/notes/2026-08-05-opencode-feature-diff.md`, and several
  source comments say "mirrors opencode …" to mark the reference behavior.
- **obra/superpowers** — workflow conventions and planning design concepts.
- **anthropics/skills** (Apache-2.0) — the bundled frontend/design skills, shipped verbatim with
  their license files.
- **iOfficeAI/OfficeCLI** (Apache-2.0) — the `office` tool backend.
- **CLIProxyAPI** (MIT, pinned `v7.2.141`) — wrapped by the `meow-cliproxy` sidecar.
- **@lydell/node-pty**, **xterm.js**, **Electron**, **electron-vite**, **React**, **TypeScript**,
  **Vercel AI SDK** (`ai`, `@ai-sdk/*`) — the platform.

## 1.6 Language policy

- Source code identifiers, comments and **all UI labels are English**.
- System-style notices emitted from the main process to the user (chat errors, PTY hints, native
  notifications) are **English**, always prefixed with `[meow]`. Example:
  `"[meow] No provider/API key configured. Open Settings, add a provider (id + API key + models) and try again."`.
  Some in-code comments are Vietnamese for historical reasons; treat them as normal comments.
- **All project documentation is English**: design specs, implementation plans, READMEs, `docs/`,
  `AGENTS.md` files, and changelogs are written in English.
