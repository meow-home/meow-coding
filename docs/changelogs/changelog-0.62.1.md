# Changelog — Meow Coding v0.62.0 → v0.62.1

## 🐛 Bug Fixes
- UI: the hairline under the title bar is back beneath the Windows min/max/close buttons — the OS
  caption strip now stops one pixel clear of it instead of ending on it (the strip is painted over
  the page and rounded up to a whole device pixel, so it used to swallow the line at fractional
  DPRs, e.g. font 14 at 175%).
- UI: the caption strip height is floored rather than rounded, so the line stays whole at every
  root font size instead of vanishing at some of them.

## 🧹 Internal & Docs
- `TitleBar` reports `floor(barHeight - border) - 1` through `setTitleBarHeight`; reference docs 05,
  09 and 11 describe the device-pixel rounding that hid the line.
