# 07 — Providers, Models & Connections

Two independent ways to reach a model:

| Path | Auth | Where configured | Code |
|---|---|---|---|
| **Provider** | API key (vault / plaintext / env) | Settings → Providers, stored in `meow.json` `provider` | `agent/config.ts`, `agent/llm.ts` |
| **Connection** | OAuth account (currently Codex / ChatGPT) | Settings → Providers → Model Connections, stored under `userData/connections` | `main/connections/`, `sidecars/meow-cliproxy/` |

## 7.1 Providers

### Configuration shape

```jsonc
"provider": {
  "<id>": {
    "keyRef":  "provider:<id>",   // preferred — reference into the encrypted vault
    "apiKey":  "",                // plaintext fallback when safeStorage is unavailable
    "apiKeyEnv": "<ID>_API_KEY",  // env fallback, auto-set when neither of the above is present
    "baseUrl": "https://…",
    "models":  ["model-a", "model-b"],
    "providerType": "deepseek",   // optional API-compatibility hint
    "imageModels": { "model-b": true }  // optional: overrides the catalog on whether a model reads images
  }
},
"model": "<default provider id>"
```

`resolveApiKey(provider, env, getSecret)` tries in order: `apiKey` → `getSecret(keyRef)` →
`env[apiKeyEnv]`.

### SDK selection (`createLlm`)

| `provider` id | Client |
|---|---|
| `anthropic` | `@ai-sdk/anthropic` |
| `google` | `@ai-sdk/google` |
| anything else | `@ai-sdk/openai-compatible` with `baseURL` (default `https://api.openai.com/v1`) |

Every OpenAI-compatible client is created with `includeUsage: true`: most servers (Ollama `/v1`,
vLLM, gateways) only stream a usage chunk when `stream_options.include_usage` is sent, and without it
every step records 0 tokens — the context readout stays blank and compaction can only use the
transcript estimate.

**DeepSeek handling** is triggered when the provider id is `deepseek`, `providerType === 'deepseek'`,
or the base URL hostname ends with `deepseek.com`. It adds a custom `convertUsage` that
reads cache hits from `prompt_cache_hit_tokens` rather than OpenAI's
`prompt_tokens_details.cached_tokens`. Reasoning is echoed back as `reasoning_content` only for assistant messages after the last user message (the current tool loop); earlier turns are replayed without reasoning (`agent/message.ts`). DeepSeek thinking mode is stricter: a request carrying tools must pass back the `reasoning_content` of every previous turn, so `LlmClient.echoAllReasoning(model)` — true for the DeepSeek endpoints above and for any model id matching `/deepseek/i` on the OpenAI-compatible branch — makes the runner set `ToLlmOptions.echoAllReasoning`: every assistant message replays its reasoning, and one with none (e.g. a background-shell exit notice) is sent with `reasoning_content: ""` via `providerOptions.openaiCompatible`.

**opencode handling** is triggered when the provider id is `opencode`/`opencode-go` or the base URL
hostname ends with `opencode.ai`. The Zen/Go gateway routes requests by session and rejects them with
"Request is missing x-opencode-session" when the header is absent, so `createLlm` mints a per-client
`ses_` session id and sends it as the `x-opencode-session` header on the client's default headers.
Calls made without a session affinity (hooks) keep that per-client header.

**Session affinity (prompt-cache routing)** — `LlmStreamOptions.affinity` carries a stable provider-facing
id from `sessionAffinity(sessionId)` in `src/main/agent/llm.ts`: `ses_` plus the first 26 hex characters
of the SHA-256 of Meow's session id (stable across restarts and client rebuilds; the internal id never
leaves the machine). `MeowAgentManager` wires it from `activeSessionId(agent.id)` to the runner and to
`createTaskTool`; the runner resolves it once per run (and for idle/manual compaction outside a run) and
sends it with every step and both compaction requests, and a subagent resolves the parent's affinity when
it starts so a later session switch does not change it. On the OpenAI-compatible branch `createLlm` passes
it as the per-request `headers` of `streamText` — `x-session-affinity`, `X-Session-Id`, and on an opencode
endpoint also `x-opencode-session` — which override the client's default headers. Anthropic and Google
requests are unchanged, no `prompt_cache_key` body field is sent, and without an affinity no per-request
headers are added.

