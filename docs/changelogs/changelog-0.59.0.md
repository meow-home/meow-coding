# Changelog — Meow Coding v0.58.0 → v0.59.0

## 🚀 New Features

### File viewer
- The Markdown toolbar's Rendered/Source pair is now one button that names the view it switches to
  ("Source" while rendered, "Rendered" while editing the source), so the pane toolbar keeps a single
  slot and the current view is read from the label.

## 🐛 Bug Fixes
- Terminal: Ctrl+C sends SIGINT again instead of a carriage return, so a running command can actually
  be interrupted; Ctrl+Shift+C with a selection copies and never interrupts, and Ctrl+V / Ctrl+U are
  left to xterm (bracketed paste and `0x15`).
- Sequoia: transcript inline formats are legible — inline code sits on a stronger well in the theme's
  own code ink, a path inside code is a blue chip, links are underlined clear of their descenders in a
  blue that clears 4.5:1 on both canvases, and the chips are near-square (2px) instead of a pill.

## 🧹 Internal & Docs
- The view toggle's unit test, the renderer `AGENTS.md` and the UI reference follow the single-button
  toolbar; the Sequoia inline-format rules and tokens are documented on the theme page.
