import type { TranscriptItem } from './message'
import { withImagesDropped } from './image-pruning'
import type { LlmClient, LlmStreamOptions } from './llm'
import { charsForTokens, estimateTokens, estimateUsage } from './token'
import { DEFAULT_MAX_CONTEXT_TOKENS } from './config'
import type { CompactionSettings, MessageTokens } from '../../shared/types'
import { COMPACTION_MARKER } from '../../shared/history'

// ---------------------------------------------------------------------------
// Token-based compaction (modeled on opencode session/compaction.ts)
// ---------------------------------------------------------------------------

export type { CompactionSettings }

export const CLEARED_OUTPUT = '[Older tool output omitted to save context. Re-run the tool if you still need this result.]'

/**
 * How much of the model's context a prompt may occupy. The buffer covers what
 * the transcript estimate never sees (system prompt, tool definitions); the
 * output reserve covers what the model is still going to write. Leaving the
 * output out let a prompt fill the window and then be rejected mid-answer.
 * Single source of truth for the loop, the idle compactor and the UI footer.
 */
export function usableContextTokens(limit: number, buffer: number, outputReserve = 0): number {
  return limit - buffer - outputReserve
}

/** Ratios of the model's context window used when a knob is left on "auto." */
export const COMPACTION_RATIOS = {
  buffer: 0.15,
  keepTokens: 0.06,
  toolOutputMaxChars: 0.015,
} as const

/** Minimums so a small context window never gets unusably tiny knobs. */
const FLOOR = { buffer: 10000, keepTokens: 4000, toolOutputMaxChars: 1500 }

export interface ResolvedCompaction {
  auto: boolean
  buffer: number
  keepTokens: number
  tailTurns: number
  toolOutputMaxChars: number
}

/**
 * Fills auto (undefined) compaction knobs from the model's context window.
 * Present values are overrides and pass through unchanged. `keepTokens` is
 * clamped to at most half the usable context so the verbatim tail can never
 * consume the whole window. Call with `DEFAULT_MAX_CONTEXT_TOKENS` when the
 * real limit is not yet known (live /models still fetching).
 */
export function resolveCompactionSettings(
  raw: CompactionSettings,
  contextLimit: number,
  outputReserve = 0
): ResolvedCompaction {
  const limit = contextLimit > 0 ? contextLimit : DEFAULT_MAX_CONTEXT_TOKENS
  const pct = (ratio: number, floor: number) => Math.max(floor, Math.round(limit * ratio))
  const usable = Math.max(0, limit - outputReserve)
  const autoKeep = pct(COMPACTION_RATIOS.keepTokens, FLOOR.keepTokens)
  return {
    auto: raw.auto,
    buffer: raw.buffer ?? pct(COMPACTION_RATIOS.buffer, FLOOR.buffer),
    keepTokens: raw.keepTokens ?? Math.min(autoKeep, Math.floor(usable / 2)),
    tailTurns: raw.tailTurns,
    toolOutputMaxChars: raw.toolOutputMaxChars ?? pct(COMPACTION_RATIOS.toolOutputMaxChars, FLOOR.toolOutputMaxChars),
  }
}

/**
 * Last-resort shrink used when LLM compaction cannot help: the head is empty,
 * the per-run compaction budget is spent, or the summary call failed. Without
 * it the request goes out over the limit and the provider rejects the whole
 * turn. Clears every tool output first, then drops the oldest turns; if the
 * final turn alone is still oversized, drops its oldest steps instead of
 * dropping it, always keeping its request and last step.
 */
export function hardTruncate(
  items: TranscriptItem[],
  targetTokens: number,
  measure: (items: TranscriptItem[]) => number = estimateUsage
): TranscriptItem[] {
  if (measure(items) <= targetTokens) return items
  const cleared: TranscriptItem[] = items.map(item =>
    item.kind === 'tool' && (item.tool.output !== undefined || item.tool.images)
      ? {
          kind: 'tool',
          tool: { ...withImagesDropped(item.tool), output: CLEARED_OUTPUT, error: undefined }
        }
      : item
  )
  if (measure(cleared) <= targetTokens) return cleared
  const starts = turns(cleared).map(t => t.start)
  let out = cleared
  for (let i = 1; i < starts.length; i++) {
    out = cleared.slice(starts[i])
    if (measure(out) <= targetTokens) break
  }
  return measure(out) <= targetTokens ? out : dropOldestSteps(out, targetTokens, measure)
}

