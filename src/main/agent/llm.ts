import { createHash } from 'node:crypto'
import { streamText } from 'ai'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import type { ModelMessage } from 'ai'
import type { MessageTokens } from '../../shared/types'
import { normalizeToolInput, toToolDefinition } from './message'
import { repairToolCall } from './tool-input-repair'
import type { ToolDefinition } from './tools/types'
import { resolveSampling } from './sampling'
import type { SamplingOverrides } from './sampling'

export interface LlmStreamPart {
  kind: 'text' | 'reasoning' | 'tool-call' | 'finish' | 'error'
  text?: string
  toolName?: string
  toolCallId?: string
  toolInput?: Record<string, unknown>
  /** Set on tool-call parts the SDK could not validate (unknown tool, bad arguments). */
  invalid?: boolean
  invalidReason?: string
  finishReason?: string
  error?: string
  tokens?: MessageTokens
  /** Set on error parts: whether the same request is worth sending again. */
  retryable?: boolean
  /** Set on error parts: the delay the provider asked us to wait. */
  retryAfterMs?: number
  /** Set on error parts: network/API-down — keep retrying past maxAttempts. */
  unbounded?: boolean
}

export interface LlmStreamOptions {
  model: string
  system: string
  messages: ModelMessage[]
  tools: ToolDefinition[]
  signal?: AbortSignal
  variantOptions?: Record<string, unknown>
  /** Upper bound on generated tokens; also what the caller reserved from the context budget. */
  maxOutputTokens?: number
  /** Retry of a step discarded for repetition: add a frequency penalty where supported. */
  antiRepetition?: boolean
  /**
   * Stable provider-facing session id (see `sessionAffinity`). Sent per request
   * on the OpenAI-compatible branch so the provider routes every step to the
   * same cache; omitted leaves the client's default headers in place.
   */
  affinity?: string
}

/**
 * Provider-facing id for a session: `ses_` plus the first 26 hex characters of
 * the SHA-256 of Meow's session id. Stable across restarts and client
 * rebuilds, and the internal session id never leaves the machine.
 */
export function sessionAffinity(sessionId: string): string {
  return `ses_${createHash('sha256').update(sessionId).digest('hex').slice(0, 26)}`
}

export interface LlmClient {
  stream(opts: LlmStreamOptions): AsyncGenerator<LlmStreamPart>
  /** True when the model needs every past reasoning_content echoed back (DeepSeek thinking mode). */
  echoAllReasoning?(modelId: string): boolean
  /**
   * Where this provider accepts images returned by tools. The OpenAI-compatible
   * converter stringifies a tool result's parts, which would send the image as
   * base64 text, so those providers get a user message. Absent: user message.
   */
  toolImageForm?: 'tool-result' | 'user-message'
}

type StreamProviderOptions = NonNullable<Parameters<typeof streamText>[0]['providerOptions']>

interface SdkUsage {
  inputTokens?: number
  outputTokens?: number
  totalTokens?: number
  reasoningTokens?: number
  cachedInputTokens?: number
  cacheCreationInputTokens?: number
  inputTokenDetails?: {
    noCacheTokens?: number
    cacheReadTokens?: number
    cacheWriteTokens?: number
  }
}

export function toMessageTokens(usage: SdkUsage | undefined): MessageTokens | undefined {
  if (!usage) return undefined
  // SDK v6 reports inputTokens as the total prompt size (including cached
  // tokens) and breaks down noCache/cacheRead/cacheWrite in inputTokenDetails.
  // The plain input counter is what's actually billed at full price.
  const details = usage.inputTokenDetails
  return {
    input: details?.noCacheTokens ?? usage.inputTokens ?? 0,
    output: usage.outputTokens ?? 0,
    total: usage.totalTokens ?? 0,
    reasoning: usage.reasoningTokens,
    cacheRead: details?.cacheReadTokens ?? usage.cachedInputTokens,
    cacheWrite: details?.cacheWriteTokens ?? usage.cacheCreationInputTokens
  }
}

