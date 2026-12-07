# Changelog — Meow Coding v0.55.2 → v0.55.3

## 🚀 New Features

### Start a chat from scratch, without a folder
- The new session's project picker has a **Start from scratch** entry at the top: chat right away without picking a project folder.
- Scratch sessions share one `userData/scratch` working directory, created on first use and registered once as the **Scratch** project in the sidebar, so they are kept and reopened like any other session.
- While a scratch session is selected the footer reads **Start from scratch** with a chat icon, and the Scratch project is not listed again among the picker's projects.

## 🧹 Internal & Docs
- New `ScratchFolder` IPC channel (`workspace:scratch-folder`, `getScratchFolder()`) that creates the directory on demand; `onStartFromScratch` is passed from `App` through `SessionPanes` / `Pane` to `ChatPanel`.
- Extended the project-picker e2e spec and the IPC contract test.
- Reference docs (IPC contract, data & storage, UI guide) and `components/chat/AGENTS.md` updated.
