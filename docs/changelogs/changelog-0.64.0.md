# Changelog — Meow Coding v0.63.0 → v0.64.0

## 🚀 New Features

### Kuromi Pastel / Kuromi Midnight
- Two new skins: **Kuromi Pastel** on soft lilac paper and **Kuromi Midnight** on deep plum, both in
  Settings → Personalize and the sidebar `Theme` menu.
- One shape language in both: rounded panels closed by an ink hairline, a **dashed stitch** line under
  every card header, pill tabs with a filled active tab, a filled (edge-free) session selection, a
  circular send button and a status bar that is the one loud accent block with its own ink.
- The ramp stays desaturated so the skins read pastel, not vivid violet: a dusty mauve accent
  (`#7d5c90` / `#b596c6`), a rose transcript highlight (`#a8507a` / `#e8a7c4`) and near-black ink.
  Rose is the only hue inside the feed — inline code, links, list markers and tool badges.
- The composer mascot is untouched: the calico cat keeps its own colourway in every theme.

## 🧹 Internal & Docs
- Two `AppTheme` ids with picker entries, title-bar overlay colours and full token blocks; the theme
  tests cover every colour token, the contrast floors and the menu surfaces for both skins.
- New `theme-options.test.ts` pins the picker list to `AppTheme`, so a theme can no longer ship
  without a way to select it.
- Reference docs 06 and 09 and `src/renderer/AGENTS.md` updated; the design mockup lives at
  `docs/kuromi-theme-mockup.html`.
