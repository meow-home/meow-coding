# Changelog — Meow Coding v0.70.0 → v0.71.0

## 🚀 New Features

### Background shells read like a task, not a log line
- A `bash` command run in the background now ends as one compact row in the chat — status mark
  (✓ exit 0 / ✗ error / ■ stopped), the command without its `cd <project> &&` prefix, and the exit
  code — instead of the long `[background bash <id>] … bash_output({ id })` sentence.
- Opening the row shows the full command and the shell's own output, with `Copy output` and a jump
  to its row in the Tasks pane. The row appears live when the shell finishes and survives a reload.

### Background shells in the background tasks card
- The card at the bottom of the feed now lists running shells (`bash · <command>`) next to sub-agents
  and watches, with a stop button and a click that expands that row in the Tasks pane.
- Shells starting or finishing refresh the card immediately instead of on a timer.

### Project search runs in ripgrep
- `grep` searches run in a bundled ripgrep binary — faster on large repositories, and it skips hidden
  files, `node_modules` and git-ignored files. The JavaScript engine still runs when the pattern or the
  path is outside ripgrep's reach, and the result notes when it did.

### SQLite storage
- Sessions, undo snapshots and delegation records moved from JSON files to `meow.db` (Node's built-in
  `node:sqlite`); existing data is imported once on first run and kept as a backup.
- A turn writes only the rows it changed, and listing sessions or opening a transcript no longer reads
  the whole transcript.

## 🐛 Bug Fixes
- Chat: a `todowrite` that cleared the list no longer opens an empty JSON box, and the line reads
  "cleared the todo list".
- Chat: background shell notices no longer appear as long red-highlighted text in the transcript.

## 🧹 Internal & Docs
- Renderer bundle is minified and the editor and terminal load on demand, so startup ships less code.
- Reference docs, `AGENTS.md` files and mockups updated for the background-shell rows, ripgrep search
  and the database.
