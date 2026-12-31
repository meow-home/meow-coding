# Changelog — Meow Coding v0.85.1 → v0.86.0

## 🚀 New Features

### Responsive layout for narrow windows
- The window now adapts in four width tiers and stops at 480×520. Below 1200px the sidebar hides completely — the toggle or hovering the logo opens it as an overlay; below 900px the pane covers the chat instead of docking beside it, with its own tab strip and close button.
- The composer and footer drop secondary controls as the window narrows (variant picker, provider usage chip, branch/project names shorten), and dialogs, settings and menus fit the window — full-screen dialogs with a horizontal settings tab strip on the smallest tier.
- Added `useLayoutTier()` (`src/renderer/src/layout.ts`), mirrored onto `<html data-tier>`, with a unit test for the tier thresholds, reference docs and a responsive layout mockup.
