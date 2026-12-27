# Changelog — Meow Coding v0.81.0 → v0.81.1

## 🐛 Bug Fixes
- Cost: the model call that summarizes a session when it is compacted is now counted in the session's cost. Earlier compactions are not added afterwards.
- Chat: the context readout no longer jumps to the token count of a sub-agent or a compaction.

## 🧹 Internal & Docs
- Added unit tests for the billing of summary calls and updated the agent runtime reference.
