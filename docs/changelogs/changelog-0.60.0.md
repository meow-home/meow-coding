# Changelog — Meow Coding v0.59.1 → v0.60.0

## 🚀 New Features

### Image viewer
- Clicking an image in the chat opens a full viewer with a zoom pill (`−`, level, `+`, Fit, `1:1`) and a
  round close button; the level doubles as a reset-to-fit button.
- Wheel or trackpad pinch zooms at the pointer, drag pans within the picture's edges, double-click
  toggles fit ⇄ 100%, and `+` / `−` / `0` / `Esc` work from the keyboard.
- Only the dark backdrop closes the viewer now — a click on the picture no longer dismisses it.

### Git changes
- The Changes tab is a master-detail view: the diff keeps a pane on the left while the changed files
  stay on the right (`Staged` above `Changes`), so reading a diff no longer scrolls the list away.
- Every row carries its own `+N −N` counts (per side, from `--numstat`) and a file-type icon; the pane
  header names `branch → working tree`, repeats the selected file with its counts, and a toggle hides
  the file list when the pane is narrow.
- The composer's `+N −M` line counts on a tool run are a button that opens the Git Changes view, and
  the pane switches to Changes even when it was showing History.

### Diff reading
- Hunks longer than 24 lines start folded behind `Show N more lines`, and the unchanged stretch
  between two hunks is named (`N unmodified lines`) instead of silently jumping the line numbers.

## 🐛 Bug Fixes
- Chat: an image opened while a built-in browser tab is visible no longer flashes behind the native
  view — the viewer is a `cover` occlusion reason, so the pane is hidden before its first paint
  instead of after a page capture.

## 🧹 Internal & Docs
- `ImageLightbox` keeps its zoom math in pure helpers (`fitZoom`, `panLimits`, `clampView`, `zoomAt`)
  with a unit test; the occlusion hook registers its reason in a layout effect, and the Git status
  contract gains the per-side `stats` map.
- The UI reference documents the viewer's controls and `cover` reason, the Git changes layout and the
  folded hunks, and the architecture page lists the `--numstat` side maps.
