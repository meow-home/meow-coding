# Changelog — Meow Coding v0.61.1 → v0.61.2

## 🐛 Bug Fixes
- Chat: a long user message now collapses to five whole lines (`max-height: 5lh`) instead of a
  fixed `8rem`, so the cut no longer lands mid-line in any theme.
- Chat: the collapse fade is a mask on the text rather than a bubble-coloured gradient overlay, so
  it no longer shows a mismatched band on the gradient or transparent bubbles (Glass, Paper,
  Terminal, Cobalt).
- Chat: the `Xem thêm` bar runs full-bleed along the bottom edge of the bubble (no inset hairline
  and no gap between the fade and the bar), and its hover fill is no longer clipped by the padding.
