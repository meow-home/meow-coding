# Changelog — Meow Coding v0.72.4 → v0.72.5

## 🚀 New Features

### Clearer sidebar in the Bento themes
- Projects have a folder icon and a bold name, and their sessions are indented under them.
- Long project names have more room: the project buttons take space only when they show.

## 🐛 Bug Fixes
- Background tasks: a finished task no longer keeps counting; its time stops when the task ends. Durations already saved wrong by earlier versions cannot be recovered.
- Background tasks: a task that was running when the app closed shows a dash instead of counting forever.
- Background tasks: shell rows show the command itself instead of the `cd` in front of it, and a finished shell is no longer marked as live.

## 🧹 Internal & Docs
- Unit tests cover the end time of background tasks.
