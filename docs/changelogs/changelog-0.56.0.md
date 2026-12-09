# Changelog — Meow Coding v0.55.3 → v0.56.0

## 🚀 New Features

### One pane, one tab strip
- Terminals, browser pages, files, Tasks, Git and sub-agents now open as tabs on a single right-hand pane per session, replacing the separate side panels.
- The pane's tab strip sits in the title bar above the pane; one button (and `Ctrl/Cmd+\`) hides and shows the whole pane, keeping its tabs.
- An empty pane shows a launcher: Changes (`Ctrl/Cmd+Shift+D`), Browser (`Ctrl/Cmd+Shift+B`), Files (`Ctrl/Cmd+Shift+F`), Terminal (`` Ctrl/Cmd+` ``) and Background tasks.
- The `+` menu opens a new terminal, browser tab, Files, Tasks or Git, each with its icon.
- Opening a file from the Files tree, a chat link or a tool result opens a file tab: preview tabs are replaced until promoted, tabs can be pinned, and unsaved edits survive tab switches and hiding the pane.
- The Files tree is a sidebar of the file viewer: it shows beside file tabs only, never beside a terminal or browser tab.
- Dragging the pane's left edge resizes the pane and its title-bar tabs together, and the edge lights as one line from the title bar down.

### Sub-agents
- The built-in sub-agent roles are replaced by one general sub-agent; the parent agent can ask for a specific model when it delegates, and custom agents are listed in the task tool.
- The chat shows the model a sub-agent was requested with.

### Attachments
- Attach any file type, up to 20 per message: images up to 5MB are still sent inline, other files are passed by path for the agent to open with its own tools.

## 🐛 Bug Fixes
- Windows: the minimize and maximize buttons are now as tall as the title bar, with no gap beneath them.

## 🧹 Internal & Docs
- New pure pane tab model (`pane-tabs.ts`) with `PaneTabStrip`, `PaneLauncher` and `WorkspacePane`; the right-panels grid is removed.
- New `WindowSetTitleBarHeight` IPC channel (`window:set-title-bar-height`, `setTitleBarHeight()`).
- Removed Settings > Sub-agents and per-role sub-agent models; Settings now opens on Providers.
- Specs and plans for unified pane tabs and the single sub-agent; reference docs (UI guide, IPC contract), `components/AGENTS.md` and e2e specs updated.
