# Changelog — Meow Coding v0.81.1 → v0.82.0

## 🚀 New Features

### OpenCode usage in the app
- Settings → Providers shows how much of your OpenCode Go 5-hour, weekly and monthly limits you have used and when each one resets.
- Chat: a small readout beside the context ring shows the 5-hour limit, or another limit when it is at 80% or more. Click it to see all of them.
- The balance of your OpenCode workspace shows in the same places, for OpenCode Go and Zen. It needs an API key from a workspace owner or admin that can also read billing.

## 🧹 Internal & Docs
- New `provider:usage` IPC channel with unit and e2e tests, and updated the provider, IPC and UI references.
