# Changelog — Meow Coding v0.59.0 → v0.59.1

## 🐛 Bug Fixes
- Sequoia: a fenced code block paints as one panel again. The inline code well was also applying
  inside `<pre>`, and an inline background splits into one rounded band per line, so a block read as
  a stack of separate chips instead of a single surface (One Dark's behaviour).

## 🧹 Internal & Docs
- The macOS skin resets `.chat-md pre code` (transparent, no radius or padding, inherited ink), and the
  UI reference notes why the well must not reach inside a fenced block.
