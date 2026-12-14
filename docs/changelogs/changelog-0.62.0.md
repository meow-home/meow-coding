# Changelog — Meow Coding v0.61.3 → v0.62.0

## 🚀 New Features

### Agent picks the browser per task
- The agent now switches between the built-in browser and Chrome on its own: localhost, dev servers,
  previews and public pages go to the built-in browser; pages that need your own sign-ins go to Chrome.
- Each turn tells the agent which backend the session is on, the settings default and whether Chrome is
  paired; a browser you name in chat always wins, and the Settings backend stays the default.
- When Chrome is not connected (or not paired within 60s), the error points the agent at the built-in
  browser instead of leaving it stuck.

## 🧹 Internal & Docs
- `BrowserRouter.targetFor` reports a session's resolved backend; reference docs 03, 04 and 08 updated.
