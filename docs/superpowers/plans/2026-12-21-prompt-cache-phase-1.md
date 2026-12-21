# Prompt Cache Phase 1 Implementation Plan

Status: implemented
Spec: [Prompt Cache, Phase 1](../specs/2026-12-21-prompt-cache-phase-1-design.md)

**Goal:** each request's messages are a prefix of the next request's messages, across turns, so the
provider can reuse its prompt cache.

## Global Constraints

- Read the spec first; it defines names, types and behavior. Do not widen the scope to its non-goals.
- Code, comments, test names and docs in **English**. Comments only for non-obvious decisions.
- **Do not commit, stage or push.** Leave changes in the working tree; the reviewer handles commits.
- Do not touch the untracked `docs/reference/*-mockup.html` files.
- Do not weaken, skip or delete a test unless the task names it as obsolete.
- Update only the affected entries in `src/main/agent/AGENTS.md`, `src/shared/AGENTS.md` and
  `docs/reference/`, keeping each file's format.
- Single test file: `npx vitest run <path>`. No real LLM API in tests.

---

## Task 1: Pure turn-context module

**Files:** `src/shared/types.ts`, `src/main/agent/turn-context.ts` (new), `src/main/agent/prompt.ts`,
`src/main/agent/env.ts`, `src/main/agent/message.ts`, `tests/unit/turn-context.test.ts` (new),
`tests/unit/env.test.ts`, `tests/unit/agent-message.test.ts`

1. Add `ChatTurnContext` and `ChatMessage.context?` (spec 3.1).
2. `env.ts`: `date` becomes the local calendar day `YYYY-MM-DD` (local getters, not `toISOString`). Test that
   it matches `/^\d{4}-\d{2}-\d{2}$/`.
3. `prompt.ts`: add `turnContextSections(env, memory, browser?): Record<string, string>` returning the keys
   `environment`, `git`, `memory`, `browser` in that order, absent when empty, with exactly the text
   `buildTurnReminder` produces today for each part. Keep `buildTurnReminder` working in this task by
   building it on top of the sections; its existing tests must pass unchanged.
4. `turn-context.ts`: `renderContext`, `renderContextUpdate`, `lastContextState`, `rebaseContext` as in spec
   3.1 and 3.3. All pure: never mutate the given items or messages; `rebaseContext` returns new objects for
   the messages it changes, and returns items unchanged when no state exists or there is no user message.
5. `message.ts`: a user message with `context` renders `note + "\n\n" + text`: in the string content, or in
   the text part when the message has images. With an empty text, send just the note. Keep the existing
   `turnContext` option for now (Task 2 removes it).
6. Tests: initial render; update with a changed, an added and a removed section; `null` when equal; state
   lookup skips messages without context; rebase onto a compaction marker and onto a plain request, removing
   later contexts and not mutating input; message rendering with and without images.

**Verify:** `npx vitest run tests/unit/turn-context.test.ts tests/unit/prompt.test.ts tests/unit/env.test.ts tests/unit/agent-message.test.ts`
and `npm run typecheck`.

## Task 2: Store the context on the user message

**Files:** `src/main/agent/loop.ts`, `src/main/agent/session.ts`, `src/main/agent/message.ts`,
`src/main/agent/prompt.ts`, `src/main/meow-agent-manager.ts`, `tests/unit/agent-loop.test.ts`,
`tests/unit/agent-message.test.ts`, `tests/unit/prompt.test.ts`, session store tests,
`tests/unit/prompt-cache-prefix.test.ts` (new), docs

1. `LoopDeps.turnContext` returns `Promise<Record<string, string>>`. The manager passes
   `turnContextSections(...)`. Remove `buildTurnReminder`; move its tests to
   `renderContext(turnContextSections(...))`.
2. `SessionStore.setMessageContext(id, messageId, context)`: replaces that message with a copy carrying
   `context` and rewrites the session file; no-op when the session or message is missing. New dep
   `LoopDeps.setMessageContext?(messageId, context)`, wired in the manager with `runSessionId(agent.id)`.
3. In `runSteps`, replace the `turnContext` field logic with the attach rules in spec 3.2, before the first
   request and before the first overflow check. A snapshot failure means no context, but the carry-over todo
   note is still attached. An aborted signal attaches nothing.
4. In `compact()`, the local `replace` helper passes its items through `rebaseContext`. Compute the state
   from the items **before** replacement, because the kept items may no longer hold it: give `rebaseContext`
   an optional state argument if needed. Sizes compared with `usable` must include the rebased context.
5. Remove `turnContext` from `ToLlmOptions` and `toLlmOpts()`. Replace the two obsolete tests
   ("prepends the turn-context reminder ...", in agent-loop and agent-message) with tests of the new behavior.
