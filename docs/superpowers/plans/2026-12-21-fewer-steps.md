# Fewer Steps, Steadier Cache Implementation Plan

Status: implemented
Spec: [Fewer Steps, Steadier Cache](../specs/2026-12-21-fewer-steps-design.md)

## Global Constraints

- Read the spec first. Do not widen the scope to its non-goals.
- Code, comments, test names and docs in **English**. Comments only for non-obvious decisions.
- **Do not commit, stage, push or switch branch.** Work on `feat/fewer-steps`; the reviewer commits.
- Do not touch the untracked `docs/reference/*-mockup.html` files.
- Do not weaken, skip or delete a test. Keep each file's line endings.
- No real LLM API in tests.

## Task 1: Implement the spec

1. `src/main/agent/prompt.ts`: export `PARALLEL_TOOLS_NOTE` and add it to the `system` section after
   `CHAT_MEDIA_NOTE`, also when the base prompt is empty. `src/main/agent/tools/task.ts`: append it to `role.system`
   for every subagent run. `src/main/agent/tools/bash.ts`: one sentence in the description.
2. `src/main/agent/llm.ts`: `LlmStreamOptions.affinity?: string`; export `sessionAffinity(sessionId)`; pass the headers
   through the `headers` option of `streamText`, only for the OpenAI-compatible branch and only when `affinity` is set.
   They must win over the client's default `x-opencode-session`.
3. `src/main/agent/loop.ts`: `LoopDeps.affinity?: () => string | undefined`, resolved once per run and sent with every
   step, the cached summary request and the text summary (`CompactDeps.affinity?`). `src/main/meow-agent-manager.ts`:
   provide it from `activeSessionId(agent.id)` to the runner and to `createTaskTool`; `task.ts` resolves it when the
   subagent starts, so a later session switch does not change it. `compactNow` and `compactIdle` run outside a turn and
   need it too.
4. `src/main/agent/loop.ts` `cachedSummaryRequest`: require `cacheRead >= input`.
5. Tests: the note is in the system prompt (with and without a base prompt) and in a subagent's request; headers for a
   generic OpenAI-compatible endpoint and an opencode endpoint, none for Anthropic and Google, none without affinity;
   `sessionAffinity` is stable, differs per session and does not contain the session id; every step, both summary
   requests and a subagent carry the same affinity; the compaction condition at exactly half (used) and just below
   (text prompt).
6. Docs: `docs/reference/03-agent-runtime.md`, `04-tool-catalog.md` and `07-providers-and-connections.md`,
   `src/main/agent/AGENTS.md`, `src/main/agent/tools/AGENTS.md`, `src/main/AGENTS.md`: only the entries this changes.
7. Run and report the real output: `npm run typecheck`, `npm test`, `npm run check:i18n`,
   `npm run build && npm run e2e` (about 7 minutes: run it in the background and wait).