**Sampling** (`agent/sampling.ts`) applies only to the OpenAI-compatible branch. `resolveSampling`
matches the bare model id against built-in publisher presets (qwen, qwen-coder, glm, kimi,
kimi-thinking, minimax, deepseek, gpt-oss, gemma, nemotron) and the optional `meow.json` `sampling`
overrides (patterns as in permission rules; override fields win). An unmatched model gets no
sampling parameters. At recovery level 2 or above, the runner sets `antiRepetition` — on the re-run
itself for a no-call repetition, or on the next step for a tool-loop trip or a repetition surviving
alongside calls — and a matched model also gets `frequencyPenalty` ≥ 0.5 for that step only. Anthropic
and Google always keep their provider defaults.

**Tool argument repair** (`agent/tool-input-repair.ts`) runs as the `streamText`
`experimental_repairToolCall` hook, i.e. *before* the SDK validates the arguments. Open models
(DeepSeek, MiniMax, …) stream malformed `function.arguments` often enough that a call fails
validation and the model has to retry; two shapes are repaired:

- a field that should be an array arrives as a JSON-encoded string with the model still writing
  into it — `{"header":"…","options":"[{…}], \"question\": \"…\"}"}` — so `options` is unwrapped
  and the swallowed `question` is hoisted back to the top level;
- several argument objects concatenated into one call — `{"name":"a"}{"name":"b"}` — which is not
  valid JSON at all and used to lose the whole input.

A field the tool's JSON schema declares as an array but that arrived as a scalar is wrapped in a
one-element array. An already-valid call is returned untouched (`null`), and a repair that still
fails validation falls back to the invalid-call path below. The per-tool normalizers
(`normalizeOptions` in `src/shared/question.ts`, the `todos` guard in `todowrite.ts`) only run after
validation, so they never see these shapes — the repair hook is the only place that can help.

**Invalid tool calls.** A `tool-call` part the SDK marks `invalid` (unknown tool or arguments
failing the schema) is passed on with `invalid: true` and `invalidReason`. The loop records it
with an error and never executes it.

**Anthropic prompt caching** is explicit: at most four `cacheControl: ephemeral` breakpoints — the
last tool definition, the system message, the last user message and the last message when it is
not that user message (e.g. a tool-result tail) — so tools, the system prompt and the growing
conversation cache separately (0.1× input price instead of 1.0×). There is no top-level
`cacheControl`; the top-level `providerOptions` only carries the variant options.

### Connecting a provider (`MeowAgentManager.connectProvider`)

Signature: `connectProvider(providerId, apiKey, baseUrl?, models?, providerType?)`.

1. Reject non-ASCII API keys with an actionable error (they would fail deep in undici with
   `Cannot convert argument to a ByteString`).
2. An **empty `apiKey` on an existing provider keeps the stored secret** — so an edit that only
   changes the base URL does not require re-entering the key.
3. When `safeStorage` is available, the key is written to the vault as `provider:<id>` and the
   plaintext field is cleared; otherwise it is stored in plaintext.
4. Base URL resolution: explicit argument → catalog `api` → previously stored value. `ollama-cloud`
   is normalized to `https://ollama.com/v1`.
5. Model list resolution, in strict priority:
   1. **Explicit `models[]`** typed into the UI — this is how a user adds an OpenAI-compatible
      endpoint that is not in models.dev
   2. Live `GET <baseUrl>/models`
   3. models.dev catalog
   4. previously stored list
6. `defaultProvider` is set to this provider if the previous default no longer exists.
7. `writeSettingsAndReload` writes synchronously and kicks off `reload()` **without awaiting** — MCP
   reconnection inside `reload()` can take up to 60s per server and would block the modal.

`disconnectProvider` deletes the vault secret, removes the provider entry, and reassigns the default.

## 7.2 Model catalog (`models-catalog.ts`)

