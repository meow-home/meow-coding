# Changelog — Meow Coding v0.57.0 → v0.58.0

## 🚀 New Features

### Sequoia — a macOS skin (light and dark)
- **Sequoia** and **Sequoia Dark** join the theme picker: the sidebar, the title-bar brand and the status bar are a translucent material over a soft wallpaper, the content is a plain canvas, and cards are 12px with a hairline instead of a heavy frame.
- The user bubble is the system-blue gradient, the composer is a 17px card with a 4px blue focus ring, and the pane tabs keep the app's tab shape with the skin's rounding.
- Both ids share one set of structural rules; only the tokens differ. Accent fills are deepened (`#0068d9` light, `#0077e6` dark) so white ink stays readable.
- The file viewer follows the skin: the macOS theme gets CodeMirror's light grammar palette (One Dark's light tokens were unreadable on the white canvas), and switching skins repaints an open editor.

### Git pane
- The Changes / History toggle is now two text tabs with an accent underline, and the branch chip is a mono pill.
- Group headers stick with a count pill; each file row carries a small hairline status badge; the History filter is a real field and **Load more** a bordered button.
- Radii come from the theme tokens, so square skins stay square and soft ones round the pane.

## 🐛 Bug Fixes
- Sequoia: the transcript matches the user bubble's size (it was a step smaller), and the feed cards no longer carry a drop shadow that read as a smudge inside the card.
- Sequoia: the pane edge runs unbroken from the tab strip down (the strip sat 1px off the pane and the resize line stopped at the title bar), and the hot resize line now lights the border itself instead of a 2px stripe beside it.
- Sequoia: pane tabs use the app's tab strip again instead of a segmented track that pushed them off the pane edge.
- Sequoia: the composer's attachment and mention chips use the code surface, so they stay distinct while the input is focused.

## 🧹 Internal & Docs
- `theme.ts` / `AppTheme` cover nine ids; the macOS pair shares its rules through a `[data-theme^="macos"]` prefix selector, and `window-chrome.ts` gets one caption colour per id.
- Theme tests (tokens, menu surfaces, window chrome) cover every palette; the reference docs, the renderer `AGENTS.md` and `docs/macos-theme-mockup.html` are updated.
