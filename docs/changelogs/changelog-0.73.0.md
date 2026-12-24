# Changelog — Meow Coding v0.72.7 → v0.73.0

## 🚀 New Features

### Computer use (Windows)
- Meow can see and use the desktop apps you approve: read a window, click, type, press keys, scroll and choose menu items.
- It works in the background, so you keep your mouse and keyboard while it does.
- It is off by default. Turn it on in Settings → Computer use, which states the risks first.
- Meow asks before each app, in every session. Browsers and trading apps can only be viewed, and terminals and editors cannot be typed into.
- Password managers, Windows security dialogs and Meow itself are always blocked, and you can deny more apps in the settings.
- A frame, a label and Meow's own pointer show where it works. You can turn them off in the settings.
- A bar above the message box names the app in use and has a **Stop** button.
- Known limits: Meow cannot open files with a double click, type into Excel cells or use apps that run as administrator.

### Images from tools
- Images returned by MCP tools reach models that accept images, and they show in the chat.
- Meow knows which models accept images. For a model it does not know, set **Accepts images** in the provider settings.
- Old tool images are no longer sent again with every request, which saves context.

### Fewer themes
- Six themes remain: Bento Light, Bento Dark, One Dark, Light+ and the two Sequoia themes.
- Terminal 84, Paper Ledger, Aurora Glass, Sticker Press, Cobalt 84, Kuromi Pastel and Kuromi Midnight are gone. If you used one of them, Meow switches to One Dark.

## 🐛 Bug Fixes
- Chat: prices such as $5 and $10 are no longer shown as math. Formulas need `$$…$$`.

## 🧹 Internal & Docs
- Added the design, the plan and the reference pages for computer use.
- Added `npm run smoke:desktop-helper`, which checks the Windows helper against its own test windows.
