# Changelog — Meow Coding v0.66.0 → v0.67.0

## 🚀 New Features

### Lower token usage through prompt caching
- The start of each request now stays the same from one turn to the next, so providers with prompt
  caching can reuse it instead of billing the conversation again as new input.
- Automatic and manual compaction ask for the summary on top of the cached conversation when the
  provider is serving it from cache, and use the previous text prompt otherwise.

### Long commands keep running
- A shell command that outlives its timeout moves to the background instead of being killed; the
  agent gets the output so far and is woken when the command exits.
- Commands are still killed at the timeout in subagents and when the background shell limit is
  reached.

### More forgiving file edits
- `edit` tolerates typographic quotes, dashes and spaces, and trailing whitespace, and keeps the
  line endings of the text it replaces.
- New `replace_all` option; when nothing matches, the error shows the closest lines in the file.

## 🐛 Bug Fixes
- Search: `grep` and project search no longer stop silently after 500 files; `grep` says when a
  search was incomplete.
- Search: files ignored by git are skipped, `grep` accepts a single file as `path`, and a leading
  `(?i)` works.
- Browser: the default permission rules no longer count as your approval, so Meow asks before
  acting on a website unless you allowed it.
- Browser: the tab you clicked stays selected while a new one opens.
- Browser: the page is shown again after an overlay closes early.

## 🧹 Internal & Docs
- E2E: stale specs updated to the current UI; test runs no longer connect to the user's Chrome
  extension or stop at site approval prompts.
- Specs and plans added for prompt caching and the opencode v2 port (MIT); reference docs and
  `AGENTS.md` files updated.
