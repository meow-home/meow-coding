# 03 — Native Agent Runtime

How a chat turn of the native "Meow" agent actually executes. Primary sources:
`src/main/meow-agent-manager.ts` (orchestration) and `src/main/agent/loop.ts` (`SessionRunner`).

## 3.1 Object model

```
MeowAgentManager                      one per app; owns every native agent
 ├─ agents:      agentId → AgentConfig
 ├─ resolved:    agentId → ResolvedAgentConfig (provider, model, apiKey, baseUrl, systemPrompt)
 ├─ runners:     agentId → SessionRunner
 ├─ controllers: agentId → AbortController (current turn)
 ├─ running:     Set<agentId>
 ├─ queues:      agentId → QueuedMessage[]   (max 5)
 ├─ activeSessions: agentId → sessionId
 ├─ backgroundTasks: agentId → taskId → { sessionId, cancel }
 ├─ turnPromises: agentId → Promise<void>    (in-flight turn, awaited before the next one)
 └─ redoStacks:  agentId → [{ items, turn }]
```

Delegated runs execute against a **fixed internal session** (`AgentRunContext.sessionId`), not the
dynamically selected one, so a user switching the UI-selected session mid-run never moves transcript,
usage, todo, replacement, or artifact writes. Delegation state itself lives in `SessionDelegationStore`
see [06 §6.4b](06-data-and-storage.md#64b-session-delegation-delegations).
The `delegate_session` tool is registered per runner by the manager, guards that only a user-origin run
may delegate (one level deep), and calls the composed service's `create` validated path. `create` first
spawns a **new sub-session** in the source's project (no target id is passed) and then queues the task on
it, so every delegation has its own transcript and runs independently.

`SessionRunner` is stateless between turns except for a few per-run counters; it reads and writes
the session transcript through callbacks (`getItems`, `appendMessage`, `appendTool`,
`replaceItems`) supplied by the manager, so the store stays the single source of truth.

## Delegation lifecycle

`SessionDelegationService` (`src/main/session-delegation-service.ts`) drives session-to-session
delegation by pumping one scheduler loop per target agent through a `DelegationRuntime`. It is the
only writer of `SessionDelegationStore` records.

- **Creation** (`create`, `createCli`) is validated up front and persists a durable `queued` record before any
  scheduling: only a user-origin run may delegate; a missing source session, a blank/`>32 KiB` task, and
  `>5` nonterminal records for the same source are all rejected. `create` then asks the runtime's
  `createSubSession` for a brand-new session in the source's project (same model as the source unless the
  tool's `model` query resolves to another configured model, normal build mode, with `parentAgentId` set
  for the sidebar) and targets that session; the runtime also pushes
  `workspace:changed` so the renderer lists it immediately.
  `createCli` delegates to the Antigravity CLI (`targetKind: 'cli'`, fixed target id `antigravity`), which runs the task in the source session's project folder.
- **Scheduling** — `start()`/`notifyAgentAvailable(agentId)` kick a target loop that selects queued
  work FIFO by `createdAt`. A busy target (per the runtime) parks the loop on a waiter that
  `notifyAgentAvailable` resolves; the loop never polls. `flush()` awaits until all pumps idle and
  `suspend()` stops new scheduling.
- **Prompt state** — while a delegated turn is `running`, a prompt may open (`notifyPromptState(true)`)
  moving the record to `waiting_for_input`; answering (`notifyPromptState(false)`) returns it to
  `running`. The terminal transition always starts from the latest nonterminal revision so a prompt
  that straddles the run's end is not lost.
- **Delivery** — on terminal status the service appends the target's result note idempotently
  (`delegation-result:<id>`), marks `deliveredAt`, then wakes the source. The result is truncated to
  64 KiB (UTF-8‑safe) with `resultTruncated`. Delivery is **data, not a prompt**: the transcript keeps
  the full body for the user, but `toLlmMessages` rewrites a `direction: 'result'` message into a
  pointer (`[delegation <id>] … read it with delegate_result`), the delegation monitor registered at
  creation is resolved (so `monitor.wait` can consume it), and the wake is a **fixed instruction**
  carrying no delegated text. It runs on the pinned source session and only when the source is idle.
  A wake that lands mid-turn is parked in `pendingDelegationWakes` and drained when that turn settles
  (outside the turn promise, which the wake turn awaits), so the promise "you are woken when it
  finishes" is never silently dropped; a source still inside its tool loop also sees the note on its
  next step, because the prompt is rebuilt from the transcript. Nothing is queued on the user queue
  and no instruction is persisted as a user turn.
- **Recovery** — `start()` interrupts in-flight `running`/`waiting_for_input` records (delivering the
  interruption once, never rerunning the target task), redelivers terminal results missing
  `deliveredAt`, repumps queued records, and runs retention cleanup.
