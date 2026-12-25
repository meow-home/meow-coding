# Changelog — Meow Coding v0.76.1 → v0.77.0

## 🚀 New Features

### Ctrl+wheel zoom
- Hold Ctrl (or Cmd) and scroll the mouse wheel anywhere in the app to zoom in or out, the same as changing the font size in Settings → Personalize.
- Each wheel notch changes the base size by 1px (range 8–40px) and persists it; the chat feed and terminals do not scroll while zooming, and an open Settings tab shows the new size live.
- The image lightbox keeps Ctrl+wheel for zooming the picture.

## 🧹 Internal & Docs
- Unit and e2e tests cover the 1px steps, clamping, scroll suppression, lightbox exemption and Settings sync.
- Updated the UI reference and the renderer/settings notes.
