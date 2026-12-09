# Changelog — Meow Coding v0.56.0 → v0.57.0

## 🚀 New Features

### Structural themes
- Themes now change the interface, not only its colours: **Terminal 84** (mono, square frames, no shadows), **Paper Ledger** (editorial serif, hairline rules, underlined tabs), **Aurora Glass** (translucent floating panels, blur, pill tabs) and **Sticker Press** (2px ink borders, hard shadows).
- **Cobalt 84** joins them: Terminal 84's shape language on a cobalt ground, with no drawn edges — title bar, sidebar, feed, cards and status bar are separated by a six-step surface ramp, and the composer shares the feed surface so the transcript and the input read as one column.
- Cobalt `#2b7fff` fills everything interactive (active session and pane tab, send button, focus); amber `#ff9d21` is the only transcript highlight: inline code, bold, links, list markers and tool badges.
- The one edge the Cobalt skin keeps is the chat/pane split, continued by the tab strip in the title bar.
- The palette-only themes (Neon Arcade, Electric Cobalt, Arcade Daylight) are removed; One Dark and Light+ stay as the baseline palettes.

### Sidebar footer
- The footer is two buttons now: **Settings** opens the dialog, **Theme** opens a dropdown with the theme list (check mark on the active one).
- Providers and Check update leave the footer — both live in Settings (the Providers tab and the Updates tab), and the version tag moves with them.
- The collapsed sidebar stacks the two icon buttons in its rail.

## 🐛 Bug Fixes
- Theme: the queued-message card, the send/stop buttons, the composer footer chips and the image/mention chips are styled per skin instead of inheriting the base pills.
- Terminal 84: the type ramp is tightened (10.8px body) and the browser address field, the "running" status line and the footer chips follow it; pane tabs lost their `[ ]` brackets.
- Terminal 84 and Cobalt 84: the `>` prompt is gone from the user bubble and from the composer.
- Cobalt 84: square, slimmer scrollbars; attachment chips use the code surface so they stay distinct while the composer is focused.
- Browser: the loading bar is clipped to the toolbar instead of running in from outside the pane.
- The chat image lightbox now counts as a browser occlusion reason, so it is no longer hidden behind an open browser tab.

## 🧹 Internal & Docs
- `theme.ts` exports one `THEME_OPTIONS` list shared by the Settings cards and the footer dropdown; `AppTheme` covers seven ids; `--on-accent` supplies the ink painted on accent fills.
- Windows caption colours get one entry per theme; Shiki maps `light` and `paper` to `light-plus`.
- Theme tests (tokens, menu surfaces, window chrome) cover every palette; the reference docs and `docs/cobalt-84-theme-mockup.html` are updated.
