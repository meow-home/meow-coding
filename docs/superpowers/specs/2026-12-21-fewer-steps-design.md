# Fewer Steps, Steadier Cache

Status: implemented
Source: opencode v2.6.7 (MIT)

## Problem

Measured on the author's own sessions after prompt cache phase 1:

- Input is read from cache at about 95%, so the cost left is the number of steps: every step re-reads the whole
  conversation (up to 400k tokens).
- In the largest session 276 of 295 steps made exactly one tool call. Across six sessions, up to 32% of all tokens went
  to read-only steps that directly follow another read-only step. This is an upper bound: some of them depend on the
  result before.
- Meow's prompt never asks for several calls in one response. opencode's does.
- Some steps seconds after the previous one read almost nothing from cache. A likely cause, not proven, is a request
  reaching another server. opencode sends a stable session id to every provider; Meow sends one to opencode only, and
  it changes whenever the client is rebuilt.
- The cached compaction request should need half of the prompt in cache. `MessageTokens.input` excludes cached tokens,
  so the check `cacheRead * 2 < input` lets it through at one third.

## Design

### 1. Several tool calls per response

A constant `PARALLEL_TOOLS_NOTE` in `prompt.ts` tells the model to put independent calls in one response, to combine
related read-only shell commands, and to wait only when a call needs an earlier result. It is part of the system section
like `CHAT_MEDIA_NOTE`, so existing installs get it, and it is added to every subagent's system prompt. The `bash`
description says the same in one sentence.

The scheduler does not change: calls in one response still run in model order, and only concurrency-safe ones run at the
same time. The saving comes from fewer model requests, not from running shells in parallel.

### 2. A stable session id for cache routing

`LlmStreamOptions.affinity?: string` carries an id. For OpenAI-compatible providers `createLlm` sends it per request as
`x-session-affinity` and `X-Session-Id`, and for opencode endpoints also as `x-opencode-session`. Anthropic and Google
requests do not change. No `prompt_cache_key` is sent: strict servers reject unknown body fields.

The id is `ses_` plus the first 26 hex characters of the SHA-256 of Meow's session id: stable across restarts, and the
internal id does not leave the machine. Subagents use the parent session's id. Without an affinity the present
per-client `x-opencode-session` header stays.

### 3. Correct compaction condition

The cached summary request is used when `cacheRead >= input`, which is half of the whole prompt.

## Not included

- An earlier compaction threshold for models with a very large window: it trades recall for tokens, the user decides.
- Code Mode.
