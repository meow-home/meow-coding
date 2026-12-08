# Single Sub-agent Implementation Plan

Status: implemented
Spec: [Single Sub-agent](../specs/2026-12-08-single-subagent-design.md)

**Goal:** the `task` tool has one built-in subagent, `subagent`, that runs on the parent session's model
unless the user asked for a specific one (`model` argument). The three built-in roles (`research`,
`general`, `reviewer`) and **Settings → Sub-agents** (`subagentModels`) are removed. Custom agents in
`.meow/agents/*.md` / `userData/agents/*.md` stay.

**Architecture:**

- `src/main/meow-agent-manager.ts` — `resolveRequestedModel(query)` extracted from
  `resolveDelegationModel`; the `task` tool gets `resolveModel(query?)` instead of `resolveSubagent(type)`.
- `src/main/agent/subagent-roles.ts` — `BUILTIN_ROLES = [subagent]`; built-in takes every available tool.
- `src/main/agent/tools/task.ts` — `model` argument, default `subagent_type: 'subagent'`, plan-mode
  narrowing instead of the research-only rule, fixed excluded tool set, `start` event carries `model`.
- `src/main/agent/config.ts`, `src/shared/types.ts` — `subagentModels` and `BUILTIN_SUBAGENT_TYPES` removed.
- Renderer — `AgentsTab.tsx` deleted, Settings opens on Providers, sub-agent labels show the model.

**Tech Stack:** TypeScript strict, zod, Vitest. No new dependency.

## Global Constraints

- Code, UI labels, `[meow]` notices, test names and docs in **English**.
- Git commits: one per task, **no** `Co-Authored-By` trailer.
- IPC strings only via `Channels`; `src/shared` imports no Node/Electron. No new IPC channel is needed.
- Menus/popups keep using `BaseDropdown` / `BaseSelect`.
- Every code change updates the matching `AGENTS.md` entry and `docs/reference/*` page in the same commit,
  touching only the entries that changed and keeping each file's format.
- Comments only for non-obvious decisions.
- Single test file: `npx vitest run <path>`. Before completion: `npm run typecheck`, `npm test`.
- Do not change permission derivation (`deriveSubagentContext`), hooks, `task_id` resumption or the
  background path beyond what a task names.

## Facts the plan relies on

- `setModel` (`meow-agent-manager.ts:1140`) drops the runner and calls `register(agent)`, which rebuilds the
  `task` tool with the new `resolved.model` + `llmClient`. "Parent model at call time" therefore needs no
  extra code: the default path is the tool's own `opts.llm` / `opts.model`.
- `resolveDelegationModel` (`:1298`) already contains the query resolution against `availableModels()`
  with the ambiguous / unknown error texts. Only that half is extracted.
- `resolveSubagent` (`:1741`) shows how to build an `LlmClient` for a `ModelRef`
  (`resolveAgentConfig(cfg, agent.name, 'provider/model', accountId)` → `createLlm(...)`).

---

## Task 1 — Extract `resolveRequestedModel`

**Files:** `src/main/meow-agent-manager.ts`, `tests/unit/meow-agent-manager.test.ts`

1. Add `async resolveRequestedModel(query: string): Promise<ModelRef>` holding the `availableModels()` +
   `resolveModelQuery` + error branch of `resolveDelegationModel`. Error texts stay identical, except the
   "before delegating" suffix becomes neutral: `[meow] No models are configured. Add a provider in Settings.`
2. `resolveDelegationModel(source, query?)` keeps its no-query branch and calls `resolveRequestedModel`
   otherwise.
3. Tests: existing `resolveDelegationModel` tests stay green (update only the changed suffix); add direct
   tests for `resolveRequestedModel` — exact ref, fuzzy unique, ambiguous (error lists candidates), unknown
   (error lists available).

Commit: `refactor(agent): share requested-model resolution`

## Task 2 — One built-in `subagent`

**Files:** `src/main/agent/permission.ts`, `src/main/agent/subagent-roles.ts`,
`tests/unit/agent-subagent-roles.test.ts`, `tests/unit/agent-task.test.ts` (built-in assertion only)

1. `SubagentRole` gains `allTools?: boolean` (built-in only; a custom agent's `tools` list keeps today's
   meaning).
