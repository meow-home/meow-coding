# Changelog — Meow Coding v0.84.0 → v0.85.0

## 🚀 New Features
- Sessions: fork a session from its menu (sidebar or title bar) to get a full copy that keeps the model, mode, compacted history, todo list and tool images, and runs independently of the original.
- Chat: a `Fork chat from here` button on an answer starts a new session from the conversation up to that message; it works on a streamed answer without reloading the chat. Files are shared, not copied.

## 🧹 Internal & Docs
- Added unit and end-to-end tests for forking, an assistant-stored chat event, and updated the reference docs.