// DeepSeek's OpenAI-compatible API only reports usage in streams when the
// client sends stream_options.include_usage, and it reports cache hits via
// prompt_cache_hit_tokens (not OpenAI's prompt_tokens_details.cached_tokens).
// Mirror the official @ai-sdk/deepseek provider so streamed usage actually
// arrives and cached prompt tokens are split out for discounted pricing.
function convertDeepSeekUsage(usage: unknown) {
  // Provider streams without a usage chunk call convertUsage(undefined) — same
  // null-shape as the generic converter so counters resolve to 0.
  const u = (usage ?? {}) as {
    prompt_tokens?: number | null
    completion_tokens?: number | null
    prompt_cache_hit_tokens?: number | null
    completion_tokens_details?: { reasoning_tokens?: number | null } | null
  }
  const promptTokens = u.prompt_tokens ?? 0
  const completionTokens = u.completion_tokens ?? 0
  const cacheReadTokens = u.prompt_cache_hit_tokens ?? 0
  const reasoningTokens = u.completion_tokens_details?.reasoning_tokens ?? 0
  return {
    inputTokens: {
      total: promptTokens,
      noCache: promptTokens - cacheReadTokens,
      cacheRead: cacheReadTokens,
      cacheWrite: undefined
    },
    outputTokens: {
      total: completionTokens,
      text: completionTokens - reasoningTokens,
      reasoning: reasoningTokens || undefined
    }
  }
}

function isDeepSeekEndpoint(baseUrl?: string): boolean {
  if (!baseUrl) return false
  try {
    return new URL(baseUrl).hostname.endsWith('deepseek.com')
  } catch {
    return false
  }
}

// opencode's Zen/Go gateway routes requests by session and rejects them with
// "Request is missing x-opencode-session" when the header is absent. The
// header value is a session id in the same `ses_` shape the opencode CLI
// generates (prefix + 6 hex time bytes + base62 entropy). We mint one per
// LLM client (i.e. per agent) so every request from that agent shares a
// session the gateway can route.
function isOpencodeEndpoint(baseUrl?: string): boolean {
  if (!baseUrl) return false
  try {
    return new URL(baseUrl).hostname.endsWith('opencode.ai')
  } catch {
    return false
  }
}

function opencodeSessionId(): string {
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
  const timeBytes = Buffer.alloc(6)
  const now = BigInt(Date.now()) * BigInt(0x1000) + 1n
  for (let i = 0; i < 6; i++) timeBytes[i] = Number((now >> BigInt(40 - 8 * i)) & BigInt(0xff))
  let entropy = ''
  for (let i = 0; i < 14; i++) entropy += chars[Math.floor(Math.random() * 62)]
  return `ses_${timeBytes.toString('hex')}${entropy}`
}

const ANTHROPIC_CACHE_BREAKPOINT: StreamProviderOptions = { anthropic: { cacheControl: { type: 'ephemeral' } } }

// Anthropic needs explicit cache breakpoints to reuse the prompt prefix across
// turns (0.1x input price instead of 1.0x). The system prompt and the last tool
// definition carry their own (see rawStream); here tag the last user message
// and the last message when it is not that user message (e.g. a tool-result
// tail), so the cache grows one turn at a time. Other providers cache
// automatically or reject unknown cache_control fields, so they are left
// untouched.
export function withCacheBreakpoints(messages: ModelMessage[], provider: string): ModelMessage[] {
  if (provider !== 'anthropic' || messages.length === 0) return messages
  const tagged = messages.map(m => ({ ...m }))
  const mark = (i: number): void => {
    tagged[i] = { ...tagged[i], providerOptions: { ...tagged[i].providerOptions, ...ANTHROPIC_CACHE_BREAKPOINT } }
  }
  let lastUser = -1
  for (let i = tagged.length - 1; i >= 0; i--) {
    if (tagged[i].role === 'user') { lastUser = i; break }
  }
  if (lastUser >= 0) mark(lastUser)
  const last = tagged.length - 1
  if (last !== lastUser) mark(last)
  return tagged
}

export function createAnthropicLlm(apiKey: string): LlmClient {
  return createLlm('anthropic', apiKey)
}

export function createOpenAICompatibleLlm(opts: { apiKey: string; baseUrl?: string; providerType?: string }): LlmClient {
  return createLlm('openai', opts.apiKey, opts.baseUrl, undefined, opts.providerType)
}