function dropOldestSteps(
  items: TranscriptItem[],
  targetTokens: number,
  measure: (items: TranscriptItem[]) => number
): TranscriptItem[] {
  const all = turns(items)
  const last = all[all.length - 1]
  if (!last) return items
  const prefix = items.slice(0, last.start + 1)
  const steps = stepStarts(items, last.start + 1, items.length)
  let out = items
  for (let i = 1; i < steps.length; i++) {
    out = [...prefix, ...items.slice(steps[i])]
    if (measure(out) <= targetTokens) break
  }
  return out
}

export { COMPACTION_MARKER }

type Turn = { start: number; end: number }

function turns(items: TranscriptItem[]): Turn[] {
  const result: Turn[] = []
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    if (item.kind !== 'message' || item.message.role !== 'user') continue
    if (item.message.text === COMPACTION_MARKER) continue
    result.push({ start: i, end: items.length })
  }
  for (let i = 0; i < result.length - 1; i++) {
    result[i].end = result[i + 1].start
  }
  return result
}

// A prior compaction is stored as a marker user message plus the summary as the
// next assistant message. When re-compacting, that pair is not re-summarized:
// the summary is passed separately as previousSummary.
function stripCompactionPairs(items: TranscriptItem[]): TranscriptItem[] {
  const out: TranscriptItem[] = []
  let skipNext = false
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    if (item.kind === 'message' && item.message.role === 'user' && item.message.text === COMPACTION_MARKER) {
      skipNext = true
      continue
    }
    if (skipNext && item.kind === 'message' && item.message.role === 'assistant') {
      skipNext = false
      continue
    }
    skipNext = false
    out.push(item)
  }
  return out
}

export function selectHeadTail(
  items: TranscriptItem[],
  keepTokens: number,
  tailTurns: number
): { head: TranscriptItem[]; tail: TranscriptItem[] } {
  if (tailTurns <= 0) return { head: items, tail: [] }
  const all = turns(items)
  if (all.length === 0) return { head: items, tail: [] }
  const recent = all.slice(-tailTurns)
  let tailStart = recent[0].start
  let total = 0
  for (let i = recent.length - 1; i >= 0; i--) {
    const turn = recent[i]
    const size = estimateUsage(items.slice(turn.start, turn.end))
    if (total + size <= keepTokens || total === 0) {
      total += size
      tailStart = turn.start
    } else {
      break
    }
  }
  return { head: stripCompactionPairs(items.slice(0, tailStart)), tail: items.slice(tailStart) }
}

// A step is an assistant message plus the tool items after it. toLlmMessages
// drops a tool item with no assistant message before it, so a transcript may
// only be cut at a step start.
function stepStarts(items: TranscriptItem[], from: number, to: number): number[] {
  const out: number[] = []
  for (let i = from; i < to; i++) {
    const item = items[i]
    if (item.kind === 'message' && item.message.role === 'assistant') out.push(i)
  }
  return out
}

export interface TurnSplit {
  head: TranscriptItem[]
  request: TranscriptItem
  recent: TranscriptItem[]
}

/**
 * Splits the last turn when the tail kept by turn-level compaction is over
 * keepTokens (one long autonomous turn). The turn's request stays verbatim; its older
 * steps join the head, the newest steps that fit keepTokens stay (at least one).
 */
export function splitWithinTurn(items: TranscriptItem[], keepTokens: number): TurnSplit | null {
  const all = turns(items)
  const last = all[all.length - 1]
  if (!last) return null
  const steps = stepStarts(items, last.start + 1, last.end)
  if (steps.length < 2) return null
  let keepFrom = steps[steps.length - 1]
  for (let i = steps.length - 2; i >= 1; i--) {
    if (estimateUsage(items.slice(steps[i], last.end)) > keepTokens) break
    keepFrom = steps[i]
  }
  return {
    head: [...stripCompactionPairs(items.slice(0, last.start)), ...items.slice(last.start + 1, keepFrom)],
    request: items[last.start],
    recent: items.slice(keepFrom)
  }
}

export function planCompaction(
  items: TranscriptItem[],
  keepTokens: number,
  tailTurns: number
): { head: TranscriptItem[]; keep: TranscriptItem[] } | null {
  const { head, tail } = selectHeadTail(items, keepTokens, tailTurns)
  const split = head.length === 0 || estimateUsage(tail) > keepTokens ? splitWithinTurn(items, keepTokens) : null
  if (split) return { head: split.head, keep: [split.request, ...split.recent] }
  return head.length > 0 ? { head, keep: tail } : null
}