- Source: **`https://models.dev/api.json`**, 10s timeout.
- The bundled `src/main/models-snapshot.json` is merged **under** the live response, so a provider
  missing from the live payload still resolves, and the app works fully offline.
- Cached in `userData/models.json` with a **5-minute TTL**; a cache written in an older shape (array
  variants) is ignored.
- Regenerate the snapshot with `npm run regen:models`.

API:

| Method | Returns |
|---|---|
| `fetch()` | `Record<providerId, CatalogProvider>` — `{ name, api, npm, models[], limits, variants, images }` (`images`: model id → whether it reads images, from `modalities.input`; absent when unknown) |
| `list()` | `CatalogProviderSummary[]` for the Providers UI |
| `getModelLimit(providerId, modelId)` | `{ context?, output? }` |
| `getVariants` / `getVariantOptions` | Variant ids / the provider option body for one variant |
| `fetchLiveModelsInfo(baseUrl, apiKey)` | `GET <baseUrl>/models` with `Authorization: Bearer`, parsed for id + limits; `null` on any failure |
| `fetchLiveModels(baseUrl, apiKey)` | Same, ids only (used by "Sync models") |

`parseLiveModelsInfo` reads limits from whichever field the endpoint uses:

- context: `context_window`, `max_context_length`, `context_length`
- output: `max_output_tokens`, `max_tokens`, `output_tokens`

## 7.3 Limit resolution (`agent/limits.ts`)

`LimitsService.resolveLimits({ provider, model, baseUrl, apiKey, overrides })` → `{ context, output }`.

The design principle in the code is *"trust the provider, verify by error"* — every tier is a guess
until the provider itself confirms or refutes it.

| Priority | Source | Notes |
|---|---|---|
| 1 | **Overrides** | `maxContextTokens` / `maxOutputTokens` from `meow.json` |
| 2 | **Learned** | `learned-limits.json`, keyed `normalizeLearnedKey(baseUrl, model)`. Written only by provider rejections; only ever tightens |
| 3 | **Live `/models`** | Cached per `baseUrl\|apiKey` with `LIVE_MODELS_TTL_MS = 5min`. The lookup is **synchronous**: a cache miss kicks a background fetch (deduped) and returns what is currently known |
| 4 | **Catalog** | models.dev. Its `output` is capped at `MAX_OUTPUT_HARD_CAP` (131 072) because the catalog is the one source that can overclaim wildly |
| 5 | **Default** | `context: 128000`, `output: null` |

**`output: null` means no source knows the cap.** The request still carries a bound:
`resolveWireOutputTokens(output, override)` picks the `maxOutputTokens` override, else
`min(output ?? 32000, 32000)` (`DEFAULT_OUTPUT_WIRE_CAP`), and the wire sends `min(that, reserve)`
where the reserve is `resolveOutputTokens` (half the context window, `MAX_OUTPUT_HARD_CAP`) — so
prompt + `max_tokens` stays within small-context servers such as vLLM. A real cap below that is
learned from the provider's `max_tokens` rejection (see *Learning from errors*).

Model-id matching (`matchModel`) is forgiving because server tags drift from config ids: exact match
→ match after stripping `:tag` (Ollama Cloud serves `deepseek-v4-flash:0731` for
`deepseek-v4-flash`) → substring containment either way (namespaced Fireworks ids).

### Learning from errors

| Error | Detector | Recorded as |
|---|---|---|
| Context overflow | `classifyContextOverflowError` matches `prompt is too long`, `context length exceeded`, `maximum context length`, `context_length_exceeded`, `exceeds the context window`, `please reduce the length of the messages` | `parseContextLimitFromError(message) ?? estimateUsage(prompt)` → `recordContextOverflow` |
| `max_tokens` rejected | `parseMaxTokensRejection` / `reduceBudgetForMaxTokensError` parse `max_tokens (N) exceeds model's maximum output tokens (M)` (DeepSeek), `max_tokens is too large: N. This model supports at most M completion tokens` (OpenAI), `` `max_tokens` must be less than or equal to `M` `` (Groq, backticks optional) | `M` → `recordMaxTokensLimit`, and the same request is immediately retried with budget `M` |
| Prompt + `max_tokens` over context (vLLM) | same parser: `maximum context length is C tokens. However, you requested T tokens (P in the messages, O in the completion)` | not recorded (fits this prompt only); the request is retried with budget `C - P - 256` when positive |

