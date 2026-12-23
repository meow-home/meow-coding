# Changelog — Meow Coding v0.71.0 → v0.72.0

## 🚀 New Features

### Bento Light and Bento Dark
- Two new themes with large rounded cards and no borders: white and gray with blue in light, near-black
  with blue in dark. Regions, controls and text are told apart by background color only.
- An open pane is one blue card below the title bar with its tabs inside it, and a new session starts on a
  welcome screen with three starter tiles.
- Focused fields lighten as a whole instead of drawing an outline, dialogs have a round close button, and
  resize handles sit in the middle of the gap between two cards.
- Permission buttons are colored by meaning: green allows, gray always allows, red denies.

### New icon set
- Every theme uses Meow's own rounded icons.

### Git tab
- History in the Bento themes groups commits into one card per day, with an initial for each author.
- The button that hides the changed-files list moved from the diff to the pane toolbar, in every theme.

### One card for background tasks
- The chat shows a single card with the number of running background tasks, in every theme; clicking it opens
  the Tasks pane.

### Sub-agents that survive a restart
- Sub-agent conversations and finished background tasks are saved, so they are still there after the pane
  closes or the app restarts.
- Delegated tasks carry a title, shown in the chat, the pane tab and the Tasks pane instead of an id.

### Chrome extension
- The popup shows the connection as one colored status card with the next step, in light and dark.
- A tab Meow controls is framed in blue with a status pill at the top, amber while it waits for approval, and
  has a new cursor. The built-in browser draws the same cursor.

### Attachments
- Attachment chips show the file type, name and size, and look the same before and after sending.
- Dropping a file anywhere on the composer attaches it, with an overlay that marks the drop area.

## 🐛 Bug Fixes
- Git: an open commit shows its full message; the first line of the body was dropped before.
- Chat: a sent message no longer appears twice in the feed.
- Pane: the title-bar buttons stay visible when the pane is maximized.
- UI: dropdown rows use the body text size.

## 🧹 Internal & Docs
- Unit tests check the contrast of both Bento palettes, and an e2e test covers importing legacy sessions and
  keeping messages after the app is killed.
- Reference docs and `AGENTS.md` files updated for the themes, the Git tab, the extension and sub-agent storage.