export function createLlm(provider: string, apiKey: string, baseUrl?: string, retry?: RetryOptions, providerType?: string, sampling?: SamplingOverrides): LlmClient {
  const isDeepSeek = provider === 'deepseek' || providerType === 'deepseek' || isDeepSeekEndpoint(baseUrl)
  const isOpencode = provider === 'opencode' || provider === 'opencode-go' || isOpencodeEndpoint(baseUrl)
  const opencodeSession = isOpencode ? opencodeSessionId() : undefined
  const model = (modelId: string) => {
    if (provider === 'anthropic') {
      const anthropicClient = createAnthropic({
        apiKey,
        ...(baseUrl ? { baseURL: baseUrl } : {})
      })
      return anthropicClient(modelId)
    }
    if (provider === 'google') {
      const googleClient = createGoogleGenerativeAI({
        apiKey,
        ...(baseUrl ? { baseURL: baseUrl } : {})
      })
      return googleClient(modelId)
    }
    return createOpenAICompatible({
      name: provider,
      baseURL: baseUrl ?? 'https://api.openai.com/v1',
      apiKey,
      ...(isOpencode ? { headers: { 'x-opencode-session': opencodeSession! } } : {}),
      // Without stream_options.include_usage most OpenAI-compatible servers
      // (Ollama /v1, vLLM, gateways) stream no usage chunk at all: every step
      // records 0 tokens, the context readout stays blank and compaction falls
      // back to a transcript estimate that misses the system prompt and tools.
      includeUsage: true,
      ...(isDeepSeek ? { convertUsage: (usage: unknown) => convertDeepSeekUsage(usage) } : {})
    }).chatModel(modelId)
  }

  async function* rawStream(opts: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
    // The SDK puts the key into the Authorization header, which undici
    // converts to a ByteString: non-ASCII keys fail with a cryptic
    // "Cannot convert argument to a ByteString" TypeError. Guard keys that
    // were stored before connectProvider validated them (hand-edited
    // meow.json, older vault entries) and surface a readable error instead.
    if (apiKey && !/^[\x21-\x7E]+$/.test(apiKey)) {
      yield { kind: 'error', error: 'Invalid API key: it contains non-ASCII characters. API keys must be ASCII — re-enter the key in Providers.' }
      return
    }
    const defs = opts.tools.map(def => toToolDefinition(def))
    // Anthropic caches the tool definitions through a breakpoint on the last one.
    if (provider === 'anthropic' && defs.length > 0) {
      const last = defs.length - 1
      defs[last] = { ...defs[last], providerOptions: { ...defs[last].providerOptions, ...ANTHROPIC_CACHE_BREAKPOINT } }
    }
    const tools = Object.fromEntries(opts.tools.map((def, i) => [def.name, defs[i]]))
    // The top-level provider options only carry the caller's variant overrides:
    // Anthropic's cache breakpoints live on the last tool, the system message
    // and the messages themselves.
    const providerOptions = opts.variantOptions as StreamProviderOptions | undefined
    // Anthropic and Google keep their own tuned defaults; sampling is only for
    // the OpenAI-compatible branch that serves open models.
    const samplingParams = provider === 'anthropic' || provider === 'google'
      ? {}
      : resolveSampling(opts.model, sampling, { antiRepetition: opts.antiRepetition })
    // Per-request headers override the client's defaults (createOpenAICompatible
    // combines its headers before the request ones), so a request with an
    // affinity replaces the per-client x-opencode-session; requests without one
    // keep that default. Anthropic and Google requests stay unchanged.
    const affinityHeaders = opts.affinity && provider !== 'anthropic' && provider !== 'google'
      ? {
          'x-session-affinity': opts.affinity,
          'X-Session-Id': opts.affinity,
          ...(isOpencode ? { 'x-opencode-session': opts.affinity } : {})
        }
      : undefined
    const result = streamText({
      model: model(opts.model),
      system: provider === 'anthropic' && opts.system !== ''
        ? { role: 'system' as const, content: opts.system, providerOptions: ANTHROPIC_CACHE_BREAKPOINT }
        : opts.system,
      messages: withCacheBreakpoints(opts.messages, provider),
      tools,
      // Open models (DeepSeek, MiniMax, …) stream malformed `function.arguments`
      // often enough that a call fails validation and the model has to retry.
      // Repair the raw arguments before the SDK validates them — after that the
      // call is already marked invalid and the loop never runs it.
      experimental_repairToolCall: repairToolCall,
      abortSignal: opts.signal,
      ...(affinityHeaders ? { headers: affinityHeaders } : {}),
      ...(opts.maxOutputTokens !== undefined ? { maxOutputTokens: opts.maxOutputTokens } : {}),
      ...samplingParams,
      ...(providerOptions ? { providerOptions } : {})
    })
    for await (const part of result.fullStream) {
      switch (part.type) {
        case 'text-delta':
          yield { kind: 'text', text: part.text }
          break
        case 'reasoning-delta':
          yield { kind: 'reasoning', text: part.text }
          break
        case 'tool-call': {
          const invalid = (part as { invalid?: boolean }).invalid === true
          const error = (part as { error?: unknown }).error
          yield {
            kind: 'tool-call',
            toolName: part.toolName,
            toolCallId: part.toolCallId,
            toolInput: normalizeToolInput(part.input),
            ...(invalid ? { invalid: true, invalidReason: error instanceof Error ? error.message : formatLlmError(error) } : {})
          }
          break
        }
        case 'finish':
          yield {
            kind: 'finish',
            finishReason: part.finishReason,
            tokens: toMessageTokens(part.totalUsage)
          }
          break
        case 'error':
          yield { kind: 'error', error: formatLlmError(part.error), ...classifyLlmError(part.error) }
          break
        default:
          break
      }
    }
  }

  return {
    toolImageForm: provider === 'anthropic' || provider === 'google' ? 'tool-result' : 'user-message',
    stream(opts: LlmStreamOptions): AsyncGenerator<LlmStreamPart> {
      return withRetry(
        (budget) => rawStream(budget === undefined ? opts : { ...opts, maxOutputTokens: budget }),
        { ...retry, signal: opts.signal, reduceBudget: parseMaxTokensRejection }
      )
    },
    // DeepSeek thinking mode rejects a request carrying tools unless every
    // previous reasoning_content is passed back — also when DeepSeek models are
    // served through another OpenAI-compatible gateway.
    echoAllReasoning(modelId: string): boolean {
      if (provider === 'anthropic' || provider === 'google') return false
      return isDeepSeek || /deepseek/i.test(modelId)
    }
  }
}