`parseContextLimitFromError` handles the OpenAI phrasing
(`This model's maximum context length is 128000 tokens`), the Anthropic phrasing
(`prompt is too long: 19000 tokens > 16000 maximum`) and a generic `maximum is N`.

## 7.4 Model variants

`src/main/model-variants.ts` derives per-model reasoning-effort variants from catalog metadata
(`reasoning`, `release_date`, `reasoning_options`, `limit.output`). A variant is a **provider option
body** (`VariantBody`) merged into the request's `providerOptions`.

Effort sets are family-specific, for example:

| Family / condition | Efforts |
|---|---|
| Widely supported baseline | `low`, `medium`, `high` |
| GPT-5 family | `minimal` prepended |
| Released on/after 2025-11-13 | `none` prepended |
| Released on/after 2025-12-04 | `xhigh` appended |
| `gpt-5.1` | `none`, `low`, `medium`, `high` |
| `gpt-5.2+` | + `xhigh` |
| `gpt-5*-codex` | `low`, `medium`, `high` (+`xhigh` from `codex-max`/v2, +`none` from v3) |
| `gpt-5*-pro` | `high` (versioned pro: `medium`, `high`, `xhigh`) |
| `gpt-5*-chat` | `medium` (or none for the unversioned id) |
| `*deep-research*` | `medium` |

The renderer's `VariantPicker` calls `getAgentVariants(agentId)`; for a Codex account the list comes
from the sidecar's model catalog instead of models.dev. A variant that is no longer valid after a
model change is cleared automatically (and for Codex, `onVariantInvalidated` propagates that to the
persisted workspace record).

## 7.5 The secret vault (`vault.ts`)

Backed by Electron `safeStorage` — DPAPI on Windows, Keychain on macOS, libsecret on Linux.

```ts
isAvailable(): boolean
saveSecret(ref, secret)         // throws a [meow] error when safeStorage is unavailable
saveSecretObject(ref, obj)      // JSON.stringify + saveSecret
getSecret(ref): string | null
getSecretObject<T>(ref): T | null
hasSecret(ref) / deleteSecret(ref)
mask(secret): string            // "abcd…wxyz", or "••••" for short values
```

Storage file: `userData/connections/vault.json`, a `{ ref: base64Ciphertext }` map.

Ref conventions:

- `provider:<providerId>` — a provider API key
- `connection:codex:<accountId>` — a Codex account's OAuth token bundle

**Only the main process ever touches secrets.** The renderer receives masked values or `keyRef`s.

## 7.6 Model Connections — Codex OAuth

### Why the architecture exists

A user may connect several ChatGPT/Codex accounts. Chat requests must be routed through **exactly
the selected account**. Treating an OAuth token as an API key would make cross-account leakage a
one-line bug. Instead the app runs a loopback sidecar that gives each account its **own port and its
own local credential**, so a credential issued for account A physically cannot route through
account B.

The user's real `~/.codex/auth.json` is never read or written.

### OAuth flow (`connections/codex-oauth.ts`)

PKCE authorization code flow against `auth.openai.com`:

| Constant | Value |
|---|---|
| Client id | `app_EMoamEEZ73f0CkXaXp7hrann` (the documented Codex CLI / CLIProxyAPI identity) |
| Authorize | `https://auth.openai.com/oauth/authorize` |
| Token | `https://auth.openai.com/oauth/token` |
| Scopes | `openid profile email offline_access` |
| Redirect | `http://localhost:1455/auth/callback`, fallback `:1457` — **these exact ports are registered**; a random port is rejected with `invalid_authorize_request` |
| Callback timeout | 5 minutes |
| Bind host | `127.0.0.1` only |

