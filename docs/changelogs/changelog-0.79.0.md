# Changelog — Meow Coding v0.78.1 → v0.79.0

## 🚀 New Features

### Images in remote sessions
- See the images of a shared session in Meow ChatUI: pictures in replies, screenshots from tools, and images attached to your messages. They load as you scroll to them and open large on a click.
- Only images that the shared session shows are sent, one by one on request. Large ones are shrunk first, and the server keeps no copy.
- Requires Meow ChatUI v0.16.0 or later.

## 🧹 Internal & Docs
- Added the `session.image` request to the remote control protocol, with unit and integration tests.
- Updated the remote control design and reference pages with what image data leaves the computer.
