# Changelog — Meow Coding v0.69.0 → v0.70.0

## 🚀 New Features

### Allow browser scripts and site actions once and for all
- The `browser_evaluate` prompt now offers `Always allow`, which saves a project-level always-allow so later scripts run without asking.
- Settings → Permissions lists `browser_evaluate`, `browser_click`, `browser_type` and `browser_select` as their own rows (Ask until chosen): Allow writes the explicit rule that skips the in-page prompt, and Allow on `browser_*` allows all four at once.

### Sub-agent pane reads like the main chat feed
- The sub-agent pane reuses the main chat's feed lane, scroll controller, message bubbles and tool clusters: reasoning folds into the tool cluster as thought steps, clusters expand to the chat's own tool cards with input/output and diff stats, markdown file links, command boxes and images work, and the working line matches.
- Sub-agent tool events carry the call's input, output, error and permission so the pane draws the same cards as the main chat.

## 🐛 Bug Fixes
- Chat: mixed sans/mono text in task rows and the sub-agent footer now shares one baseline.

## 🧹 Internal & Docs
- `FeedMessage` extracted to its own component, shared by the chat feed and the sub-agent pane; `subagent-event` extended with `toolInput` / `toolOutput` / `toolError` / `toolPermission`; reference docs and `AGENTS.md` files updated.