- **Tool** — `MeowAgentManager.register` constructs the `delegate_session` / `delegate_result` tools
  bound to a narrow `deps.delegation` adapter (composed in `index.ts`) and tracks a fixed
  `AgentRunContext` per in-flight turn. `watchDelegation` registers the delegation monitor under the
  delegation id, pinned to the source session; a `delegate_cli` run also stamps the monitor with
  `cliAgentId` (`antigravity`), so the UI can tell a CLI delegation from a sub-session one. `MeowAgentManager.resolveDelegationModel` supplies the sub-session's model: the source's model
  by default, or a user-requested one resolved through `resolveRequestedModel` (the same query
  resolution the `task` tool uses, see [3.11](#311-subagents-the-task-tool)) against the configured
  providers/accounts (ambiguity is an error listing the candidates).

## 3.2 Registration (`MeowAgentManager.register`)

Called on `init`, `addAgent`, and after any change that invalidates the runner (mode, variant,
model, settings reload). Steps:

1. Bump `registrationVersion` for the agent — a late async result from a superseded registration is
   discarded by comparing versions.
2. Load `meow.json`, `resolveAgentConfig(cfg, agentName, env, agentModel, getSecret, {accountId, resolveEndpoint})`
   → provider, model, apiKey, baseUrl, systemPrompt.
3. `LimitsService.resolveLimits` → `{ context, output }` (see [3.9](#39-context-and-output-limits)).
4. `resolveOutputTokens(...)` → the **output reserve** used for budgeting (distinct from the wire value).
5. Collect skills (`collectSkills`) and instruction files (`loadInstructions`).
6. Create the `LlmClient` with retry hooks:
   - `onReducedBudget(realLimit)` → `learnedLimits.recordMaxTokensLimit`
   - `onRetry({attempt,maxAttempts,delayMs})` → emits a `retry` `ChatEvent` so the UI can show "Retrying…"
7. Build the `task` tool via `createTaskTool(...)` with the parent's permission resolver, ask
   bridge, snapshot store, role names, subagent model resolver, and background callbacks.
8. Assemble the runner tool map: default tools + user tools + MCP tools, then override `task`,
   `revert`, and (when `lsp.enabled`) `lsp`.
9. Resolve `variantOptions` (Codex accounts ask the connections manager; otherwise the catalog's
   variant body). An invalid variant is cleared and, for Codex, `onVariantInvalidated` fires so the
   workspace record is updated too.
10. Construct the `SessionRunner`.

The `system` prompt is passed as a **function**, re-resolved once per run:

```ts
system: () => buildSystemPrompt({
  baseSystemPrompt: resolved.systemPrompt,
  modeNote,                              // plan-mode instructions, or ''
  instructionText: instructionsText(loadInstructions(agent.cwd)),
  skillsText: skillListText(collectSkills(...)),
  memoryRules: memoryEnabled ? memoryRulesText(agent.cwd) : ''
})
```

so a newly added skill or an edited `AGENTS.md` takes effect on the next turn without a reload.
Each turn the runner also resolves the dynamic context sections once per run (`turnContext`: env snapshot + memory index + browser state, split into ordered sections by `turnContextSections`) and attaches the baseline or an update to the last user message's `context` (`turn-context.ts`); `toLlmMessages` renders it in front of that message's text, so every earlier request stays a prefix of the next one.

The runner and the `task` tool also receive `affinity: () => sessionAffinity(this.activeSessionId(agent.id))`
(see [07 — providers and connections](07-providers-and-connections.md)). The loop resolves
it once per run — and `compactNow`/`compactIdle` resolve it when they run outside a turn — then sends it
with every step, the cached summary request and the text summary; a subagent resolves the parent's
affinity when it starts, so a later session switch does not change it.

## 3.3 Sending a message

`send(agentId, text, images?, displayText?, via?)` (`via: 'remote'` marks a message sent from a linked web page, also when it
waits in the queue or is steered in):

- If a turn is running → `enqueueMessage` (cap `MAX_QUEUE = 5`; over the cap emits an English
  `[meow]` error) and return.
- Otherwise `runTurn(...)`, then `drainQueue(...)` recursively until the queue empties.

`runTurn` first awaits `turnPromises.get(agentId)` if present. This matters: a turn aborted mid-tool
is still winding down after `running` was cleared (killing a process tree takes time and the tool's
result is appended when the kill settles). Appending the next user message first would leave an
orphan tool item and providers reject the whole conversation with
`400 tool message without a preceding tool_calls`.

`runTurnInner`:

1. Build the user `ChatMessage`; `text` gets `referenceHints(cwd, text)` appended (resolved
   `@path` mentions), `displayText` keeps the raw input the user typed.
2. Append to the active session, emit `user-message`.
3. If no API key is resolved, emit an error and stop.
4. Ensure a runner exists, create an `AbortController`, mark running, increment the turn counter,
   emit `turn-started`, clear the redo stack, `snapshots.beginTurn`.
5. `await runner.run(signal)`; `snapshots.commitTurn` returns the touched-file paths, and the turn's
   last assistant message is captured as `finalText` (both stored on the run's `ActiveRun` for
   delegation correlation). Only an assistant message appended during this turn counts (message ids
   present before the run, and a compaction summary, are skipped), and a turn whose signal was
   aborted settles as `cancelled` even if it streamed partial text.
6. `finally`: clear running/controller, resolve any pending prompt with `null`, and remove the run's
   active record.

Runner transcript/usage/todos/artifact callbacks route to the run's *fixed* session via
`runSessionId(agentId)` (the `AgentRunContext.sessionId`) rather than the UI-selected session, so a
delegated turn keeps writing to its target session even if the user switches sessions mid-run.

## 3.4 The turn loop (`SessionRunner.run`)

```
resolve system prompt (once per run)
resolve compaction knobs from the model context window (once per run)
loop:
  if aborted            → emit done{reason:'stopped'}; return
  steers = takeSteers()
  if steers.length > 0  → append each as a user message, emit user-message,
                          reset steps = 0, continue        ← steering
  steps++ (not on a recovery re-run)
  isLastStep = maxSteps > 0 && steps >= maxSteps   (maxSteps 0 = unlimited)
  pruneImages()         (20 live tool images → all but the newest 5 are marked `dropped`)
  await compactIfOverThreshold(signal)
  llmMessages = toLlmMessages(items, opts)  (+ recoveryNote() on a recovery re-run, + MAX_STEPS_PROMPT when isLastStep)
  emit step-start{step}
  guard = createResponseGuard()
  stream = llm.stream({ ..., antiRepetition only from recovery level 2+ })
  for each part (every text/reasoning/tool-call part goes through the guard first):
    text / reasoning → append to buffer, emit delta
    tool-call        → accepted: record ToolCallData (SDK-invalid → denied with an error), emit tool-start
    guard verdict ≠ ok → abort the step's stream
    finish / error   → as before (error: compact-on-reject retry)
    retryable error after output → emit step-discarded{reason:'interrupted'}, back off, re-run the step
                       (≤ MAX_INTERRUPT_RETRIES = 3 in a row, then keep the partial output and emit error)
  repetition with no calls → this.recovery.onHit('repetition') climbs the ladder (recovery-policy.ts):
    level 1-3 → emit step-discarded{recovery:{level,of:3}}, re-run the step with an ephemeral recoveryNote()
                (level 2+ also sets antiRepetition; level 3 force-compacts first); transcript untouched
    level 4   → emit step-discarded (no recovery field); pauseForRecovery(): top-level sessions (pauseOnStuck)
                emit prompt-request{kind:'question', options:[Continue, Stop], custom:true} and await the answer —
                Continue re-runs the step, custom text becomes a real user message and steps resets to 0,
                Stop/dismiss/no pauseOnStuck persists the clean prefix and emits done{stuck, stuckCategory:'stream'};
                aborted while waiting → done{stopped}
  tool-flood / interleaved / repetition after calls → cut: keep text before the first call and the accepted calls
  (a cut step is not a clean step; onCleanStep() only runs when the step is neither a hit nor a cut)
  append the assistant message
  decide hooks + permission for every call (up front, concurrently)
  run calls in model-order batches (concurrencySafe + allow together, ≤ 10 in flight; others alone)
  append each result in model order; a tool-loop verdict or the cut adds a [meow] note to that result
  (images a tool saved with `ToolContext.saveImage`, today those in MCP results, are stored on the call as
  `images: ToolImage[]`; `toLlmMessages` sends them inside the
  result on Anthropic/Google, in one user message after all results of the step on OpenAI-compatible providers,
  and as a text note when the model does not read images or the image was dropped; pruning in batches breaks
  the provider's prompt cache at most once per 15 images, and the files stay so the chat still shows them)
  a tool-loop trip, or a repetition surviving alongside calls, climbs the same ladder (several trips in
  one response move it once): level 2 sets antiRepetition on the next step, level 3 force-compacts first,
  past level 3 → the same pauseForRecovery() pause (Continue/Stop/custom), Stop ending
  done{stuck, stuckCategory: 'tool'|'stream'}
  if no tool call:
    if length/max_tokens and resumes < MAX_LENGTH_RESUMES → append continuation nudge (user msg), continue
    if a normal finish and the todo list still has pending/in_progress items (once per run)
      → append todoEndOfTurnNote (hidden <system-reminder> user msg), continue
    emit done{reason: isLastStep ? 'max-steps' : classifyFinish(finishReason)}; return   ← a text-only answer on the last (tool-less) step is still max-steps
  if isLastStep   → emit done{reason:'max-steps'}; return
```

Notable details:

- `visibleToolDefs()` filters out tools whose permission decision is `deny`, so a denied tool is not
  even advertised to the model.
- On the last step, tools are removed entirely and a final user message is appended:
  `"Final step: wrap up and provide your final answer now. Tool calls are disabled."`
- A truncated answer (`finishReason === 'length'`/`'max_tokens'`, no tool calls) resumes the turn by
  appending a continuation `<system-reminder>` user message, up to `MAX_LENGTH_RESUMES` (3) times per
  run; past the cap it reports `done{reason:'length'}` so the UI can tell the user the answer was cut
  off. A `refusal`/`content_filter` finish reports `done{reason:'refusal'}` — never `complete`.
- Usage is emitted **per step**, not only at the end, so cost is recorded even if the user hits Stop.
- Stream text and reasoning deltas are incremental and concatenated verbatim. The per-step
  response guard (`response-guard.ts`) cuts a response at 32 tool calls (`tool-flood`), at a
  call → text → call pattern (`interleaved`, a model inventing results it never received), or at a
  character-level tandem repeat (`repetition`, `repeatDetector`). A repetition with no calls is
  discarded and climbs the sliding-window recovery ladder (`recovery-policy.ts`, `RecoveryPolicy`):
  levels 1-3 re-run the step (an ephemeral `<system-reminder>` `recoveryNote()` user message, never
  written to the transcript; level 2+ also adds `antiRepetition`; level 3 force-compacts first). 3
  clean steps in a row (`onCleanStep()`) reset the ladder to 0, so stumbles far apart in a long turn
  never add up. Every other cut (`tool-flood`/`interleaved`, or a repetition alongside calls) keeps the
  accepted calls, notes the cut on the last result, and never ends the turn by itself — a cut step is
  also not a clean step, so it does not reset the ladder either.
  The tool-loop detector compares completed call + result fingerprints, so test/edit/test progress is
  not flagged; idle `bash_output` polling gets a "wait" note, other repeats a "change course" note. The
  loop never adds a synthetic user message for a tool-loop note; that recovery text is a
  `<system-reminder>[meow]` note on a tool result. A tool-loop trip, and a repetition that survives
  alongside calls, climb the same recovery ladder as a no-call repetition (several trips in one
  response move it once, per step): level 2 sets `antiRepetition` on the next step, level 3
  force-compacts first (`stuckTool` records which tool tripped it, when applicable). Past level 3,
  automatic recovery is exhausted: `pauseForRecovery()` pauses a top-level session (`pauseOnStuck`,
  set by `MeowAgentManager`) with a `prompt-request{kind:'question'}` — Continue / Stop, plus free text
  — and awaits the answer instead of ending the turn. Continue resets the ladder (`recovery.reset()`)
  and re-runs; custom text is appended as a real user message and `steps` resets to 0, so the turn
  continues as if the user had typed it; Stop, a dismissed prompt, or a subagent (`pauseOnStuck` unset,
  e.g. the `task` tool's runner) ends the turn `stuck`/`tool` or `stuck`/`stream`; an abort while
  waiting on the prompt ends the turn `stopped` instead. Each hit still logs one
  `[meow] recovery …` line, and the pause outcome logs a `[meow] recovery … pause=continue|custom|stop`
  line of its own.

### Constants

| Constant | Value | Where |
|---|---|---|
| `DEFAULT_MAX_STEPS` (loop fallback) | 50 | `loop.ts` |
| `DEFAULT_MAX_STEPS` (config default, what is actually passed) | 100 | `config.ts` |
| `DEFAULT_SUBAGENT_MAX_STEPS` | 30 | `config.ts` |
| `MAX_COMPACT_PER_RUN` (cost guard) | 10 | `loop.ts` |
| `MAX_OVERFLOW_RETRIES` | 2 | `loop.ts` |
| `MIN_COMPACTION_GAIN` | 0.2 | `loop.ts` |
| `MAX_LENGTH_RESUMES` | 3 | `loop.ts` |
| `MAX_QUEUE` | 5 | `meow-agent-manager.ts` |
| `MAX_TOOL_CALLS_PER_RESPONSE` | 32 | `response-guard.ts` |
| `MAX_TOOL_CONCURRENCY` | 10 | `tool-scheduler.ts` |
| `RECOVERY_RESET_STEPS` | 3 | `recovery-policy.ts` |
| `RECOVERY_AUTO_LEVELS` | 3 | `recovery-policy.ts` |

## 3.5 Tool execution (`SessionRunner.runCall`)

1. Resolve the decision: `allow` → run; `deny` → refuse with
   `tool "<name>" is not permitted in the current mode`; `ask` → emit `prompt-request`
   (`kind: 'permission'`) and await the user's `PromptResponse`. The pending prompt's content is
   stored in the manager so a remounted chat panel (session switch) can restore it via `getPendingPrompt`
   instead of leaving the agent waiting forever.
2. On denial the call is marked `permission: 'denied'` with an error string; it is still appended to
   the transcript so the model sees the refusal.
3. On allow, build the `ToolContext`:

| Field | Purpose |
|---|---|
| `cwd` | The agent's working directory |
| `signal` | Abort signal of the current turn |
| `agentId`, `taskId`, `turn` | Identity/trace correlation |
| `snapshots`, `snapshotAgentId` | Undo support; a subagent snapshots under the **parent's** id |
| `diagnostics(filePath, text)` | LSP diagnostics, injected only when `lsp.enabled` |
| `setTodos(todos)` | Todo sink (absent for subagents, which is why they never get `todowrite`) |
| `getTodos()` | Reads the session's current todo list back (a `LoopDeps` dep, also passed through to `ToolContext` so `todowrite` can compare against the previous list) so the loop can nudge a stale one and restate a carried-over list at turn start; absent for subagents, which is also why they never get the nudge |
| `emitSubagent(taskId, e)` | Bubbles subagent progress up as `subagent-event` |
| `ask(question)` | Emits `prompt-request` (`kind: 'question'`) and awaits the answer |
| `askComputerAccess(request)` | Emits `prompt-request` (`kind: 'computer-access'`) and awaits the answer; only an explicit allow counts. No permission rule or saved always-allow answers it. Absent when nobody can answer (`LoopDeps.unattended`, a background sub-agent), so the request is denied at once. A foreground sub-agent asks through its parent session |
| `preapproved` | `true` when the user chose the tool-level `allow`: a rule that differs from the built-in defaults, a saved always-allow or a PreToolUse hook (`isPreapproved` in `permission.ts`). A default allow or a prompt answer does not set it; tools with their own in-page gate (`browser_*`) skip that second prompt |
| `saveAlwaysAllow(toolName)` | Saves the same project-level always-allow the permission prompt's Always button saves (`SavedPermissions`), so an in-page gate's `Always allow` answer stops the following calls from prompting |
| `onFileRead(filePath)` | Returns a `<system-reminder>` block with nearby `AGENTS.md`/`CLAUDE.md` content, deduped across the session |
| `onArtifact(entry)` | Records a created/edited file for the Artifacts panel |
| `backgroundProcs` | Store for long-lived background shell processes (`bash run_in_background` / `bash_output` / `kill_shell`) |
| `monitors` | Store for async watches over background shells (`monitor` tool); absent for subagents. `list()` stays watching-only for the agent, `snapshot()` adds the last 20 resolved watches for the UI's background tasks card, and `cancel()` stops a watch or dismisses a resolved entry without touching the target |
| `pollMonitors` | Store for interval command watches (`monitor` command mode); absent for subagents. Same `snapshot()`/`cancel()` surface; both stores call `onChange(agentId)` on every change, which main pushes as `procs:monitors-changed` |

4. `await def.run(input, ctx)` → `{ output?, error? }`; thrown errors become `call.error` formatted by `formatToolError` (Error.message / string / JSON, never `[object Object]`).
5. After the call's batch settles, `finishCall` runs the tool-loop check, attaches any note, appends the tool item in model order, and emits `tool-result`.

For `monitor(..., wait: true)`, registration and foreground delivery are race-safe even when the
condition already exists in the shell buffer. A resolution consumed by the active waiter becomes
that call's tool result and does not also inject a feed notification. When the 60-second foreground
window expires or is aborted, its waiter detaches; a later resolution follows the normal background
notification/wakeup path instead of being silently consumed.

### Question echo

A `question` call's answer is the user's own words, so the loop echoes it into the transcript as a
real user message (`SessionRunner.echoQuestionAnswer`, fed by the `metadata.answer` the tool
returns): the feed reads as a conversation instead of burying the answer inside the tool card, and
the model sees it as a user turn too. The echo is appended **after** `finishCall`, because the tool
row is only appended once the tool has run — echoing from inside the tool would store the answer
before the question and make a reload disagree with the live feed. An unanswered (empty/cancelled)
question carries no metadata and is not echoed. The feed does not draw the echo as a bubble of its own:
`clusterToolRows` folds it into the answered-question row (see [09](09-ui-guide.md)).

The model genuinely receives the answer twice (the `User answered: X` tool result and the user turn
`X`), which has a knock-on effect: `toLlmMessages`' `lastUserIndex` moves to the echo, so the
question step's reasoning is no longer replayed on the next step.

### Instruction attachment on read

`onFileRead` implements opencode's behavior: when the model reads a file, the nearest
`AGENTS.md`/`CLAUDE.md` files walking up to the repo root are appended to that tool's output inside
`<system-reminder>` tags. Files already inlined into the system prompt
(`systemInstructionPaths`) or already attached earlier this session (`attachedInstructions`) are
skipped, so instructions are never repeated.

## 3.6 Permissions

`src/main/agent/permission.ts`.

```
decide(ctx, toolName, input):
  if mode === 'plan' and tool === 'bash' and isWriteBashCommand(input.command) → 'deny'
  combined = { ...ctx.rules, ...rulesForMode(ctx.mode) }      // plan rules win
  if any matching pattern maps to 'deny'                       → 'deny'
  if mode !== 'plan' and ctx.isSavedAllow(tool)                → 'allow'
  if any matching pattern maps to 'allow'                      → 'allow'
  else                                                          → 'ask'
  finally: if 'ask' and !ctx.canPrompt                          → 'deny'
```

- **Patterns**: exact name, `prefix*` (e.g. `browser_*`), or `*`.
- **`canPrompt: false` means deny.** No channel to ask through is not permission to proceed. This is
  what makes background subagents safe.
- **Plan mode** (`PLAN_RULES`) allows `read`, `glob`, `grep`, `webfetch`, `websearch`, `skill`,
  `question`, `task`; asks for `bash`, `browser_*` and `computer_*`; denies `write`, `edit`, `apply-patch`,
  `revert`, `git`, `todowrite`, `computer_app_act`, `computer_screen_act`, `computer_use`.
- **Bash is the leak.** A model denied `write` will happily run `sed -i`, `echo > file`, or
  `node -e "fs.writeFileSync(...)"`. `isWriteBashCommand` detects write redirects, write-ish command
  tokens (`sed -i`, `perl -i`, `tee`, `dd`, `mv`, `rm`, `cp`, `mkdir`, `touch`, `chmod`, `chown`,
  `install`, `truncate`, `mkfifo`, `unlink`, `rmdir`, `apply-patch`) and Node/Python write APIs, and
  those are **denied outright in plan mode**, not merely asked about.
- **Saved allows** ("always allow" in the prompt UI) are persisted per project+tool in
  `permissions.json` and deliberately do **not** bypass plan mode.

Defaults from `DEFAULT_MEOW_CONFIG.permission`:

| Rule | Tools |
|---|---|
| `allow` | `read`, `write`, `edit`, `glob`, `grep`, `apply-patch`, `todowrite`, `task`, `revert`, `skill`, `question`, `browser_*`, `computer_*` |
| `ask` | `bash`, `office` |

`computer_*` is allowed because every app needs the user's approval on a card of its own; no permission rule and no saved
allow answers that card.

The `browser_*` default lets the tools run without a permission prompt but does not skip the browser's own
site and script prompts. Defaults are merged into `meow.json` on every settings save, so a stored
`browser_*: allow` is treated as the default; see `ToolContext.preapproved` in [3.5](#35-tool-execution-sessionrunnerruncall).
An explicit per-tool rule (`browser_evaluate: allow`, `browser_click: allow`, `browser_type: allow`,
`browser_select: allow`) is not a default and counts as the user's choice, so it skips the matching gate;
Settings → Permissions shows those gated tools with their own rows (Ask until chosen) and picking Allow
on the `browser_*` row writes all four explicit allows.

Tools not listed anywhere fall through to `ask` (this is how MCP and user tools behave until a rule
is added).

## 3.7 Message queue and steering

Two different behaviors share one queue:

- **Queued** — the user sent a message while a turn was running. It shows as a `queued` badge row in
  the feed; `removeQueued` / `editQueued` manage it (`Channels.ChatQueueRemove` / `ChatQueueEdit`).
- **Steering** — `injectSteers()` calls `takeSteers()` at the top of every loop iteration and again
  before the turn is allowed to end (a text-only final answer, or the last allowed step): it drains
  the whole queue into the running turn as user messages and **resets `steps` to 0**, giving the
  continued work a fresh step budget (mirroring opencode's `currentStep` reset). A message sent
  while the final answer streamed therefore continues the same turn — no `done` is emitted in
  between, so the UI never announces a finished turn (or a sub-agent's finished run) and then
  restarts one. Only real endings get past it: Stop, an error, a stuck pause.

`removeQueued` also calls `store.removeMessage(...)` and emits `message-removed`, so deleting a
message that was already injected removes its bubble everywhere.

`stopAndDrain` (what the Stop button calls) aborts the turn but **keeps the queue** and immediately
starts the next queued message.

**Send now** (`sendQueuedNow`, `Channels.ChatQueueSendNow`) is the same two steps on purpose: it moves
the clicked message to the head of the queue, re-emits `queue-updated`, then calls `stopAndDrain` when a
turn is running (or `drainQueue` when the agent is idle). Going through the abort path — instead of
starting a second turn beside the running one — is what lets the aborted turn's tool results settle
before the new turn appends its user message. Without a click, a queued message keeps the old
behaviour: `takeSteers()` injects it at the next loop step or at the end-of-turn check, so it
continues the running turn; only a turn that ends abnormally (stop, error, stuck) leaves it for
`drainQueue` to start as the next turn.

## 3.8 Context compaction

`src/main/agent/compact.ts` + `SessionRunner.compactIfOverThreshold`.

### Budget

```
usableContextTokens(limit, buffer, outputReserve) = limit - buffer - outputReserve
```

- `buffer` covers what the transcript estimate cannot see: system prompt and tool definitions.
- `outputReserve` covers what the model is still going to write. Omitting it let a prompt fill the
  window and then be rejected mid-answer.
- If `usable <= 0` (tiny context window), compaction still runs against the hard ceiling
  `limit - reserve` so self-healing is never disabled.

### Auto knobs

`resolveCompactionSettings(raw, contextLimit, outputReserve)` fills any knob left `undefined` from
ratios of the model's context window, with floors:

| Knob | Ratio | Floor |
|---|---|---|
| `buffer` | 0.15 | 10 000 |
| `keepTokens` | 0.06 | 4 000 (also clamped to ≤ half the usable context) |
| `toolOutputMaxChars` | 0.015 | 1 500 |

Explicitly configured values pass through unchanged as overrides.

### Trigger

At the start of every step:

```
estimate        = estimateUsage(toLlmMessages(items, opts))     // ~3.5 chars/token
providerTokens  = last reported total from the provider
usedTokens      = max(estimate, providerTokens)
if usedTokens < usable → return
```

The provider count is trusted because it includes the system prompt and tool definitions, but it
lags behind tool outputs appended after the last response — hence the `max`.

The same split is what the UI's context panel reports (`agent/context-report.ts`, fed by
`MeowAgentManager.getContextInfo`): the system prompt measured section by section
(`systemPromptSections`, one line per labeled part), the memory index, every tool definition
(`toolDefinitionTokens` — name + description + JSON schema, zod converted via `z.toJSONSchema` so a
zod tool is not counted as `{}`), the built-in and MCP buckets split on the `mcp__` prefix, and the
transcript via `estimateUsage(toLlmMessages(items))`.

### Ladder

1. **LLM summarization** (`compact`) — always summary-first once the threshold is crossed:
   - `selectHeadTail(items, keepTokens, tailTurns)` splits the transcript; the tail is the most
     recent `tailTurns` turns that fit in `keepTokens` (always at least one turn).
   - Any previous compaction pair is stripped from the head and its summary is passed separately as
     `<previous-summary>` so it is updated rather than re-summarized.
   - `fitHeadToBudget` drops the oldest turns until the summary prompt itself fits the window.
   - When the kept tail exceeds `keepTokens` (one long last turn, with or without earlier turns) or the
     head is empty, `splitWithinTurn` summarizes the earlier turns plus the older steps of the last
     turn instead: the result is `[marker, summary, original request, recent steps…]`, cut only at
     step starts so no tool result loses its assistant message.
   - **Cached summary** (`compactWithPrefix`) — when the last finished step's request can be repeated,
     the summary is requested by resending it unchanged (system, tools, messages, variant options) with
     `buildInlineCompactionPrompt` appended as a user message, so the provider reads the history from
     its prompt cache instead of billing it again. Used only when that step finished under 5 minutes
     ago (`PROMPT_CACHE_TTL_MS`), read at least half of its prompt from cache (`cacheRead >= input`:
     `MessageTokens.input` is only the uncached part of the prompt, the whole prompt is
     `input + cacheRead + cacheWrite`), and at least `SUMMARY_MIN_OUTPUT_TOKENS` (8 000) tokens of the
     window stay free for the summary. Forced compaction (context overflow, repetition recovery) clears
     the saved request and always uses the text prompt; a reply that calls a tool, fails, or
     does not contain the `## Objective` template falls back to `compactTranscript`.
   - `compactTranscript` runs a tool-less LLM call with `COMPACTION_SYSTEM` and a fixed markdown
     template (Objective / Important Details / Work State {Completed, Active, Blocked} / Next Move /
     Relevant Files).
   - On success the transcript is replaced with `[marker user message, summary assistant message,
     ...tail]` and `compacted` is emitted. The marker text is the constant
     `COMPACTION_MARKER = 'What did we do so far?'`. Every replacement is rebased: `rebaseContext`
     strips all stored contexts and re-attaches the full baseline for the newest state — captured
     before the replacement — to the first user message (the marker, or the first kept request).
     Sizes compared with `usable` include the rebased context.
   - If the result is still over the target it is hard-truncated in the same call. A compaction that
     shrinks the context by less than `MIN_COMPACTION_GAIN` (20%) marks the run stalled: later
     automatic compactions in that run only truncate. `MAX_COMPACT_PER_RUN` (10) is a cost guard.
     `lastTokens` and the saved last request are cleared on every replacement so stale provider usage
     cannot re-trigger compaction.
   - Every summary call that reports usage is billed to the session through `onUsage(tokens, true)`, a
     failed one included. Its `usage` event carries `outsideContext`, so the context readout ignores it.
   - On failure `compaction-failed` is emitted and the ladder falls through to step 2.
2. **Hard truncate** (`hardTruncate`) — last resort when the head is empty, the run is stalled or the
   cost guard is spent, or the summary call failed: clear every tool output, then drop the oldest
   turns, then the oldest steps of the final turn, always keeping its request and last step. The
   replacement is rebased like a compaction, so the kept transcript still carries a baseline.

Both steps shorten only what the model sees. `SessionStore.replaceItems` moves the dropped items to the
`archived_items` table, and `transcript`/`transcriptWindow` return them in front of the live items, so the
chat keeps every message. The feed shows the marker and summary as one "Context compacted" divider that
opens onto the summary (`CompactionRow.tsx`; `isCompactionPair` in `src/shared/history.ts`).

### Self-healing on provider rejection

If the provider rejects the request with a context-overflow error
(`classifyContextOverflowError`), `tryRecoverFromReject`:

1. Records the learned ceiling (`parseContextLimitFromError(message) ?? estimateUsage(prompt)`) via
   `onContextOverflow` → `LearnedLimitsStore.recordContextOverflow`.
2. Runs `forceCompact` (the ladder, ignoring the threshold).
3. Returns `true`, and the loop retries the same step without consuming a step
   (`steps--`). Bounded by `MAX_OVERFLOW_RETRIES` (2) so a genuinely oversized prompt surfaces an error
   instead of looping.

### Idle compaction

`MeowAgentManager` runs a 20-second timer (`maybeCompactIdle`). For each registered agent that is
not running and not already compacting, with at least 60s since its last attempt, it compares the
last reported usage against the threshold and calls `runner.compactIdle()`. The running/compacting
check is repeated after the limits lookup (an `await`), so a turn or `/compact` that started meanwhile
is skipped. `compactIdle` resets the per-run stall flag and cost-guard counter first, so a run that
ended stalled or capped cannot turn the idle compaction into a summary-less truncation, resolves the
compaction settings and hooks if the session has not run yet, then runs the usual threshold check.
Without this, a session parked over its limit would only compact when the user sent the next message.

### Manual compaction (`/compact`)

`/compact [focus]` is a system command. Mid-turn, `requestCompact` makes the next step boundary
compact regardless of the threshold. Idle, the manager claims the running slot (prompts queue,
`stop()` aborts, `compaction-failed` is emitted on abort) and calls `compactNow`. Manual compaction
runs even with auto-compaction off, ignores the stall flag and cost guard, passes the focus text to
the summary prompt as a `<focus>` block, runs `PreCompact` hooks with trigger `manual`, and emits a
`notice` when there is nothing to compact or the gain is below 20%. A `/compact` while one is already
in flight (including the idle auto-compactor) is refused with a `notice`
`[meow] Compaction already in progress.`. An idle compaction emits no `done`/`error`, so when it ends
with the slot free the manager calls its `onAgentAvailable` dep, which `index.ts` wires to
`delegationService.notifyAgentAvailable` so a delegation parked on the busy session resumes.

### Tool-output caps

| Mechanism | Scope | Config | Effect |
|---|---|---|---|
| `TruncationStore.truncate` | At prompt-build time, per tool result | `toolOutput.maxBytes` (51 200), `toolOutput.maxLines` (2 000) | Writes the full output to `userData/truncation/<agentId>-<toolId>.txt` and puts a head+tail preview with the file path in the prompt; JSON payloads are pretty-printed so the line-based `read` tool can page them |
| `toolOutputMaxChars` | Compaction summary prompt only | auto or explicit | Caps each tool result in the text given to the summarizer; requests carry every tool output exactly as first sent (no turn-window cap), so an earlier request stays a prefix of the next one |
| MCP output cap | MCP tools only | `mcpOutput.maxTokens` (default 25 000) | Same head/tail + file preview, applied inside the MCP `run` wrapper |

## 3.9 Context and output limits

`src/main/agent/limits.ts`, `learned-limits.ts`, `config.ts`.

`LimitsService.resolveLimits({provider, model, baseUrl, apiKey, overrides})` resolves in priority
order and returns `{ context: number, output: number | null }`:

1. **Override** — `maxContextTokens` / `maxOutputTokens` from `meow.json`. `maxOutputTokens` is an
   optional override; when absent the limits resolve to `output: null` if no source knows the cap,
   and the wire value falls back to `DEFAULT_OUTPUT_WIRE_CAP` (32000).
2. **Learned** — `learned-limits.json`, keyed `baseUrl|model`. Only ever tightens, never raises.
3. **Live `/models`** — fetched in the background from an OpenAI-compatible endpoint, cached per
   `baseUrl|apiKey` with a TTL.
4. **Catalog** — models.dev via `ModelsCatalog.getModelLimit`.
5. **Default** — `DEFAULT_MAX_CONTEXT_TOKENS = 128000`.

`output: null` means no source knows the cap. `max_tokens` is still always sent:
`resolveWireOutputTokens` picks the override, else `min(output ?? 32000, 32000)`, and the manager
sends `min(that, reserve)` — the output reserve below, capped at half the context window — so a
looping model can never generate until the context is full, and servers that reject
prompt + `max_tokens` > context (vLLM) accept the request. An explicit `maxOutputTokens` override is
capped the same way. Subagents on a different model get the 32k default.

Two distinct output numbers exist and must not be confused:

| Name | Meaning |
|---|---|
| `maxOutputTokensWire` | The value sent to the provider as max_tokens: `resolveWireOutputTokens` capped by the reserve (the manager passes the reserve itself); always set by the manager |
| `maxOutputTokens` (the **reserve**) | `resolveOutputTokens(...)` — used only for budgeting: subtracted from the context window for compaction and shown in the UI footer |

`resolveOutputTokens(modelLimit, contextLimit, fallback)` =
`min(modelLimit.output ?? fallback, MAX_OUTPUT_HARD_CAP (131 072), floor(contextLimit / 2))`.
The half-context guard exists because some catalog entries claim 1M output tokens, which would push
the auto-compact threshold to zero.

## 3.10 LLM client, retries and budget reduction

`src/main/agent/llm.ts`.

### Providers

| `provider` value | SDK | Notes |
|---|---|---|
| `anthropic` | `@ai-sdk/anthropic` | Up to four `cacheControl: ephemeral` breakpoints: the last tool definition, the system message, the last user message and the last message (when it is not that user message); variant options pass through at the top level without `cacheControl` |
| `google` | `@ai-sdk/google` | — |
| anything else | `@ai-sdk/openai-compatible` | `baseURL` defaults to `https://api.openai.com/v1`; always `includeUsage: true` (streamed usage); DeepSeek endpoints also get a custom usage converter for `prompt_cache_hit_tokens` |

**Anthropic cache breakpoints**: up to four, all `ephemeral` — the last tool definition
(`providerOptions` on the tool), the system prompt (sent as a `{ role: 'system' }` message with
`providerOptions`; an empty system string stays a plain string without a breakpoint), the last user
message and the last message when it is not that user message (e.g. a tool-result tail), the last
two tagged by `withCacheBreakpoints`. The top-level `providerOptions` only carries the caller's
variant options. Other providers are unchanged.

**API key validation**: keys must be printable ASCII (`/^[\x21-\x7E]+$/`). A non-ASCII key would
otherwise blow up inside undici with `Cannot convert argument to a ByteString`; both
`connectProvider` and the stream entry point reject it with a readable message.

### Retry policy (`withRetry`)

Re-runs a stream that failed **before producing anything**. Once any part has been yielded the
attempt is not repeated (replaying would duplicate text the caller already consumed).

| Setting | Value |
|---|---|
| `maxAttempts` | 10 (rate-limit responses only) |
| `baseDelayMs` | 1000, exponential (`base * 2^(attempt-1)`) |
| `MAX_RETRY_AFTER_MS` | 60 000 — caps a large provider `Retry-After` |
| Sleep | `abortableSleep` — Stop interrupts a backoff immediately |

Retryable: HTTP `408, 409, 425, 429, 500, 502, 503, 504, 529`, and socket errors
`ECONNRESET, ECONNREFUSED, ETIMEDOUT, EPIPE, ENOTFOUND, EAI_AGAIN, UND_ERR_SOCKET`. `AI_RetryError`
is unwrapped and its inner cause classified. `AbortError` is never retried.

A gateway may stream a **bare SSE error chunk** with no numeric HTTP status but a rate-limit marker —
e.g. `{ message, type: 'rate_limit_error', code: 'RATE_LIMIT' }`. The `code`/`type`/`name` fields are
matched against `/rate[-_ ]?limit/i`, so such a chunk is treated like a 429 (bounded, not unbounded)
rather than ending the turn. The same goes for a server-side marker in `type`/`code`: `server_error`,
`internal_server_error`, `overloaded_error` or `upstream_interrupted` — OpenCode Go sends
`{ message: '… [upstream_interrupted] …', type: 'server_error' }` when the model host behind it drops.

`withRetry` only repeats a request that has produced nothing yet. When a retryable error arrives after
output, the agent loop discards the step (`step-discarded`, `reason: 'interrupted'`) and runs it again
after 1, 2 and 4 s (or the provider's `Retry-After`, capped at 60 s). Tool calls only run once the
stream has ended, so nothing runs twice. The count resets when a step streams to its end; after three
failures in a row the partial output is persisted and the error card appears.

Server (5xx) and socket errors are classified as **unbounded**: the turn keeps retrying past
`maxAttempts` until the network/API comes back (Claude CLI-style), with only success or Stop as a way
out. Rate limits (408/409/425/429, plus a bare `RATE_LIMIT` or server-error marker) retry up to `maxAttempts` (10)
and then surface the error.

`onRetry` fires before each real retry, and the manager turns it into a `retry` `ChatEvent` so the
chat shows a transient "Retrying…" line. That line lives only in renderer feed state — it is never
written to the transcript.

When retries are exhausted (or the turn fails for a non-retryable reason), the manager routes the
error through `emitError(agentId, message, retryable)`: it appends a persisted `error` transcript
item and emits the `error` `ChatEvent` carrying `errorId`/`retryable`. `retryTurn(agentId, errorId)`
(the `chat:retry` IPC) removes that item, emits `error-removed`, and starts a new turn whose prompt is
`RETRY_TURN_PROMPT` — a hidden `<system-reminder>` continuation instruction, the same pattern as
`CONTINUE_TRUNCATED_PROMPT` in `loop.ts`. Error items are UI state: `toLlmMessages` and the compactor
skip them, so they never reach the model.

### Budget reduction

A non-retryable 400 can still be recoverable. When the catalog overstates a model's real output cap,
the provider answers `max_tokens (N) exceeds model's maximum output tokens (M)` (DeepSeek),
`max_tokens is too large: N. This model supports at most M completion tokens` (OpenAI) or
`` `max_tokens` must be less than or equal to `M` `` (Groq). `parseMaxTokensRejection` (and its
number-only wrapper `reduceBudgetForMaxTokensError`) parses `M`, the stream is re-run with that
budget, and `onReducedBudget(M)` persists it in `learned-limits.json` so the next turn starts correct.
A vLLM context rejection (`maximum context length is C tokens. However, you requested T tokens
(P in the messages, O in the completion)`) re-runs with `C - P - 256` when that is positive; that
budget only fits this prompt, so it is not learned.

## 3.11 Subagents (the `task` tool)

`src/main/agent/tools/task.ts`.

### The built-in `subagent` and custom agents

Discovery order, first-wins by name: `<cwd>/.meow/agents/*.md` → `userData/agents/*.md` →
`BUILTIN_ROLES`.

`BUILTIN_ROLES` holds one entry, `subagent`: a general-purpose agent (`allTools: true`) that may use
every tool of the map given to `createTaskTool` except the excluded set below, and whose system
prompt asks for exactly the task, reading before editing, verification (tests, diff), and a report
whose first line is `DONE` / `DONE_WITH_CONCERNS` / `NEEDS_CONTEXT` / `BLOCKED`. A custom agent file
named `subagent` overrides it like any other name.

Custom agents come from files: `name`, `description`, `tools` (comma-separated, filtered to tools
that actually exist), `model` (`provider/model`), `deny`, `ask`. **There is no `allow` key** — an
agent file can only *narrow* what the user's own rules already grant. The body is the agent's system
prompt. `task`'s schema description lists them as `name — description`, so the parent can pick one by
`subagent_type`.

### Model

First match wins:

1. the call's `model` argument;
2. a custom agent's frontmatter `model`;
3. the parent session's model **at call time**, so a model switch in the composer reaches the next
   subagent.

A requested value goes through `MeowAgentManager.resolveRequestedModel(query)` — the query half of
`resolveDelegationModel`, shared with `delegate_session` — which matches an exact `provider/model`,
an exact model id, then fuzzy words against the configured providers and connected accounts. An
ambiguous or unknown value returns the tool error listing the candidates, and **nothing runs**: the
prompt is not stored, no session is remembered and no `start` event is emitted. A resolved model
builds its own `LlmClient` and is billed through `onUsage(tokens, used)` at its own price; a resolved
model with no API key is the error `[meow] Model "<label>" has no API key configured.` When it
differs from the parent's, `maxOutputTokensWire` is the `DEFAULT_OUTPUT_WIRE_CAP` default.

### Permission derivation

`deriveSubagentContext(parent, role, { background })`:

- Starts from the parent's rules, then applies the role's rules **only where they are stricter**
  (`allow < ask < deny`).
- `canPrompt = parent.canPrompt && !background` — a background subagent cannot ask, so anything that
  would ask is denied.
- Re-resolved on every tool call, so a mode switch or a newly saved always-allow reaches a subagent
  that is already running.
- Without a `permission` resolver the fallback is `NO_PERMISSION` (rules `{}`, `canPrompt: false`) —
  a caller that forgets to wire permissions gets a subagent that can do nothing, not everything.

### Execution

- The subagent gets its own `SessionRunner` with `agentId = sub-<agent>-<taskId>`, its own transcript
  array, `maxSteps` from `subagentMaxSteps` (default 0 = unlimited, like the parent), and the parent's compaction/tool-output
  budget. Its system prompt is the role's prompt with `PARALLEL_TOOLS_NOTE` appended, and its requests
  carry the parent session's affinity, resolved when the subagent starts.
- Tool set: `role.allTools ? every tool of the parent : role.tools`, minus `EXCLUDED_TOOLS`
  (`todowrite`, `question`, `monitor` — a subagent runner has no todos sink, does not talk to the
  user, and has no monitor stores). In plan mode only the names `PLAN_RULES` allows or asks about
  survive.
- `task` is **not** in the tool map handed to `createTaskTool`, so subagents cannot nest.
- Edits snapshot under `snapshotAgentId = parentAgentId`, so parent undo/revert reaches them.
- Usage is reported with the subagent's *own* model so tokens are priced correctly, and it does
  **not** overwrite `lastUsageByAgent` (that drives the parent's overflow check, and the subagent
  runs in a separate context).
- Progress is surfaced as `subagent-event` (`start` / `delta` / `tool` / `tool-end` / `done` / `user` /
  `queue`) with `parentTaskId`, so the UI can draw a subagent tree; the loop's `emitSubagent` bridge
  spreads the whole tool event (it used to forward only six fields, which stripped the prompt, model,
  reasoning and tool ids before the renderer saw them). `start` carries `model` when the subagent runs
  on a model other than the parent's, plus the task `description` (the title) and `prompt` (the first
  user message of the pane, or the follow-up that resumed the session). Each `tool` event carries the
  call's `toolId`, a one-line `toolDetail` (command, path, pattern, …) and the call's `toolInput` (plus
  `toolPermission`/`toolError` when already denied), and its matching `tool-end` closes that step with
  `toolOutput`, `toolError` and `toolPermission` — the pane renders the same tool cards and summaries as
  the main chat. A steered message the runner injects arrives as `user` (the runner's own
  `user-message` event, forwarded), and `queue` carries the pending steers.
- Sessions are resumable via `task_id` and bounded at `DEFAULT_MAX_SESSIONS = 20` (LRU); every run
  remembers its `description`, `subagentType` and `background` flag (`TaskTool.taskMeta`) so a
  follow-up resumes it the same way.
- Every sub-agent feed is **persisted** as it streams: the manager folds each `subagent-event` through
  the shared `foldSubagentEvent` into one record per task and writes it to the `subagents` table
  (structural events immediately, deltas coalesced to one write per second). A resumed run starts from
  the stored record, so the earlier turns stay in the pane; the record keeps the task `description`
  (the title), which is what the pane tab, the feed card and the Tasks row label after a restart.
- **Messaging from the pane.** `createTaskTool` returns a `TaskTool` handle over the tool: `isRunning`,
  `enqueueSteer` / `removeSteer` (a per-task `QueuedMessage[]` the subagent runner reads through its own
  `takeSteers` at the next step boundary — the same open-loop steering as the main chat; `takeSteers`
  emits `queue: []` before the runner's `user-message` turns), `taskMeta`, and `resume(taskId, text, ctx)`
  (runs `task` again with `task_id`, so the model sees the prior session). `MeowAgentManager.subagentMessage`
  (`agent:subagent-message`) enqueues while the task is running or calls `resume` once it has finished —
  a resumed background task registers its own cancel handle as usual, a resumed foreground one is held
  in `backgroundTasks` by the manager until it settles. `removeSubagentQueued`
  (`agent:subagent-queue-remove`) drops a queued steer. A steer queued while the sub-agent's final
  answer streams is taken by the loop's end-of-turn check, so the run continues without a `done`
  event in between; a steer still pending when a run ends abnormally (abort, error, stuck) is dropped
  (`queue: []`) so a later resume does not replay it out of order.
- Result rendering: `<task id="..." state="completed|incomplete" reason="max-steps|length">…</task>`,
  where the text is the last non-empty assistant message.

### Background subagents

`background: true` returns immediately with `Subagent <id> (<agent>) running in background.` The
subagent gets its own `AbortController` (the turn's controller is gone once the turn ends);
`onBackgroundStart` hands the manager a cancel handle, and `onBackgroundResult` appends the result
as an assistant message **to the session that spawned it** — not whichever session is active when it
finishes.

## 3.12 Undo / redo

- `snapshots.beginTurn(agentId)` at turn start; write tools record pre-change content via
  `ToolContext.snapshots`; `commitTurn` stores `{ before, after }` for the turn. Capped at
  `MAX_SNAPSHOTS = 50` turns.
- `undo(agentId)`: stop the turn, await it winding down, pop the snapshot turn (restoring `before`
  contents), then `store.truncateFromLastUser(sessionId)` and push the removed items + turn onto the
  redo stack.
- `redo(agentId)`: write back the `after` contents, push the turn back onto the snapshot stack, and
  re-append the removed transcript items.
- The redo stack is cleared whenever a new turn starts.
- The `revert` tool exposes the same snapshot store to the model.

### Forking a session

`MainApp.forkSession(agentId, throughMessageId?)` adds a **child session** of the source
(`parentAgentId: source.id`, so the sidebar nests it under the session it was forked from) with the source's
name (`Name (fork)`, `Name (fork 2)`, …), cwd, model, account, variant and mode, then
`MeowAgentManager.forkSession` copies the transcript through `SessionStore.fork`. The source is only read,
so it may be running. Deleting the source deletes its forks with its sub-sessions.

- Without a message id everything is copied, except the empty assistant message of a step whose tools are
  still running. With one, the copy ends at that message, and the todo list is the one of the last
  `todowrite` before it.
- The archive is copied too, so the fork shows the full history. When the fork point was archived by a later
  compaction, `forkHistory` rebuilds the prompt of that time: the last summary before the point (plus the
  request, if that turn was compacted halfway) and what followed it, or all messages when there was none.
- Tool images are copied into the new session's folder, because deleting a session deletes its folder.
- Not carried over: usage and cost (start at zero), undo history, sub-agent and task history, terminals and
  remote control. Files on disk are shared and stay as they are. `delegate_result` still answers only the
  session that delegated.
- The feed needs the stored id of an answer it streamed: `assistant-stored` carries it, and the fork button
  appears only then.

## 3.13 Slash commands

`src/main/agent/commands.ts`, dispatched by `MeowAgentManager.runCommand`.

Sources merged by `listCommands(projectPath)` (first wins): user commands (`commands.json`) →
project commands (`.meow/commands/*.md` with frontmatter `name`/`description`), plus the built-ins
from `CommandStore`.

Built-ins:

| Command | Type | Behavior |
|---|---|---|
| `/init` | prompt | Create or improve the project's `AGENTS.md` |
| `/review` | prompt | Review uncommitted changes read-only |
| `/new` | **system** | Creates a new session and emits `session-created` — never reaches the LLM |
| `/compact [focus]` | **system** | Summarizes older context now (next step boundary if a turn is running); never creates a user message |
| `/frontend-design` | prompt | Invokes the `frontend-design` skill with `$ARGUMENTS` |

Built-in commands cannot be removed. Template resolution (`resolveCommandTemplate`):

- `$ARGUMENTS` → the whole argument string.
- `$1..$N` → quote-aware tokens; the **highest referenced index slurps the rest**.
- Backtick shell interpolation runs each embedded command in `cmd.exe /d /s /c` (Windows) or `sh -c`
  with a **10s timeout**; failures are inlined as `(shell error: …)`.

The UI shows the raw `/cmd args` (as `displayText`) while the LLM receives the resolved prompt.

## 3.14 Modes

| Mode | System prompt addendum | Permissions |
|---|---|---|
| `build` (default) | none | Config rules only |
| `plan` | "You are in PLAN MODE: read-only analysis. Do NOT create, edit, or delete files. write/edit/apply-patch/revert/git/todowrite tools are unavailable, and do NOT use the bash tool to modify the filesystem either. Produce a plan or analysis instead." | `PLAN_RULES` layered on top; write-shaped bash denied; a subagent's tool set is narrowed to the tools `PLAN_RULES` allows or asks about |

`setMode` rebuilds the runner **even while a turn is running** — the in-flight runner keeps its own
reference, but the next turn must see the new mode.

## 3.15 Harness prompt, environment, and memory

- **Static/dynamic split:** static content (identity, project instructions, memory rules, skills, mode, reply language, precedence) goes into the system prompt via `buildSystemPrompt` (provider-cached); dynamic content (env snapshot + memory index + browser state) is built by `turnContextSections` and sent as a `<system-reminder>` note stored on the user message's `context` (`turn-context.ts`), recomputed per run: the first message carries the full baseline (`renderContext`), later ones only the changed, added or removed sections (`renderContextUpdate`), and nothing is attached on a retry or when the last non-error transcript item is not a user message. The browser block (`browserReminderLines`) is added only when the runner has `browser_start`; it reports the session's current backend (settings default or switched), the settings default and Chrome pairing (from `MeowAgentManagerDeps.browserState`, composed in `index.ts` from `BrowserRouter.targetFor` + the bridge status), and tells the agent to pick a backend per task: builtin for localhost/dev servers/previews/public pages, Chrome for the user's own sign-ins, the user's named browser when given, and fall back to the other one only when `browser_start` fails. The computer block (`computerReminderLines`) is added only when the runner has `computer_status`; it lists the apps approved for the session and the rules for using them.
- **Identity notes:** the identity section always appends `CHAT_MEDIA_NOTE` and then `PARALLEL_TOOLS_NOTE` (both in `prompt.ts`, also when the base system prompt is empty). `PARALLEL_TOOLS_NOTE` asks the model to put independent tool calls in one response, combine related read-only shell commands, and wait only when a call needs an earlier result; the scheduler is unchanged, so calls in one response still run in model order and only concurrency-safe ones run together. Every subagent's system prompt gets the same note.
- **Precedence:** `AGENTS.md`/`CLAUDE.md` > memory > skills > base `systemPrompt`.
- **Reply language:** `languageNote(cfg.language)` adds a `Language` section only for a translated language (currently `vi`), asking for prose in that language while code, identifiers, paths, commit messages and repository files stay English. English needs no section, so its cached prompt prefix is unchanged.
- **Environment:** `snapshotEnvironment(cwd)` captures platform, shell, cwd, date (the local calendar day `YYYY-MM-DD`, not a UTC timestamp), and git `{branch, dirtyCount}` (`null` when not a repo); `GitStatusService` has a 5s timeout, so slow/missing git never blocks a turn.
- **Memory:** per-project `<cwd>/.meow/memory/`, gitignored. `MEMORY.md` index (≤ 200 lines) shown at turn start; the agent `read`s a fact file when relevant. Fact files have frontmatter (`name`, `description`, `metadata.type`) and `[[name]]` links; the agent writes them with the existing `write`/`edit` tools (no new tool). The index is data, not instructions. Toggle: `agents.<name>.memory: false` disables memory.
- **Reminder injection:** turn start (once per run: the sections are resolved and stored as `context` on the last user message — the baseline when no earlier state exists, an update against the newest stored state otherwise, compared against the transcript rather than a cached value; a failed snapshot attaches no context, but the carry-over todo note is still stored in `note`; `context` is persisted with the message and never shown in the UI); tool results — `read` attaches nearby instructions (existing), `git` and git-like `bash` append a freshness reminder, `write`/`edit` into the memory dir append a MEMORY.md sync reminder, and a stale todo list appends a `todowrite` nudge (see [04 — `todowrite`](04-tool-catalog.md#todowrite)).

## 3.16 Hooks

Hooks are user-supplied policy that runs **outside the context window**: the agent spawns a
subprocess (or calls an MCP tool / HTTP endpoint / a tool-less model call), and only a bounded
result — a decision, replacement output, or a short note — ever reaches the LLM. Implemented in
`src/main/agent/hooks.ts`; design spec in
`docs/superpowers/specs/2026-08-29-meow-hooks-system-design.md`.

### Config

Two scopes are **merged**, global first, and every matching hook runs — a project cannot silently
drop a global policy hook:

- `meow.json` → `hooks` key (global; `userData/meow.json`)
- `<cwd>/.meow/hooks.json` (project)

```jsonc
{
  "PreToolUse": [
    {
      "matcher": "write|edit",           // "*"/"" = all; word-char lists = exact/list; else regex
      "hooks": [
        { "type": "command", "command": "./scripts/gate.sh", "timeout": 30 }
      ]
    }
  ]
}
```

`matcher` mirrors Claude Code and is case-sensitive; a malformed regex matches nothing rather than
failing the turn. `Stop` and the lifecycle events (`UserPromptSubmit`, `SessionStart`,
`SubagentStop`, `PreCompact`, `SessionEnd`) ignore their matcher and always fire.

Handler types: `command` (shell form via `buildShellCommand`, or exec form with `args` to skip the
shell; `shell: "powershell"` on Windows), `mcp_tool` (`server` + `tool`), `http` (POST, with `$VAR`
interpolation restricted to `allowedEnvVars`), and `prompt`/`agent` (a tool-less model call where
`$ARGUMENTS` expands to the event payload). Every handler also takes `timeout` (seconds),
`statusMessage`, and `async` (fire-and-forget: never awaited, contributes no decision).

### Protocol

The event payload is written to the hook's **stdin** as JSON. The **exit code** is the control
channel and **stdout** carries the detail:

| Signal | Meaning |
|---|---|
| exit `0` | No decision unless stdout says otherwise |
| exit `2` | **Blocking** — stdout JSON reason, else stderr |
| any other code | Non-blocking; a broken hook must not gate work |
| timeout / spawn failure | **No decision** — the tool proceeds through the normal permission flow |

stdout is parsed as a decision **only** when it is a bare JSON object (`{`…`}`), so a hook can print
human-readable notes freely. Decisions are read from `hookSpecificOutput` (or the top level, for
older hooks). Output is capped at 64 KiB. Defaults: `PreToolUse`/`UserPromptSubmit`/`SessionStart`/
`PreCompact`/`SessionEnd` 60s, `PostToolUse`/`Stop`/`SubagentStop` 600s.

### Events

- **`PreToolUse`** — runs before the permission gate, concurrently across the calls in a step.
  `permissionDecision` is `allow` | `deny` | `ask`, aggregated `deny > ask > allow` across hooks;
  `updatedInput` replaces the **whole** tool input; `additionalContext` is concatenated and appended
  to the tool output. **Hooks tighten, never loosen:** `allow` waives an interactive prompt but
  cannot override a config `deny` (including plan mode).
- **`PostToolUse`** — runs after the tool, which has already acted. `updatedToolOutput` replaces what
  the model reads, `additionalContext` is appended, and an exit-2 stderr becomes a warning beside the
  result (it cannot undo the call).
- **`Stop`** — runs once before a normal end of turn (`complete`/`length`/`refusal`/`max-steps`), and
  **not** on a user Stop or an LLM error. Exit 2, `{"decision":"block"}`, or `{"ok":false}` keeps the
  turn going with `reason` as the next user message and a fresh step budget, the way a steer does.
  The first blocking hook wins, `stop_hook_active` is true from the second run on, and
  `MAX_STOP_BLOCKS` (8) stops a hook that is never satisfied from looping forever.

### Wiring and visibility

`MeowAgentManager.register` builds the executor and passes it as `LoopDeps.hooks`, a **function**
resolved once per `SessionRunner.run()` — like `system`, so a config edit lands on the next turn
without a reload. The same provider goes to `createTaskTool`, so **subagents run the same hooks**
(same cwd, same merged config).

Hooks are invisible unless they act: the model and the user see a blocked call's error, a replaced
tool output, appended context, or a Stop reason in the feed; a hook's own lifecycle
(`started` → `ok` | `blocked` | `failed` | `timeout`) is never written to the transcript.

#### Lifecycle events

Beyond the gating `PreToolUse`/`PostToolUse`/`Stop` events above, the hook engine also exposes
matcher-ignoring lifecycle events fired at their integration points:

- **`UserPromptSubmit`** — per genuine user prompt whose turn actually starts (queued nudges bypass
  it). Exit 2 / `{"decision":"block"}` / `{"ok":false}` blocks the prompt, emitting `[hook] prompt
  blocked: …`. `additionalContext` is injected as a `<system-reminder>` prefix on the prompt.
- **`SessionStart`** — once per session, before the first prompt; `source` is `"startup"` for a fresh
  session or `"resume"` when it already has items. Never blocks; `additionalContext` is injected as
  above. Fired from `runTurnInner`, after the runner and running slot are claimed, so a mid-turn
  `setMode`/`register` cannot swap the in-flight runner.
- **`SubagentStop`** — when a subagent finishes; `last_assistant_message`, `stop_hook_active`, and
  `subagent_type` are passed. A block resumes the subagent with `reason` (bounded by
  `MAX_SUBAGENT_STOP_BLOCKS` = 3, and aborts if the signal is aborted).
- **`PreCompact`** — before transcript compaction; `trigger` is `"auto"` | `"manual"`. Never blocks.
- **`SessionEnd`** — on agent removal (`"delete"`) and app dispose (`"exit"`). Fire-and-forget.

**Out of scope** (phase 2): the remaining Claude Code events (`Notification`, …), the `if`
per-handler filter, `asyncRewake`, the `defer` decision, plugin/frontmatter hooks, and
`disableAllHooks`.
