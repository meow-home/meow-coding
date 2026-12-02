# Changelog — Meow Coding v0.55.0 → v0.55.1

## 🚀 New Features

### No more browser prompts once `browser_*` is allowed
- Allowing the browser tools once (`browser_*` → Allow in the permission rules, or "Always run automatically" on a permission prompt) now silences the in-page gates too: `browser_evaluate` runs its script and `browser_click` / `browser_type` / `browser_select` act on any site without a second question.
- "Run a script in this page?" and "Allow Meow to act on this site?" only appear while the tool is still set to Ask; Deny still blocks, and `browser.siteApproval: 'off'` keeps working as before.
- The allow reaches the tools as `ToolContext.preapproved`, so background subagents (which have no prompt channel) also stop stalling on those gates.

## 🧹 Internal & Docs
- `src/main/browser/browser-tab.ts` (`scriptGate`, `approvalGate`) and `src/main/browser/chrome-backend.ts` (`evaluate`) skip their prompts when the call is preapproved.
- Added unit tests for both gates and for the tool-to-backend flag forwarding.
- Reference docs (`docs/reference/03-agent-runtime.md`, `04-tool-catalog.md`, `08-integrations.md`) and the `src/main` / `tools` `AGENTS.md` updated.