The profile (`email`, `displayName`, stable `accountId`) is decoded from the ID token's claims
(`email`, `name`, `sub`).

### Account lifecycle (`connections/connections-manager.ts`)

```
connectCodex()
  → oauth.authorize()
  → vault.saveSecretObject('connection:codex:<id>', tokens)
  → store.upsert(account)         // metadata only
  → first account becomes active
  → proxy.start() or proxy.refreshAccounts()

setActive(accountId)     rejects accounts whose status !== 'ready'
disconnect(accountId)    deletes the vault secret + index entry, restarts/stops the proxy,
                         promotes another account to active if needed
getChatEndpoint(id)      synchronous; returns { baseUrl, apiKey } for the runner, and kicks a
                         background ensureFresh(); throws a [meow] error when not ready
ensureFresh(id)          refreshes the access token when it expires within 5 minutes;
                         deduped per account; failure → status 'expired'
```

`ConnectionAccount.status` ∈ `ready` | `refreshing` | `expired` | `error`.

`getActiveCodexModels()` returns `ModelRef[]` from the sidecar's model catalog, falling back to a
hardcoded list while the sidecar warms up. That fallback tracks the current CLIProxyAPI registry —
models removed upstream (e.g. `gpt-5.3-codex`, `gpt-5.2`) are rejected by the ChatGPT backend with
`model is not supported`, and image/review-only models are excluded.

### The `meow-cliproxy` sidecar

`sidecars/meow-cliproxy/` — a thin **Go** wrapper around
[CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) (MIT, pinned `v7.2.141`). It lives under
the CLIProxyAPI module path so it can blank-import `internal/translator`; without those translator
registrations the proxy forwards raw chat-completions bodies to the Codex backend, which answers
HTTP 400 (`{"detail":"Store must be set to false"}`) for every model.

```
meow-cliproxy --host 127.0.0.1 --port <base-port> --config <runtime-config.json> [--status <status.json>]
```

`runtime-config.json` holds `{ host, port, accounts: [{ id, credential, tokens }] }`. Account *i* is
served on `port + i`; the `--status` file maps account id → actual port.

Security properties:

- Binds `127.0.0.1` only; a non-loopback host is rejected at startup.
- One CLIProxyAPI service per account, each with exactly one allowed API key and one auth file.
  There is nothing to rotate or fall back to.
- Unknown credentials → 401.
- The runtime config (which contains OAuth tokens) lives in a **random, owner-only** directory that
  is removed on graceful shutdown; stale directories are cleaned at the next launch.

`CodexProxyManager` (`connections/codex-proxy-manager.ts`) allocates a contiguous free port range
(verifying every port in the range, up to 32 attempts), writes the runtime config, spawns the binary,
polls the status file for health with a 15s timeout, and `tree-kill`s the process on stop. Errors are
masked before surfacing: account credentials and runtime paths are replaced with `[redacted]`.

Binary location:

| Build | Path |
|---|---|
| Packaged | `<resourcesPath>/cliproxy/meow-cliproxy[.exe]` |
| Dev | `out/cliproxy/<platform>-<arch>/meow-cliproxy[.exe]` |

Built by `npm run build:cliproxy` (`scripts/build-cliproxy.mjs`); cross-compile with `GOOS`/`GOARCH`.
On macOS it builds x64 and arm64. `electron-builder.ts` picks the directory from `CLIPROXY_PLATFORM`
(default: the host) and the arch being packaged.

### Routing a chat request through an account

`resolveAgentConfig` short-circuits when `providerName === 'codex' && accountId`:

```ts
const endpoint = connections.getChatEndpoint(accountId)   // { baseUrl: http://127.0.0.1:<port>/v1,
                                                          //   apiKey: <per-account local credential> }
return { provider: 'codex', model, apiKey: endpoint.apiKey, baseUrl: endpoint.baseUrl, systemPrompt }
```

This branch runs **before** the `meow.json` provider lookup, so a connected account works even when
no `codex` provider entry exists in the config. From there it is an ordinary OpenAI-compatible
request.

### Antigravity CLI

