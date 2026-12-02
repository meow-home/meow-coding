# Changelog — Meow Coding v0.55.1 → v0.55.2

## 🚀 New Features

### Files open in a docked Preview panel
- Clicking a file path in the chat — or a markdown link or an artifact — opens it in a read-only **Preview** panel on the right, next to Files, Browser and Terminal, instead of a separate window.
- Tabs belong to the session: re-opening a path focuses its tab, closing the last tab closes the panel, and the new title-bar button toggles it. The panel maximizes over the chat like every other right-side panel.
- Markdown renders, images preview inline and code is highlighted. **Edit** hands the file to the Files panel, where saving and the send-line gutter live.
- Binary, PDF and Office files still open with the OS app; a missing file still raises the notification, and a text file over 5 MB shows an error plus **Open with OS app**.

## 🐛 Bug Fixes
- Image paths from the chat now open in the Preview panel instead of the OS image viewer.

## 🧹 Internal & Docs
- Removed the `FileViewer` popup window (`openFileViewer`, `FileViewer.tsx`, `PopupTitleBar.tsx` and the `?file=` renderer branch); `file:open` is now a classifier returning `viewer` / `system` / `missing`.
- New `components/preview/` (`PreviewPanel`, `open-preview`), a `readOnly` mode on `FileContentView`, and an `openRequest` handoff into the Files panel.
- Added unit tests for the open bus, the panel and `relativePath`, plus an e2e spec covering the panel (no second window, tabs, image preview, handoff).
- Reference docs and `AGENTS.md` files updated; design spec and interactive mockup added under `docs/superpowers/`.
