# AGENTS.md — tests/unit

Vitest unit + integration tests (node environment by default). One test file per module, covering the main
process logic, shared contract, and renderer modules (pure helpers, server-rendered components, or
targeted per-file jsdom tests for live browser behavior). Run with `npm test` (or `npx vitest run
tests/unit/<file>` for one file).

## Conventions

- **Never** call a real LLM API — agent tests use a stub `LlmClient` (`makeManager` in
  `meow-agent-manager.test.ts`) or `partsQueue` to script outputs.
- `ipc-contract.test.ts` guards the contract: every `AgentApi` method must exist, every channel
  string is asserted. **Update it whenever the IPC contract changes.**
- `i18n.test.ts` guards the Vietnamese dictionary: no empty value, `{placeholders}` preserved, and no
  key defined twice with different text across the `vi/*` fragments; `i18n-hook.test.tsx` (jsdom)
  proves `useT()` re-renders on a language switch and keeps `<html lang>` in step; `main-i18n.test.ts`
  covers the main-process tray dictionary. `npm run check:i18n` adds the source scan (every `t('…')`
  literal has a translation).
- Keep tests hermetic: temp dirs via `mkdtempSync(tmpdir())` + cleanup in `afterEach`/`finally`.
- Prefer testing observable behavior (events emitted, store contents) over internals.
