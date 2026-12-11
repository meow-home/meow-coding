# Changelog — Meow Coding v0.61.0 → v0.61.1

## 🧹 Internal & Docs
- Release CI: both jobs now cache the Electron and electron-builder binaries
  (`electron-<os>-<package-lock hash>`) and run `npm ci` in a 3-attempt loop. The v0.61.0 macOS leg
  died on `RequestError: getaddrinfo ENOTFOUND github.com` while `node_modules/electron/install.js`
  downloaded the Electron binary; the cache also shortens every run.
- `docs/reference/10-build-test-release.md` documents the cache, the retry loop, and the fact that
  re-running an old workflow run keeps the workflow file from that commit.