// Providers reject max_tokens when the catalog overstates the model's real
// output limit (e.g. deepseek-v4-flash lists 1M output but the API caps at
// 64k). The rejection names the real limit; parse it so the retry can send a
// budget the model actually accepts.
const MAX_TOKENS_EXCEEDS_RE = /max_tokens\s*\(\d+\)\s*exceeds\s+model's\s+maximum\s+output\s+tokens\s*\((\d+)\)/i
const MAX_TOKENS_TOO_LARGE_RE = /max_tokens\s+is\s+too\s+large:\s*\d+\.\s*This\s+model\s+supports\s+at\s+most\s+(\d+)\s+completion\s+tokens/i
const MAX_TOKENS_AT_MOST_RE = /`?max_tokens`?\s+must\s+be\s+less\s+than\s+or\s+equal\s+to\s+`?(\d+)`?/i
// vLLM rejects prompt + max_tokens > context and reports both parts, so the
// budget that fits is what the prompt leaves free, minus a small margin.
const CONTEXT_REQUESTED_RE = /maximum\s+context\s+length\s+is\s+(\d+)\s+tokens\.\s*However,\s+you\s+requested\s+\d+\s+tokens\s*\((\d+)\s+in\s+the\s+messages,\s*\d+\s+in\s+the\s+completion\)/i
const CONTEXT_BUDGET_MARGIN = 256

export interface ReducedBudget {
  budget: number
  /** False when the budget only fits this prompt (a context rejection), so it must not be learned as the model's cap. */
  modelLimit: boolean
}

export function reduceBudgetForMaxTokensError(err: unknown): number | undefined {
  return parseMaxTokensRejection(err)?.budget
}