2. `BUILTIN_ROLES` becomes one entry: `name: 'subagent'`, `description: 'General-purpose agent: researches,
   implements and reviews'`, `allTools: true`, `tools: []`, `rules: {}`, and a system prompt combining the
   old `general` and `reviewer` guidance: do exactly the task, read before editing, verify (tests/diff), end
   with a report whose first line is `DONE`, `DONE_WITH_CONCERNS`, `NEEDS_CONTEXT` or `BLOCKED`.
3. Tests: built-ins are exactly `['subagent']`; a custom file named `subagent` overrides the built-in;
   existing custom-file tests (unknown tools filtered, `deny` beats `ask`, project beats user) unchanged.

Commit: `feat(agent): replace built-in subagent roles with one subagent`

## Task 3 — `task` tool: tools, plan mode, `model`

**Files:** `src/main/agent/tools/task.ts`, `src/shared/types.ts` (`subagent-event` gains `model?: string`),
`tests/unit/agent-task.test.ts`, `tests/unit/agent-task-tool.test.ts`

1. Constants: `DEFAULT_SUBAGENT = 'subagent'`, `EXCLUDED_TOOLS = new Set(['todowrite', 'question',
   'monitor'])`.
2. Tool set per run: `role.allTools ? [...opts.tools.keys()] : role.tools`, minus `EXCLUDED_TOOLS`; in plan
   mode keep only names whose `PLAN_RULES` value is `allow` or `ask`. Remove the "only research in plan
   mode" error from `resolveRole`.
3. Options: replace `resolveSubagent?: (type) => ResolvedSubagentModel | undefined` with
   `resolveModel?: (query: string) => Promise<ResolvedSubagentModel>` (throws with the `[meow]` message on
   no match). Replace `roleNames?: string[]` with `customAgents?: Array<{ name: string; description: string
   }>` for the description.
4. Model choice in `runSubagent`: `input.model` → `resolveModel(input.model)`; else `role.model` →
   `resolveModel('provider/model')`; else `opts.llm` / `opts.model`. Resolve **before** the user message is
   pushed and before any `start` event, so a bad model returns `{ error }` with nothing run or remembered.
   `onUsage` `used` and `maxOutputTokensWire` follow the resolved model exactly as `sub` does today.
5. Schema: `model: z.string().optional()` described as "Only set this when the user explicitly asked for a
   specific model for this task. Omit it otherwise: the subagent runs on this session's model.";
   `subagent_type` default `'subagent'`, described as "Omit for the general subagent. Custom agents: …"
   listing `name — description` (or "none" when there are none).
6. `start` events include `model` when it differs from the parent's.
7. Tests (rewrite the role-specific ones, keep the rest):
   - default `subagent` can write (old "general can write"); unknown type errors and lists `subagent`;
   - plan mode: the runner gets no `write`/`edit`/`apply-patch`/`git`, and no error is returned;
   - excluded tools never reach the runner, even for `allTools`;
   - no `model` → parent llm/model; `model` → `resolveModel` called with the query, its llm used, `onUsage`
     reports it; `resolveModel` throws → `{ error }`, no llm call, no session remembered, no `start` event;
   - a custom agent's frontmatter `model` goes through `resolveModel`;
   - replace remaining `subagent_type: 'research' | 'general' | 'reviewer'` with the default or a custom
     agent fixture, and the `/^sub-(research|general|reviewer)-/` id check with `/^sub-subagent-/`.

Commit: `feat(agent): let the parent pick a subagent model on request`

## Task 4 — Manager wiring

**Files:** `src/main/meow-agent-manager.ts`, `tests/unit/meow-agent-manager.test.ts`

1. Delete `resolveSubagent`. Pass `resolveModel: async (query) => { const ref = await
   this.resolveRequestedModel(query); …build client as resolveSubagent did… }`. If the resolved ref equals
   the parent's provider/model/account, return the parent's `llmClient` and `resolved.model`. A resolved
   model with no API key throws `[meow] Model "<label>" has no API key configured.`
2. `roleNames` → `customAgents: collectSubagentRoles(...).filter(r => r.name !== 'subagent')` mapped to
   `{ name, description }` (the default is never listed, even when a file overrides it).
3. Tests: replace the three `subagentModels: { research: … }` fixtures with a `task` call carrying `model:
   'cheap/cheap-model'`; billing at the subagent price and the background path keep their assertions; add
   one test that after `setModel` the next default subagent runs on the new model; one that an unknown
   `model` returns the tool error and the parent turn continues.

