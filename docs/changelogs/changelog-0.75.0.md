# Changelog — Meow Coding v0.74.0 → v0.75.0

## 🚀 New Features

### Providers, redesigned
- Connected providers are listed on the left; the selected one is edited in place on the right.
- **Test connection** checks the key and address you are typing and says what is wrong: a rejected key, a server error or no answer.
- Save and Discard appear only while something changed. A saved key is never shown and stays unless you replace it.
- Adding a provider takes two steps in the same place: choose a service or your own address, then paste the key.
- Models can be synced, added by name and removed one by one.

### More room, fewer distractions
- The status bar is gone. The branch, its push state and the number of changed files sit under the composer; the version is in Settings → Updates.
- Browser settings moved to **Settings → Browser**.
- A card above the composer appears only when you are needed: the agent needs Chrome, an extension asks to connect, or an update is ready.

### Clearer look
- Icons are solid shapes instead of thick outlines.
- Settings use four text sizes and one button height in every tab.
- The Settings and Theme buttons in the sidebar are larger.

## 🐛 Bug Fixes
- Build: release builds made by CI include the Codex connection sidecar, and packaging fails if it is missing.
- Providers: editing a provider keeps its place in the list, and its API type can return to auto-detect.
- Dialogs: Escape closes only the dialog on top, no longer the one below it as well.
- Bento themes: sessions line up with their project folder in the sidebar.

## 🧹 Internal & Docs
- CI: macOS packaging waits longer for the DMG volume to detach and retries up to three times.
- Added tests for the provider tab, the connection test, the notices and dialog stacking.
- Updated the reference pages for the new layout, the Browser tab and the sidecar build.