export function parseMaxTokensRejection(err: unknown): ReducedBudget | undefined {
  const text = typeof err === 'string'
    ? err
    : (err && typeof err === 'object'
      ? ((err as { responseBody?: string }).responseBody ?? (err as { message?: string }).message ?? '')
      : '')
  const direct = MAX_TOKENS_EXCEEDS_RE.exec(text) ?? MAX_TOKENS_TOO_LARGE_RE.exec(text) ?? MAX_TOKENS_AT_MOST_RE.exec(text)
  if (direct) return { budget: Number(direct[1]), modelLimit: true }
  const ctx = CONTEXT_REQUESTED_RE.exec(text)
  if (!ctx) return undefined
  const budget = Number(ctx[1]) - Number(ctx[2]) - CONTEXT_BUDGET_MARGIN
  return budget > 0 ? { budget, modelLimit: false } : undefined
}

// Statuses where the identical request can succeed on a later attempt. 4xx
// outside of these is a request the provider will reject just as hard next
// time, so retrying only wastes the user's time. Rate-limit responses get a
// bounded number of attempts; server and socket errors mean the network or the
// API is down, so the turn keeps retrying (like Claude CLI) until it recovers.
const RATE_LIMIT_STATUS = new Set([408, 409, 425, 429])
const SERVER_STATUS = new Set([500, 502, 503, 504, 529])
const RETRYABLE_STATUS = new Set([...RATE_LIMIT_STATUS, ...SERVER_STATUS])
const RETRYABLE_CODES = new Set([
  'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_SOCKET'
])
// A gateway may return a bare SSE error chunk with no numeric HTTP status but a
// rate-limit marker — e.g. { message, type: 'rate_limit_error', code: 'RATE_LIMIT' }.
// Match those tokens so they retry like a 429 instead of ending the turn.
const RATE_LIMIT_TEXT = /rate[-_ ]?limit/i
function isRateLimitMarker(value: unknown): boolean {
  return typeof value === 'string' && RATE_LIMIT_TEXT.test(value)
}

// The same kind of bare chunk for a failure on the provider's side, e.g.
// OpenCode Go's { message: '… [upstream_interrupted] …', type: 'server_error' }.
const SERVER_ERROR_MARKER = /^(?:internal_)?server_error$|^overloaded_error$|^upstream_interrupted$/i
function isServerErrorMarker(value: unknown): boolean {
  return typeof value === 'string' && SERVER_ERROR_MARKER.test(value)
}

export interface LlmErrorClass {
  retryable: boolean
  retryAfterMs?: number
  /** Network/API-down failures: retry with no attempt cap until the service recovers (or the user stops). */
  unbounded?: boolean
}

export function classifyLlmError(err: unknown): LlmErrorClass {
  if (!err || typeof err !== 'object') return { retryable: false }
  const e = err as {
    name?: string
    type?: string
    code?: string
    statusCode?: number
    responseHeaders?: Record<string, string>
    lastError?: unknown
    errors?: unknown[]
  }
  // The SDK's own retry gave up and wrapped the real cause; classify that.
  if (e.name === 'AI_RetryError') {
    const inner = e.lastError ?? e.errors?.[0]
    return inner === undefined ? { retryable: false } : classifyLlmError(inner)
  }
  if (e.name === 'AbortError') return { retryable: false }
  if (typeof e.statusCode === 'number') {
    if (!RETRYABLE_STATUS.has(e.statusCode)) return { retryable: false }
    return {
      retryable: true,
      unbounded: SERVER_STATUS.has(e.statusCode),
      retryAfterMs: retryAfterMs(e.responseHeaders)
    }
  }
  // A bare SSE error chunk (no statusCode) from a gateway may still be a rate
  // limit: { message, type: 'rate_limit_error', code: 'RATE_LIMIT' }. Treat it
  // like a 429 — bounded, not unbounded — so the turn retries rather than ends.
  if (isRateLimitMarker(e.code) || isRateLimitMarker(e.type) || isRateLimitMarker(e.name)) {
    return { retryable: true, unbounded: false }
  }
  // Bounded too: without a status there is no telling an outage from a request
  // this provider can never serve.
  if (isServerErrorMarker(e.code) || isServerErrorMarker(e.type)) {
    return { retryable: true, unbounded: false }
  }
  if (e.code && RETRYABLE_CODES.has(e.code)) return { retryable: true, unbounded: true }
  return { retryable: false }
}