6. Loop tests: baseline on the first turn; only the changed section on the second; no `context` when nothing
   changed; a retry does not attach again; a run whose last item is an assistant message attaches nothing;
   a baseline is present after compaction and after hard truncation; a throwing `turnContext` does not fail
   the turn. Store test: `context` survives a reload from disk.
7. `prompt-cache-prefix.test.ts`: drive `SessionRunner` for at least four turns, each with a tool call, with
   `turnContext` returning a different `git` section every turn, and the stub LLM reporting
   `echoAllReasoning: () => true`. Deep-copy the messages of every request when it is made. Assert that each
   request's messages start with all messages of the previous request, and that `system` is identical.
8. Docs: `src/main/agent/AGENTS.md` (loop, message, prompt, env, session, new `turn-context.ts` row),
   `src/shared/AGENTS.md` if it lists `ChatMessage`, `docs/reference/03-agent-runtime.md` (turn context,
   reminder injection, environment), `04-tool-catalog.md` (`todoCarryOverNote` is now stored),
   `06-data-and-storage.md` (message `context` field).

**Verify:** `npx vitest run tests/unit/prompt-cache-prefix.test.ts tests/unit/agent-loop.test.ts tests/unit/agent-message.test.ts tests/unit/prompt.test.ts tests/unit/turn-context.test.ts tests/unit/meow-agent-manager.test.ts`,
the session store tests, and `npm run typecheck`.

## Task 3: Keep old tool outputs as sent

**Files:** `src/main/agent/message.ts`, `src/main/agent/loop.ts`, `src/main/meow-agent-manager.ts`,
`src/renderer/src/components/settings/ContextTab.tsx` and its i18n entry, `tests/unit/agent-message.test.ts`,
`tests/unit/agent-loop.test.ts`, `tests/unit/prompt-cache-prefix.test.ts`, docs

1. Remove `toolOutputMaxChars`, `keepFullTurns` and `recentTurnStart` from `message.ts`, and their uses in
   `toLlmOpts()` and in the manager's `buildContextSections` (drop its then-unused `compaction` parameter).
   Remove `DEFAULT_KEEP_FULL_TURNS` if nothing else uses it. Keep `truncate` and every use of
   `toolOutputMaxChars` in `compact.ts` and in the `compact()` summary prompt.
2. Obsolete tests: "keeps tool output from the most recent turns in full ...", "truncates every turn when
   keepFullTurns is 0" and "truncates tool output from older turns ...". Replace them with one test that old
   outputs are sent in full whatever `compaction.toolOutputMaxChars` is.
3. Extend the prefix test: tool outputs of 5,000 characters with `toolOutputMaxChars: 50`, `tailTurns: 1`.
4. The setting's hint becomes `Tool results are cut to this length in the text that compaction summarizes.`
   with a Vietnamese entry; remove the old key if unused.
5. Docs: the `toolOutputMaxChars` / `keepFullTurns` entries in `03-agent-runtime.md`,
   `06-data-and-storage.md` and `src/main/agent/AGENTS.md`.

**Verify:** `npx vitest run tests/unit/prompt-cache-prefix.test.ts tests/unit/agent-loop.test.ts tests/unit/agent-message.test.ts tests/unit/agent-compact.test.ts tests/unit/meow-agent-manager.test.ts`,
`npm run check:i18n`, `npm run typecheck`.

## Task 4: Anthropic breakpoints

**Files:** `src/main/agent/llm.ts`, `tests/unit/agent-llm.test.ts`, docs

1. Apply spec 3.5 for `provider === 'anthropic'` only: `providerOptions` with `cacheControl` on the last tool,
   `system` sent as `{ role: 'system', content, providerOptions }`, and breakpoints on the last user message and
   the last message. Remove the top-level `cacheControl` and `summaryEnd`. Pass top-level `providerOptions` only
   when the variant has options, unchanged. An empty system string stays a plain string without a breakpoint.
2. Update the tests that assert the old placement (top-level `cacheControl`, first message, after the summary).
   Cover: tools present and absent, a single user message (one message breakpoint), a tool-result tail (two
   message breakpoints), variant options still passed, and other providers unchanged in `system`, `tools` and
   `messages`.
3. Docs: `03-agent-runtime.md` and `07-providers-and-connections.md` caching paragraphs, `llm.ts` entry in
   `src/main/agent/AGENTS.md` if it mentions breakpoints.

**Verify:** `npx vitest run tests/unit/agent-llm.test.ts`, `npm run typecheck`.

## Completion

Reviewer: `npm run typecheck`, `npm test`, `npm run check:i18n`, `npm run build && npm run e2e`, then the
request-body measurement against a local fake server.