Commit: `feat(agent): resolve subagent models from the conversation`

## Task 5 — Remove `subagentModels`

**Files:** `src/shared/types.ts`, `src/main/agent/config.ts`, `tests/unit/agent-config.test.ts`

1. Delete `subagentModels` from `MeowSettings` and `MeowConfig`, `normalizeSubagentModels`, and its lines in
   load / `settingsToConfig` / `configToSettings`. Delete `BUILTIN_SUBAGENT_TYPES`. Keep `SubagentType =
   string` only if something still imports it after Task 6; otherwise delete it.
2. Tests: drop the `subagentModels` describe block and the codex round-trip assertion; add one test that a
   `meow.json` containing `subagentModels` loads, and `writeMeowConfig(settingsToConfig(...))` writes no
   `subagentModels` key.

Commit: `refactor(config): drop per-role subagent models`

## Task 6 — Renderer

**Files:** `src/renderer/src/components/settings/{SettingsDialog,AgentsTab}.tsx`,
`src/renderer/src/App.tsx`, `src/renderer/src/components/chat/{ChatPanel,SubagentOverlay}.tsx`,
`src/renderer/src/styles.css`, `tests/unit/panel-header.test.tsx`

1. Delete `AgentsTab.tsx`; remove the `agents` tab id, its `TAB_GROUPS` entry, the render branch, and the
   now-unused `Bot` import. Default `initialTab` and `App.tsx`'s `settingsTab` initial value and both
   `onOpenSettings` handlers use `'providers'`.
2. Delete the settings-only `.agents-tab`, `.subagents-header`, `.subagents-list`, `.subagent-card*`,
   `.subagent-role-*`, `.subagent-status-*`, `.subagent-icon-wrapper`, `.subagent-title-*`,
   `.subagent-tag`, `.subagent-reset-btn` rules — grep each class first; keep any the chat feed or overlay
   still uses (`.subagent`, `.subagent-name`, `.subagent-hero-role`).
3. Labels: carry `model` from the `start` event into the item state (App.tsx and ChatPanel handlers). Chat
   row: `sub-agent` for type `subagent`, `sub-agent (<name>)` for a custom agent, then ` · <model>` when set.
   Overlay tab: `sub-agent <id6>` for the default, `<name> <id6>` otherwise; hero role shows the same plus
   the model.
4. Test: `panel-header.test.tsx` fixture uses `subagentType: 'subagent'` and expects `sub-agent aaaaaa`;
   add a custom-name case.

Commit: `feat(ui): remove sub-agent settings, show requested subagent model`

## Task 7 — Docs

**Files:** `AGENTS.md`, `src/main/agent/AGENTS.md`, `src/main/agent/tools/AGENTS.md`,
`src/renderer/src/components/settings/AGENTS.md`, `docs/reference/{01,02,03,04,06,09}-*.md`

- Root `AGENTS.md` convention: "Custom subagent roles" → "Custom agents" (same keys, same no-`allow` rule).
- `03-agent-runtime.md` §3.11: built-in table → one `subagent` row; model precedence; plan-mode narrowing;
  excluded tools; "roles" → "custom agents". §3.x mode table: drop "only the `research` subagent may run".
- `04-tool-catalog.md` `task` schema line gets `model?`, default `subagent`.
- `06-data-and-storage.md`: remove `subagentModels` from `meow.json`; note an old key is ignored.
- `09-ui-guide.md`: Settings tab table drops `AgentsTab`; sub-agent label format.
- `01`/`02`: replace any "research/general/reviewer" mention.
- `src/main/agent/AGENTS.md` (`subagent-roles.ts`, `permission.ts`, `config.ts` rows) and
  `tools/AGENTS.md` (`task.ts` row): only those entries.
- Mark the spec `implemented` and this plan's status.

Commit: `docs: single subagent and custom agents`

## Task 8 — Verify

1. `grep -rn "subagentModels\|BUILTIN_SUBAGENT_TYPES\|'research'\|'reviewer'" src tests` returns nothing
   unrelated (hooks test strings may stay).
2. `npm run typecheck` and `npm test` pass.
3. Run the app (`npm run dev`): Settings opens on Providers with no Sub-agents tab; ask the agent to "use a
   subagent to list the files" → runs on the session model; "use a subagent on <other model>" → the row
   shows that model; switch the session model, repeat → follows it; plan mode → subagent runs read-only.
