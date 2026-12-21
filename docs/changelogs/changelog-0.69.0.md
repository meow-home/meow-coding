# Changelog — Meow Coding v0.68.0 → v0.69.0

## 🚀 New Features

### Fewer model requests per task
- The agent and its subagents are now asked to put independent tool calls in one response and to
  combine related read-only shell commands, so a long conversation is re-read fewer times.

### Steadier prompt caching
- Requests to OpenAI-compatible providers carry a stable id for each session, which providers that
  support it can use to route the session to the same cache. It is a hash, stays the same across
  restarts, and is shared with subagents.

## 🐛 Bug Fixes
- Compaction: the summary reuses the cached conversation only when at least half of the prompt was
  read from cache; it previously did so from one third.

## 🧹 Internal & Docs
- Spec and plan added for fewer steps; reference docs and `AGENTS.md` files updated.