function serializeItem(item: TranscriptItem, toolOutputMaxChars: number): string | null {
  if (item.kind === 'message') {
    if (item.message.role === 'user') return `[User]: ${item.message.text}`
    const reasoning = item.message.reasoning ? `\n[Assistant reasoning]: ${item.message.reasoning}` : ''
    return `[Assistant]: ${item.message.text}${reasoning}`
  }
  // A persisted error item is UI state, not conversation — never summarized.
  if (item.kind === 'error') return null
  const call = item.tool
  const input = JSON.stringify(call.input ?? {})
  if (call.error) return `[Assistant tool call]: ${call.tool}(${input})\n[Tool error]: ${call.error}`
  if (call.output !== undefined) {
    const out = truncateToolOutput(call.output, toolOutputMaxChars)
    return `[Assistant tool call]: ${call.tool}(${input})\n[Tool result]: ${out}`
  }
  return `[Assistant tool call]: ${call.tool}(${input})`
}

export function truncateToolOutput(value: string, maxChars: number): string {
  if (maxChars <= 0) return value
  return value.length <= maxChars ? value : `${value.slice(0, maxChars)}\n[truncated]`
}

export function serializeItems(items: TranscriptItem[], toolOutputMaxChars = 2000): string {
  return items
    .map(item => serializeItem(item, toolOutputMaxChars))
    .filter((s): s is string => Boolean(s))
    .join('\n\n')
}

/**
 * Keeps the summary prompt inside the compaction model's own context. The head
 * is everything older than the tail, so on a long session it can be larger than
 * the window it is being summarized into — that call then fails, and a failed
 * compaction leaves the session over the limit. Drop the oldest turns until it
 * fits; halve a single oversized turn so the loop always terminates.
 */
export function fitHeadToBudget(
  head: TranscriptItem[],
  maxTokens: number,
  toolOutputMaxChars: number
): TranscriptItem[] {
  let items = head
  while (items.length > 0 && estimateTokens(serializeItems(items, toolOutputMaxChars)) > maxTokens) {
    const starts = turns(items).map(t => t.start)
    const next = starts.length > 1 ? items.slice(starts[1]) : items.slice(Math.ceil(items.length / 2))
    if (next.length === items.length) return items.slice(Math.ceil(items.length / 2))
    items = next
  }
  return items
}

export const COMPACTION_SYSTEM =
  'You are an anchored context summarization assistant for coding sessions.\n\n' +
  'Summarize only the conversation history you are given. The newest turns may be kept verbatim outside ' +
  'your summary, so focus on the older context that still matters for continuing the work.\n\n' +
  'If the prompt includes a <previous-summary> block, treat it as the current anchored summary. Update it ' +
  'with the new history by preserving still-true details, removing stale details, and merging in new facts.\n\n' +
  'Always follow the exact output structure requested by the user prompt. Keep every section, preserve exact ' +
  'file paths and identifiers when known, and prefer terse bullets over paragraphs.\n\n' +
  'Do not answer the conversation itself. Do not mention that you are summarizing, compacting, or merging ' +
  'context. Respond in the same language as the conversation.'

const SUMMARY_TEMPLATE = `Output exactly the Markdown structure shown inside <template> and keep the section order unchanged. Do not include the <template> tags in your response.
<template>
## Objective
- [one or two brief sentences describing what the user is trying to accomplish]

## Important Details
- [constraints/preferences, decisions and why, important facts/assumptions, exact context needed to continue, or "(none)"]

## Work State
### Completed
- [finished work, verified facts, or changes made; otherwise "(none)"]

### Active
- [current work, partial changes, or investigation state; otherwise "(none)"]

### Blocked
- [blockers, failing commands, or unknowns; otherwise "(none)"]

## Next Move
1. [immediate concrete action, or "(none)"]
2. [next action if known, or "(none)"]

## Relevant Files
- [file or directory path: why it matters, or "(none)"]
</template>

Rules:
- Keep every section, even when empty.
- Use terse bullets, not prose paragraphs.
- Preserve exact file paths, symbols, commands, error strings, URLs, and identifiers when known.
- Do not mention the summary process or that context was compacted.`

