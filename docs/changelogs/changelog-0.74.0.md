# Changelog — Meow Coding v0.73.0 → v0.74.0

## 🚀 New Features

### Full control of the screen (Windows)
- Meow can work with the real mouse and keyboard: click, double click, right click, drag, scroll, type and press shortcuts.
- It opens apps from Start or the taskbar and switches between windows, as you would.
- A glowing border on every monitor, a label with the current step and a large pointer show that Meow is in control.
- Press **Esc** to take the computer back at once. The **Stop** button and locking Windows end it too.
- Meow asks before it takes control, in every turn, on the same card as the apps it wants to use.
- Meow takes a picture after its actions, once the screen stands still. Apps you did not approve are minimized meanwhile and painted over in pictures.
- Pictures can show the desktop, the taskbar and Start with its recent files.
- Full control is now the default way of working when computer use is on. To keep your mouse and keyboard, turn off **Work with my mouse and keyboard** in Settings → Computer use.
- Known limits: your own mouse and keyboard keep working and can disturb an action. Esc has no effect while an app that runs as administrator is in front.

## 🐛 Bug Fixes
- Settings: a loading spinner shows while an update downloads, instead of a spinning cloud icon.

## 🧹 Internal & Docs
- Updated the computer use design and the reference pages for full control.
- `npm run smoke:desktop-helper` also checks that unapproved windows are painted over and that input is refused without full control.
