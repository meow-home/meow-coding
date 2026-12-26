# Changelog — Meow Coding v0.79.0 → v0.80.0

## 🚀 New Features

### New logo
- A new app icon in the Bento style: a black cat, a typing bubble and an AI spark. A simplified version keeps it sharp in the tray, the title bar and other small sizes.
- The pet on the message box has a new head shape that matches the logo, with the same calico coat and eyes.

### Computer use for more models
- A new `computer_use` tool does one action per call, so smaller models can use it too. It accepts Claude's action names and small mistakes in the input.
- The agent gets the list of controls on screen with their coordinates, and models that cannot read images get their own steps.

### Built-in browser
- A page that cannot be loaded now shows what went wrong, its address, the error code and a Reload button.
- Type words in the URL bar to search on Google.

## 🐛 Bug Fixes
- Computer use: view-only apps such as Chrome no longer ask for full control that would not help. The agent is pointed to the browser tools instead.
- Computer use: zooming in on the screen no longer shifts where the next click lands.
- Browser: Windows drive paths open from the URL bar instead of failing as an invalid URL, and addresses such as `example.com/a.html` open as sites.

## 🧹 Internal & Docs
- Added `npm run regen:logo`, which makes every icon PNG from the two logo SVGs.
- Updated the reference pages for computer use, the browser and the app icons, and kept the logo directions that were considered.