function retryAfterMs(headers: Record<string, string> | undefined): number | undefined {
  const raw = headers?.['retry-after'] ?? headers?.['Retry-After']
  if (!raw) return undefined
  const seconds = Number(raw)
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined
}

export interface RetryOptions {
  maxAttempts?: number
  baseDelayMs?: number
  signal?: AbortSignal
  sleep?: (ms: number) => Promise<void>
  /** Provider đã đích danh output cap thật khi reject max_tokens — ghi lại để turn sau khỏi lỗi lại. */
  onReducedBudget?: (realLimit: number) => void
  /** Sắp retry sau delayMs — attempt là số attempt sắp chạy (1-based). `unbounded` = đang chờ mạng/API hồi phục, không có cap. */
  onRetry?: (info: { attempt: number; maxAttempts: number; delayMs: number; unbounded?: boolean }) => void
}

const DEFAULT_MAX_ATTEMPTS = 10
const DEFAULT_BASE_DELAY_MS = 1000
// Trần cho Retry-After của provider: một header to (60-300s) không được phép
// đóng băng turn im lặng từng đó giây — retry tối đa sau 60s rồi bỏ cuộc.
export const MAX_RETRY_AFTER_MS = 60_000

/**
 * Sleep có thể bị cắt ngang bởi abort: user bấm Stop giữa backoff/Retry-After
 * thì turn phải dừng ngay, không ngủ nốt phần còn lại. Không có signal → chờ
 * đủ ms như setTimeout thường.
 */
