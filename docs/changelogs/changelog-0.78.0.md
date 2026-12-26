# Changelog — Meow Coding v0.77.0 → v0.78.0

## 🚀 New Features

### Remote control
- Follow and drive a session from the web or your phone through Meow ChatUI: read the conversation, send messages, stop a turn, and answer permission requests and questions.
- Link this computer once in Settings → Remote control, then switch sharing on per session with the phone button beside the session name. Nothing is shared until you do, and shared sessions are marked in the sidebar.
- A permission request answered on one screen closes on the others. From afar you can only allow once or deny; there is no "always allow".
- Messages sent from the web are labelled `Remote` in the chat. Requires Meow ChatUI v0.15.1 or later.

### Answered questions in the chat
- A question you answered stays in the feed as readable text with its answer; open it to see the offered choices and which ones you picked. Skipped questions say so.

## 🐛 Bug Fixes
- Built-in browser: opening or closing the browser pane while a page starts loading no longer crashes the page and leaves the agent waiting forever.

## 🧹 Internal & Docs
- Added the remote control design, plan and reference pages, with unit and e2e coverage.
- Added unit tests for the browser viewport changes.
