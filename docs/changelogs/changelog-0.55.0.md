# Changelog — Meow Coding v0.54.5 → v0.55.0

## 🚀 New Features

### Run scripts in a signed-in page (`browser_evaluate`)
- The agent can now run JavaScript in a browser tab, like the DevTools console: top-level `await` works and the last expression comes back as JSON. It works in both the built-in browser and Chrome.
- This lets the agent call a site's own API with your signed-in session (for example Jira's REST API) instead of clicking through hundreds of form fields.
- Every script asks first: "Run a script in this page?" shows the site and the script, with `Run once` / `Deny`. Nothing is remembered between calls, localhost is not exempt, and `browser.siteApproval: "off"` does not skip it.
- In the built-in browser the script is refused if the page moves to another site while you are deciding. Results over 50 000 characters are truncated and flagged; a thrown error comes back as `script error: …`.

## 🧹 Internal & Docs
- New shared helpers in `src/shared/browser-evaluate.ts` (parameters, result formatting, approval prompt), also built into the Chrome extension.
- Added unit tests for the tool, both backends and the helpers.
- Reference docs (`docs/reference/04-tool-catalog.md`, `08-integrations.md`) and the `tools` / `shared` `AGENTS.md` updated.
