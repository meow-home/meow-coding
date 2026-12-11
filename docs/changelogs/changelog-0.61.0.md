# Changelog — Meow Coding v0.60.0 → v0.61.0

## 🚀 New Features

### Git pane
- The changed-files column on the Changes tab drags from its left edge, like the Files sidebar: 180px
  column / 240px diff minimums, double-click resets to the default, and the width is remembered
  (`meow.pane.gitChangesWidth`).

## 🐛 Bug Fixes
- Menus: every popup shares a tighter ramp (8px container radius, 4px padding, 24px rows, 8px
  horizontal padding) and the row text sits two steps below body text instead of one.
- Menus: rows are label-only — the leading 16px icon was decoration that cost a column in every popup,
  and pickers keep their trailing check as the only graphic.
- Menus: containers are 12rem wide with an 18rem ceiling, so a long project path ellipsizes in the
  header instead of stretching the popup across the sidebar.
- Sidebar: the session row menu drops the hairline between Rename / Stop and Delete — it is a single
  group, so the divider only added noise.

## 🧹 Internal & Docs
- `git/git-side-width.ts` holds the drag minimums and the pure `clampGitSideWidth` with unit coverage;
  the Git pane e2e drags the grip and asserts the column widens.
- `menus.spec.ts` asserts the rem-derived metrics against the live root font-size, that action-menu
  rows carry no icons, and that the container stays under its `max-width`.
- `docs/reference/09-ui-guide.md`, the renderer `AGENTS.md` and the e2e `AGENTS.md` follow the new
  metric set and the label-only rows.
