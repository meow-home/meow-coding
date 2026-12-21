# Prompt Cache, Phase 1: Stable Prefix Across Turns

Status: implemented

## 1. Problem

Providers reuse a cached prompt only up to the first byte that differs from an earlier request. Token
counts stored in 310 local session files (steps with a prompt of at least 10k tokens) show where Meow
loses that reuse:

| Step | Steps | Cache hit | Uncached input tokens |
|---|---|---|---|
| First step of a turn | 406 | 15.6% | 85.6M |
| Later steps of a turn | 7,223 | 99.1% | 11.9M |

Expiry does not explain it: with less than five minutes between turns the first step still hits only
23.1%. Three causes are in our own request assembly:

1. `turnContext` is rendered as the **first** message and contains `new Date().toISOString()`, so every
   new turn invalidates the whole history.
2. `toLlmMessages` caps tool outputs older than `keepFullTurns` turns. An output is rewritten when its
   turn leaves that window, which invalidates everything after it.
3. For Anthropic, no breakpoint ends at the tools or the system prompt. The first one is on message 0,
   after both, so a change in message 0 loses them too.

## 2. Goals

- A request's messages are a prefix of the next request's messages, within a turn and across turns, until
  compaction, undo or a retry rewrites the transcript.
- The model still learns about a new date, git state, memory index or browser state.
- Anthropic requests cache tools, system prompt and conversation separately.

Non-goals (later phases): freezing the system prompt per session, cache-reusing compaction,
`prompt_cache_key`, cache hit rate in the UI, keeping tools on the max-steps call, cache warming.

Known remainder: models that do not need `echoAllReasoning` still drop the previous turn's reasoning when
a new user message arrives, so the prefix breaks at the start of that one turn.

## 3. Design

The approach follows opencode v2 (`InstructionState`): a baseline, then append-only updates. No code is
copied.

### 3.1 Turn context is stored on the user message

```ts
// src/shared/types.ts
export interface ChatTurnContext {
  /** Text sent to the model in front of the message text. Never re-rendered. */
  note: string
  /** Every section as of this message, used to compute the next update. */
  state: Record<string, string>
}
// ChatMessage gains: context?: ChatTurnContext
```

`context` is persisted with the message in the session JSONL (no format change, old files load as is).
The UI keeps rendering `text` / `displayText` and never shows `context`.

Section keys, in order: `environment`, `git`, `memory`, `browser`. An absent section has no key. `date` is
the local calendar day (`YYYY-MM-DD`), not a timestamp.

New pure module `src/main/agent/turn-context.ts`:

- `renderContext(state)` — the full baseline in one `<system-reminder>`, same section text as today.
- `renderContextUpdate(prev, next)` — only changed or added sections in full, headed
  `Context update (replaces the earlier values):`; a removed section becomes
  `No longer applies: <key>`. Returns `null` when nothing changed.
- `lastContextState(items)` — the newest stored `state`, or `undefined`.
- `rebaseContext(items)` — see 3.3.

### 3.2 Attaching it

At run start the runner resolves the sections once, then looks at the last transcript item, ignoring
`error` items:

| Last item | Action |
|---|---|
| User message without `context` | Attach the baseline (no earlier state) or the update |
| User message with `context` (retry) | Nothing: it was already sent |
| Anything else (background wake) | Nothing: the next user message carries the update |

The carry-over todo note is appended to `note`; it is not part of `state`. When neither the context nor
the todo note has anything to say, no `context` is stored.

`toLlmMessages` renders a user message as `note + "\n\n" + text`, in the same message. Its `turnContext`
option is removed. A failed context snapshot must never block a turn (as today).

Undo needs no extra work: removing the user message removes its context, and the next state is computed
from what is left.

### 3.3 Compaction

Compaction rewrites the prefix anyway, and may drop the baseline. After every transcript replacement the
runner applies `rebaseContext`: remove `context` from all messages, then attach the full baseline for the
newest known state to the first user message (the compaction marker, or the first kept request). The
summary prompt never includes `context`.

### 3.4 Old tool outputs stay as sent

`toolOutputMaxChars` and `keepFullTurns` are removed from `ToLlmOptions`; requests carry each tool output
exactly as first sent. The per-output cap (`toolOutput.maxBytes` / `maxLines`, via `TruncationStore`) still
applies from the first request. The `compaction.toolOutputMaxChars` setting stays and caps outputs only in
the text given to the summarizer.

Trade-off: context fills faster, so automatic compaction can run earlier. The overflow check measures the
same messages that are sent, so it stays correct.

### 3.5 Anthropic breakpoints

At most four, all `ephemeral`:

1. last tool definition;
2. system prompt (sent as a system message with provider options);
3. the last user message;
4. the last message, when it is not the one in 3.

The top-level `cacheControl` provider option is removed: it duplicates 4 and takes a slot. Other providers
are unchanged.

## 4. Testing

- Prefix invariant: over several turns with tool calls and a context that changes each turn, every request's
  messages start with the previous request's messages.
- Pure tests for each function in 3.1 and 3.3; attach rules in 3.2; Anthropic breakpoints in 3.5.
- After release, re-measure first-step cache hit with the same token-count query as section 1.