export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) return new Promise<void>(r => setTimeout(r, ms))
  return new Promise<void>(resolve => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      resolve()
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Re-runs a stream that failed before producing anything. A 429 or a dropped
 * connection used to end the whole turn, losing the work in flight; the AI SDK
 * only retries the initial request, not a failure mid-stream. Once any part has
 * been yielded the attempt is not repeated — replaying would duplicate text the
 * caller already consumed — so the error is surfaced instead, and the agent loop
 * decides whether to discard the step and run it again.
 *
 * Rate-limit responses retry up to `maxAttempts` (default 10). Network/server
 * failures (`unbounded`) keep retrying past the cap, like Claude CLI, until the
 * connection or the API comes back — the only ways out are success or Stop.
 *
 * A non-retryable rejection can still be recoverable: when the catalog
 * overstates a model's real output limit, the provider rejects max_tokens
 * with a 400. `reduceBudget` reads the real limit from the error and the
 * stream is re-run with a smaller budget instead of failing the whole turn.
 */
export async function* withRetry(
  makeStream: (budget?: number) => AsyncGenerator<LlmStreamPart>,
  opts: RetryOptions & { reduceBudget?: (err: unknown) => number | ReducedBudget | undefined } = {}
): AsyncGenerator<LlmStreamPart> {
  const maxAttempts = opts.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
  const baseDelayMs = opts.baseDelayMs ?? DEFAULT_BASE_DELAY_MS
  const sleep = opts.sleep ?? ((ms: number) => abortableSleep(ms, opts.signal))
  // Delay thật sắp ngủ: Retry-After của provider (nếu có) hoặc backoff nhân
  // đôi, luôn bị chặn ở MAX_RETRY_AFTER_MS.
  const retryDelay = (after: number | undefined, attempt: number): number =>
    Math.min(after ?? backoff(baseDelayMs, attempt), MAX_RETRY_AFTER_MS)
  const scheduleRetry = (after: number | undefined, attempt: number, unbounded?: boolean): Promise<void> => {
    const delayMs = retryDelay(after, attempt)
    opts.onRetry?.({ attempt: attempt + 1, maxAttempts, delayMs, unbounded })
    return sleep(delayMs)
  }

  const reduceFor = (err: unknown): ReducedBudget | undefined => {
    const r = opts.reduceBudget?.(err)
    return typeof r === 'number' ? { budget: r, modelLimit: true } : r
  }
  let budget: number | undefined
  for (let attempt = 1; ; attempt++) {
    let emitted = false
    let failure: LlmStreamPart | undefined
    try {
      for await (const part of makeStream(budget)) {
        if (part.kind === 'error' && !emitted) {
          failure = part
          break
        }
        emitted = true
        yield part
      }
    } catch (err) {
      if (emitted) throw err
      const { retryable, retryAfterMs: after, unbounded } = classifyLlmError(err)
      if (retryable) {
        if (!canRetry(retryable, attempt, maxAttempts, opts.signal, unbounded)) throw err
        await scheduleRetry(after, attempt, unbounded)
        continue
      }
      const reduced = reduceFor(err)
      if (reduced && reduced.budget < (budget ?? Number.POSITIVE_INFINITY)) {
        if (!canRetry(true, attempt, maxAttempts, opts.signal)) throw err
        budget = reduced.budget
        if (reduced.modelLimit) opts.onReducedBudget?.(reduced.budget)
        continue
      }
      throw err
    }
    if (!failure) return
    if (failure.retryable === true) {
      if (!canRetry(true, attempt, maxAttempts, opts.signal, failure.unbounded)) { yield failure; return }
      await scheduleRetry(failure.retryAfterMs, attempt, failure.unbounded)
      continue
    }
    const reduced = reduceFor(failure.error)
    if (reduced && reduced.budget < (budget ?? Number.POSITIVE_INFINITY)) {
      if (!canRetry(true, attempt, maxAttempts, opts.signal)) { yield failure; return }
      budget = reduced.budget
      if (reduced.modelLimit) opts.onReducedBudget?.(reduced.budget)
      continue
    }
    yield failure
    return
  }
}

function canRetry(retryable: boolean, attempt: number, maxAttempts: number, signal?: AbortSignal, unbounded?: boolean): boolean {
  return retryable && !signal?.aborted && (unbounded === true || attempt < maxAttempts)
}

function backoff(baseDelayMs: number, attempt: number): number {
  return baseDelayMs * 2 ** (attempt - 1)
}

export function formatLlmError(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { name?: string; statusCode?: number; url?: string; responseBody?: string; message?: string }
    if (e.name === 'AI_RetryError') {
      const inner = (e as { lastError?: unknown; errors?: unknown[] }).lastError ?? (e as { errors?: unknown[] }).errors?.[0]
      return formatLlmError(inner)
    }
    if (typeof e.statusCode === 'number') {
      let detail = e.message ?? ''
      if (typeof e.responseBody === 'string') {
        try {
          const parsed = JSON.parse(e.responseBody) as { error?: { message?: string } }
          if (parsed?.error?.message) detail = parsed.error.message
        } catch {
          if (!detail && !/^[\[{]/.test(e.responseBody.trim())) detail = e.responseBody.trim()
        }
      }
      const url = e.url ? ` (${e.url})` : ''
      return detail || `${e.name ?? 'API'} error (${e.statusCode})${url}`
    }
    if (e.name === 'AbortError') return 'aborted'
    // A bare structured error (e.g. an OpenAI-compatible SSE error chunk such as
    // `{ message, type, code }`, or a nested `{ error: { message } }`) has no
    // name/statusCode and would otherwise collapse to the useless "[object Object]".
    // Only rescue objects that actually stringify that way, so native Errors and
    // objects with a custom toString keep their existing formatting.
    if (String(err) === '[object Object]') {
      const msg = extractErrorMessage(err)
      if (msg) return msg
    }
  }
  return String(err)
}

// Extracts a readable message (plus optional type/code context) from a bare
// error object. Returns undefined when there is nothing useful to show.
function extractErrorMessage(err: unknown): string | undefined {
  const e = err as {
    message?: string
    type?: string
    code?: string | number
    error?: unknown
  }
  const nested = e.error && typeof e.error === 'object'
    ? (e.error as { message?: string; type?: string; code?: string | number })
    : undefined
  const message =
    typeof e.message === 'string' ? e.message
    : typeof nested?.message === 'string' ? nested.message
    : typeof e.error === 'string' ? e.error
    : undefined
  if (!message) return undefined
  const code = e.code ?? nested?.code
  const type = e.type ?? nested?.type
  const suffix = [type, code].filter(x => x !== undefined && x !== null && x !== '').join(' ')
  return suffix ? `${message} (${suffix})` : message
}
