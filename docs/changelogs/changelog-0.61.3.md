# Changelog — Meow Coding v0.61.2 → v0.61.3

## 🐛 Bug Fixes
- UI: icons are drawn noticeably heavier — the global Lucide stroke went from `1.5` to `3`
  (≈1.5px at 12px, ≈1.75px at 14px, ≈2px at 16px instead of under 1px), so toolbar, sidebar and
  chat glyphs no longer read as hairlines.
- Settings: the font-preset check now follows the shared stroke weight instead of its own inline
  `2.5`, which the global rule had been overriding anyway.
