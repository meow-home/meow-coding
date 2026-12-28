# Changelog — Meow Coding v0.82.2 → v0.82.3

## 🐛 Bug Fixes
- Chat: when the provider drops a response midway (OpenCode Go's `upstream_interrupted`), the app now discards the partial output and tries that step again, up to 3 times, instead of ending the turn with an error.
- Chat: a server error that arrives before any output is now retried automatically too.

## 🧹 Internal & Docs
- Extended the unit tests, and updated the agent runtime, IPC and UI references.