export function buildCompactionPrompt(previousSummary: string | undefined, headText: string, focus?: string): string {
  const focusText = focus?.trim()
  return [
    previousSummary
      ? `Update the anchored summary below using the conversation history above.\nPreserve still-true details, remove stale details, and merge in the new facts.\n<previous-summary>\n${previousSummary}\n</previous-summary>`
      : 'Create a new anchored summary from the conversation history.',
    SUMMARY_TEMPLATE,
    ...(focusText
      ? [`<focus>\n${focusText}\n</focus>\nThe user asked to keep the details above in particular; preserve them in the summary.`]
      : []),
    headText
  ].join('\n\n')
}

/** Provider prompt caches expire about this long after their last use. */
export const PROMPT_CACHE_TTL_MS = 5 * 60_000
/** Window that must stay free for the summary when it is appended to the full conversation. */
export const SUMMARY_MIN_OUTPUT_TOKENS = 8000

/**
 * The instructions appended to an unchanged conversation (see compactWithPrefix). The history,
 * an earlier summary included, is already in front of them.
 */
export function buildInlineCompactionPrompt(focus?: string): string {
  const focusText = focus?.trim()
  return [
    'Stop working on the task and summarize the conversation above into one anchored summary that lets you resume ' +
      'the work later. Do not call tools and do not answer or continue the conversation. The newest turns may be ' +
      'kept verbatim next to your summary, so focus on the older context that still matters.',
    `If the conversation opens with an earlier summary (the reply to "${COMPACTION_MARKER}"), update it: preserve ` +
      'still-true details, remove stale details, and merge in the new facts.',
    'Leave out what you were given rather than told: system instructions, project instructions, memory and ' +
      'environment details. They are supplied again separately. Respond in the same language as the conversation.',
    SUMMARY_TEMPLATE,
    ...(focusText
      ? [`<focus>\n${focusText}\n</focus>\nThe user asked to keep the details above in particular; preserve them in the summary.`]
      : [])
  ].join('\n\n')
}

/**
 * Asks for the summary at the end of an unchanged request, so the provider reads the whole history
 * from its prompt cache instead of billing it again. Null when the reply is not a usable summary
 * (error, tool call, template skipped); the caller then sends the history as text.
 */
export async function compactWithPrefix(
  llm: LlmClient,
  options: LlmStreamOptions,
  onUsage?: (tokens: MessageTokens) => void
): Promise<string | null> {
  const controller = new AbortController()
  const onAbort = (): void => controller.abort()
  if (options.signal?.aborted) return null
  options.signal?.addEventListener('abort', onAbort, { once: true })
  try {
    let text = ''
    for await (const part of llm.stream({ ...options, signal: controller.signal })) {
      if (part.kind === 'finish' && part.tokens) onUsage?.(part.tokens)
      if (controller.signal.aborted || part.kind === 'error' || part.kind === 'tool-call') return null
      if (part.kind === 'text') text += part.text
    }
    if (controller.signal.aborted) return null
    return /^## Objective\s*$/m.test(text) ? text.trim() : null
  } catch {
    return null
  } finally {
    options.signal?.removeEventListener('abort', onAbort)
    // Leaving the loop early only stops reading; this ends the provider request too.
    controller.abort()
  }
}

export interface CompactDeps {
  llm: LlmClient
  model: string
  prompt: string
  signal?: AbortSignal
  /** Session affinity for cache routing, so the summary shares the session's cache route. */
  affinity?: string
  /** The call costs money whether or not its summary is usable. */
  onUsage?: (tokens: MessageTokens) => void
}

// Runs the compaction LLM call. Returns the summary text or null on failure.
export async function compactTranscript(deps: CompactDeps): Promise<string | null> {
  const { llm, model, prompt, signal, affinity, onUsage } = deps
  const options: LlmStreamOptions = {
    model,
    system: COMPACTION_SYSTEM,
    messages: [{ role: 'user', content: prompt }],
    tools: [],
    signal,
    ...(affinity ? { affinity } : {})
  }
  try {
    let text = ''
    for await (const part of llm.stream(options)) {
      if (part.kind === 'finish' && part.tokens) onUsage?.(part.tokens)
      if (signal?.aborted) return null
      if (part.kind === 'text') text += part.text
      if (part.kind === 'error') return null
    }
    if (signal?.aborted) return null
    return text.trim() || null
  } catch {
    return null
  }
}
