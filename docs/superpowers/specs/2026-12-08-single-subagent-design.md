# Single Sub-agent — Design

Date: 2026-12-08 · Status: implemented
Touches: `src/main/agent/subagent-roles.ts`, `src/main/agent/tools/task.ts`, `src/main/agent/config.ts`,
`src/main/meow-agent-manager.ts`, `src/shared/types.ts`,
`src/renderer/src/components/settings/{SettingsDialog,AgentsTab}.tsx` (delete `AgentsTab`),
`src/renderer/src/App.tsx`, `src/renderer/src/styles.css`, tests, `AGENTS.md` files, `docs/reference/*`.

## 1. Problem

The `task` tool makes the parent model choose between three fixed roles (`research`, `general`,
`reviewer`), each with a hard-wired tool list. The default is `research`, which is read-only, so a
delegated implementation task silently gets a subagent that cannot edit. The subagent's model is chosen by
**Settings → Sub-agents** (`subagentModels`, one override per role), never by the conversation: when the
user says "have Sonnet do this", the parent has no way to honour it.

`delegate_session` already does this right: it runs on the source session's model and accepts an optional
free-form `model` resolved against the configured models (`resolveModelQuery`).

## 2. Goals and non-goals

Goals:

- One built-in subagent, named `subagent`. The three built-in roles are removed.
- A subagent runs on the **parent session's current model** by default.
- The parent passes `model` only when the user asked for a specific model; it is resolved the same way as
  `delegate_session`'s `model`.
- **Settings → Sub-agents** and the `subagentModels` setting are removed.

Non-goals:

- Showing background subagents in the Tasks panel, or messaging a running subagent (a later design).
- Nested subagents (still impossible: `task` is not in the subagent's tool map).
- Changing permission derivation, hooks, resumption via `task_id`, or background execution.

## 3. Decisions

### 3.1 The built-in `subagent`

`BUILTIN_ROLES` becomes a single entry:

| Field | Value |
|---|---|
| `name` | `subagent` |
| `description` | `General-purpose agent: researches, implements and reviews` |
| `tools` | Every tool in the map given to `createTaskTool`, except `todowrite`, `question` and `monitor` (computed at call time, see 3.3) |
| `system` | A general prompt: do exactly the task, read before editing, verify, and end with a concise report whose first line is `DONE`, `DONE_WITH_CONCERNS`, `NEEDS_CONTEXT` or `BLOCKED` |

`todowrite` (no `setTodos` sink), `question` (a subagent does not talk to the user) and `monitor` (no
monitor stores) are excluded because a subagent runner cannot serve them.

### 3.2 `task` schema

```
{ description: string, prompt: string, model?: string, subagent_type?: string,
  task_id?: string, background?: boolean }
```

- `subagent_type` defaults to `subagent`; any other value names a custom agent (6).
- `model` description: "Only set this when the user explicitly asked for a specific model for this task.
  Omit it otherwise: the subagent runs on this session's model." The configured model refs are listed
  in the description so the parent can choose precisely.

### 3.3 Plan mode

The "only `research` may run in plan mode" rule is replaced by: in plan mode the subagent's tool set is
narrowed to the tools `PLAN_RULES` does not deny (`read`, `glob`, `grep`, `webfetch`, `websearch`,
`skill`, plus `bash` under the existing write-shaped-bash guard). Permission derivation still applies
`PLAN_RULES` on every call, so a mode switch mid-run is enforced as before; the narrowing only keeps the
model from attempting tools it would be refused.

### 3.4 Model resolution

Precedence, first wins:

1. `model` argument of the call, resolved by `MeowAgentManager.resolveRequestedModel(query)` — the query
   half of today's `resolveDelegationModel`, extracted so both tools share it (exact `provider/model`,
   exact model id, then fuzzy words; ambiguous or unknown → tool error listing candidates, nothing runs).
2. A custom agent's `model` frontmatter.
3. The parent session's model **at call time**, so a model switch in the composer reaches the next
   subagent.

A resolved model that differs from the parent builds its own `LlmClient` (as `resolveSubagent` does
today) and is billed at its own price through the existing `onUsage(tokens, used)` path. Its
`maxOutputTokensWire` stays `DEFAULT_OUTPUT_WIRE_CAP`.

`createTaskTool`'s `resolveSubagent(type)` becomes `resolveModel(query?: string)`, returning
`ResolvedSubagentModel | { error: string }`.

### 3.5 Removing the setting

- `subagentModels` is removed from `MeowSettings`, `MeowConfig`, `normalizeSubagentModels`,
  `settingsToConfig` and `configToSettings`. An existing `meow.json` key is ignored on load and dropped on
  the next settings save — no migration step.
- `AgentsTab.tsx` and its `.subagent-*` settings styles are deleted; the `agents` tab leaves
  `TAB_GROUPS`; the Settings default tab becomes `providers`. `BUILTIN_SUBAGENT_TYPES` is deleted.
- `subagentMaxSteps` (meow.json only, no UI) is unchanged.

### 3.6 UI labels

The chat row reads `sub-agent (<type>)`; with one built-in it reads `sub-agent` when the type is
`subagent`, and the Sub-agents panel tab reads `sub-agent <id>`. When a non-default model was requested,
the `start` event carries `model` and both surfaces show it (`sub-agent · claude-sonnet-5-5`).

## 4. Data flow

```
parent model ── task({ prompt, model? }) ──▶ createTaskTool.run
   resolveRole(name)            → role (built-in `subagent` or custom)
   resolveModel(model ?? role.model)
       ├─ undefined  → parent llm + parent's current model
       ├─ match      → new LlmClient for that provider/model
       └─ error      → { error: "[meow] Model "x" is ambiguous. Pass one of: …" }
   tools = role.tools ∩ (plan mode ? plan-safe : all) − {todowrite, question, monitor}
   SessionRunner(...) → subagent-event start{ subagentType, model? } / delta / tool / done
```

## 5. Testing

- `agent-subagent-roles.test.ts`: built-ins are exactly `[subagent]`; custom agents still load, override by name, and filter unknown tools.
- `agent-task-tool.test.ts` / `agent-task.test.ts`: default type is `subagent`; no `model` → parent's model
  and client; `model` match → the matched client and `onUsage` `used`; ambiguous / unknown → error, no run;
  plan mode → tool map has no write tools; excluded tools never reach the runner.
- `meow-agent-manager.test.ts`: `resolveRequestedModel` shared by `delegate_session` and `task`; the
  parent's model switch reaches the next subagent.
- `agent-config.test.ts`: a `meow.json` with `subagentModels` loads and saves without it.
- `panel-header.test.tsx`: tab labels for the default type.
- `npm run typecheck`, `npm test`.

## 6. Custom agents (decided: keep)

Files in `.meow/agents/*.md` (project) and `userData/agents/*.md` (user) stay, unchanged in format and
discovery order (project → user → built-in, first wins by name). They are a separate, optional layer on top
of the default `subagent`, the same split as Claude Code's general-purpose agent vs. its custom agents:

- The parent picks one by name through `subagent_type`; omitted, it gets `subagent`.
- The `task` description lists each custom agent as `name — description`, so the parent can choose one when
  the task matches.
- A file named `subagent` overrides the built-in, like any other name today.
- A custom agent's `tools` list is still filtered to tools that exist; it is then narrowed by plan mode and
  the excluded set (3.1, 3.3) like the built-in.
- Docs and user-facing text call them **custom agents** instead of "roles". Code identifiers
  (`SubagentRole`, `subagent-roles.ts`, `collectSubagentRoles`) keep their names to limit churn.