The Antigravity CLI is not a provider connection: Meow only delegates tasks to the `agy` already
installed and signed in on the machine, and stores no account for it. See
[8.5 Antigravity CLI](08-integrations.md#85-antigravity-cli). It never routes Meow's own chat requests.
The Codex connection path above is unchanged.

### Not yet enabled

Claude Code and Antigravity OAuth adapters for the **provider connection** path are not shipped in this
release. The provider/account architecture (`ConnectionProviderId`, `ConnectionStore`,
`ConnectionsManager`) is already generic enough to take them — `ConnectionProviderId` is currently
`'codex'` only. (Antigravity as a CLI delegation worker is covered by 8.5.)

## 7.7 Cost accounting

`agent/usage.ts` `calcCost(usage, price)` with per-model prices supplied to `MeowAgentManager` as
`prices: Record<'<provider>/<model>', { input?, output?, cacheRead?, cacheWrite? }>`.

- Every step reports usage (`onUsage`), so an interrupted turn still records what it spent.
- Subagent usage is billed to the parent session but priced at the **subagent's own model**, and it
  does not overwrite `lastUsageByAgent` (which drives the parent's overflow check).
- `getStats()` aggregates `totalCost`, `totalTokens`, `perModel`, and `perSession`.
  `totalTokens` deliberately includes cache read/write tokens so the numbers match provider
  dashboards.
- `sessionTokens.input` in the `usage` `ChatEvent` likewise includes cached tokens (matching, e.g.,
  DeepSeek's `prompt_tokens = cache hit + miss`).

## 7.8 Testing a connection

Settings → Providers → **Test connection** calls `testProvider` → `ModelsCatalog.probe`: `GET {base}/models` with
the key and address being typed (or the stored key when the field is blank). Unlike `fetchProviderModels`, which
falls back to the catalog, it reports why it failed: `rejected` (401/403), `http` with the code, `unreachable`,
or `no-key`. Anthropic and Google get their own key header and default address. Editing a provider keeps its place
in the list, and an empty `providerType` returns it to auto-detect.

## 7.9 Usage limits and balance (OpenCode)

`getProviderUsage(providerId, force?)` → `ProviderUsageService` (`src/main/provider-usage.ts`), always with the
stored provider key:

| Kind | Provider | Reads |
|---|---|---|
| `go` | an `https://opencode.ai` address with a `go` path segment, or `opencode-go` with no address | limits + balance |
| `zen` | any other `https://opencode.ai` address, or `opencode` with no address | balance only (pay as you go) |

- **Limits** — `GET /inference/go/v1/usage`: `rolling` (5-hour), `weekly` and `monthly`, each with percent used,
  whether it is reached, and the reset time. The API reports no amounts.
- **Balance** — `GET /console/api/billing/status`: `availableMicroCents` (else `balanceMicroCents`), strings in
  micro-cents, 100 000 000 per USD. The Console uses this route and the OpenCode team points API users to it
  (anomalyco/opencode#10448), but it is not in their docs or OpenAPI file, so it may change. It needs a key from a
  workspace owner or admin that can read billing; the default "Models only" key gets 403 → `balance: forbidden`,
  which never hides the limits.
- **Credits used** — `GET /console/api/v2/usage/export?range=30d` (CSV), read only after the balance: the sum of
  `cost_usd` over rows whose `provider` starts with `opencode`, for the whole workspace. Needs **Usage: Read**; without
  it `spentUsd` is null. The API reports no total of what was ever topped up.
- **Use balance** (the Console switch that pays from the balance past a Go limit) has no documented API to read or
  change, so the settings card links to the Console instead.
- Every other provider, and an OpenCode entry pointed at another host, is `unsupported` and shows no UI.
- Answers are cached for 60s per key and concurrent requests are shared; `force` skips the cache.
- Errors: `rejected` (401), `no-plan` (403 from the limits), `http`, `unreachable` (also an unreadable answer), `no-key`.
- Shown in Settings → Providers (`ProviderUsageCard`) and beside the context ring (`ProviderUsageChip`).
