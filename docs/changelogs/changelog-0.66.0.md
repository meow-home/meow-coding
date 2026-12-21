# Changelog — Meow Coding v0.65.0 → v0.66.0

## 🚀 New Features

### Chrome tab reuse & cap
- Chrome now keeps one working tab per session (subagents share their parent's), so
  `browser_navigate` navigates that tab instead of opening a new one every time.
- When a session has no working tab, `browser_navigate` reuses an idle Meow-group tab on the
  same URL first, then the oldest idle Meow-group tab, and only opens a new tab when nothing is
  reusable.
- The **Meow** tab group is capped at 6 tabs: `browser_open_tab` reuses the oldest idle Meow tab
  at the cap instead of growing the group without bound. Results report `reused: true` when an
  existing tab was used.
- Tool descriptions and the turn reminder now guide the agent to reuse tabs and close them when
  done.

### Chrome control overlay
- While Meow drives a Chrome tab, a shadow-DOM overlay shows a 2px control frame around the
  viewport and a status pill (“Meow is controlling this tab”, localized) with a **Stop** button.
- Click/type/select/scroll/wait actions ring the target element, move an agent cursor there,
  show an action label (`click · button "Save changes"`) and play a click ripple.
- `browser_evaluate` switches the overlay to an amber “Waiting for your approval in chat” state
  while the chat prompt is open; **Stop** pauses control of that tab until **Resume** is clicked.
- The overlay follows the built-in shield's 15 s control lease and re-syncs after navigation.

## 🧹 Internal & Docs
- Extension: new `tab-policy.ts` (pure reuse/cap rules, unit-tested) and `overlay.ts` (shadow-DOM
  overlay); bridge commands carry `ownerId` and localized `overlayLabels`; new `overlay` command;
  manifest bumped to 0.4.0.
- Main: `ChromeBackend` sends the owner id and toggles the approval overlay around the script
  prompt; main i18n carries the overlay strings.
- Fixed a subpixel misalignment between the pane tab strip slot and the pane border below.
- Reference docs 04 and 08 and the shared / main / agent / tools `AGENTS.md` files updated; the
  overlay design mockup lives at `docs/reference/chrome-control-overlay-mockup.html`.
