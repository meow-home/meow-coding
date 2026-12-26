# Changelog — Meow Coding v0.80.0 → v0.80.1

## 🐛 Bug Fixes
- Pane: a pane dragged wide on a large window no longer squeezes the chat on a smaller one. The chat keeps room for every message box button, and the pane gets its saved width back when the window grows.
- Browser: a browser tab in the pane can now be narrower than 640 px when the window is small, so the chat stays usable.
- Chat: a long model name is shortened instead of pushing the other message box buttons out of view.

## 🧹 Internal & Docs
- Added an end-to-end test for the pane width limit and updated the UI reference.
