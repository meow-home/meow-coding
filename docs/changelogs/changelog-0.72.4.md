# Changelog — Meow Coding v0.72.3 → v0.72.4

## 🚀 New Features

### Clearer background commands
- A finished background command is a neutral card in the Bento themes: the icon shows whether it passed, failed or was stopped, and a failing exit code is red.

### Higher contrast in the Bento themes
- Bento Dark: brighter blue, green, amber and red, lighter secondary text, and surfaces that are easier to tell apart.
- Bento Light: deeper blue, darker secondary text, and stronger grays and badges.
- The Chrome extension and the cursor Meow shows while it controls a tab use the same colors.

## 🐛 Bug Fixes
- UI: a failed background command no longer turns the whole row red, which made its text hard to read.

## 🧹 Internal & Docs
- Unit tests hold the main Bento text and surface pairs to a contrast of at least 6:1.
