# opencode Core Port Implementation Plan

Status: implemented
Spec: [opencode Core Port](../specs/2026-12-21-opencode-core-port-design.md)

**Goal:** fewer wasted steps and tokens in the native agent, with four parts ported from opencode v2.

## Global Constraints

- Code, comments, test names and docs in **English**.
- **Do not commit, stage, push or switch branch.** Work on `feat/opencode-core-port`; the reviewer commits.
- Do not touch the untracked `docs/reference/*-mockup.html` files.
- Do not weaken, skip or delete a test.

## Task 1: Implementation (done, in the working tree)

`bash` timeout to background, tolerant `edit`, complete `grep`, cached compaction summary, with unit tests.

## Task 2: Documentation and full verification

Read the spec and `git diff` first; the code is the source of truth. Change only the entries the diff makes wrong or
incomplete, and keep each file's format.

1. `docs/reference/04-tool-catalog.md`: `edit` (tolerant tiers, `replace_all`, miss hints), `grep` (git file list,
   20 000 files and 20 s budget, incomplete notes, file as `path`, `(?i)`), `bash` (timeout moves the command to the
   background, and when it is still killed), and their rows in the tool table.
2. `docs/reference/03-agent-runtime.md` 3.8: the summary request that reuses the prompt cache, its conditions and
   its fallback to the text prompt; `02-architecture.md`: the `compact.ts` row.
3. `src/main/agent/AGENTS.md`: `background-process-store.ts`, `tools/text-match.ts`, `compact.ts`, `loop.ts`.
   `src/main/agent/tools/AGENTS.md`: `bash.ts`, `edit.ts`, `grep.ts`. `src/main/AGENTS.md`: `project-search.ts`.
4. Run, and report the real output of each:
   - `npm run typecheck`
   - `npm test`
   - `npm run check:i18n`
   - `npm run build && npm run e2e` (about 6 minutes: run it in the background and wait for it)
5. If a check fails, find the cause. Fix a stale doc or an obvious slip; if the fix would change the behavior in the
   spec, do not change it: report the test, the output and the cause.
