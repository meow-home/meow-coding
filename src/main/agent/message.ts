import type { FlexibleSchema, ModelMessage, Tool } from 'ai'
import { jsonSchema, tool } from 'ai'
import type { ChatMessage, ChatTranscriptItem, ImageAttachment, ToolCallData } from '../../shared/types'
import { COMPACTION_MARKER, truncateToolOutput } from './compact'
import type { ToolDefinition, ToolSchema } from './tools/types'

export type TranscriptItem = ChatTranscriptItem

type AssistantPart = { type: 'text'; text: string } | { type: 'tool-call'; toolCallId: string; toolName: string; input: unknown } | { type: 'reasoning'; text: string }

export interface ToLlmOptions {
  toolOutputMaxChars?: number
  /**
   * Tool results in the last N user turns are exempt from `toolOutputMaxChars`
   * and reach the model at full size (still subject to `truncate`). Older
   * results stay capped, which is what keeps a long session inside its budget.
   * Defaults to 0 — every result capped — so callers opt into keeping context.
   */
  keepFullTurns?: number
  truncate?: (toolId: string, text: string) => string
  /**
   * Per-turn dynamic context (environment snapshot + memory index) rendered as
   * a `<system-reminder>` block. Prepended as the first user message so the
   * static system prompt stays provider-cached. Injected at transform time
   * only — never written to the session store.
   */
  turnContext?: string
  /**
   * Replay the reasoning of every assistant message, not only the current tool
   * loop, and send an empty `reasoning_content` for messages that have none.
   * DeepSeek thinking mode requires this for any request that carries tools.
   */
  echoAllReasoning?: boolean
}

// Index of the first item belonging to the last `keepFullTurns` user turns.
// Compaction markers are not real turns, mirroring `turns()` in compact.ts.
function recentTurnStart(items: TranscriptItem[], keepFullTurns: number): number {
  if (keepFullTurns <= 0) return items.length
  let seen = 0
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]
    if (item.kind !== 'message' || item.message.role !== 'user') continue
    if (item.message.text === COMPACTION_MARKER) continue
    if (++seen === keepFullTurns) return i
  }
  return 0
}

// OpenAI-compatible providers stream `function.arguments` as a raw JSON string;
// the AI SDK only parses it into an object when the JSON is valid. Malformed or
// empty arguments (common with DeepSeek streaming) come through as a string with
// invalid=true. Replaying that string makes the request serializer JSON.stringify
// it again → double-encoded arguments → provider error 2013 "invalid function
// arguments json string". Normalize to a plain object so replay (e.g. the first
// turn after a model switch) always sends valid JSON object arguments.
export function normalizeToolInput(input: unknown): Record<string, unknown> {
  if (input && typeof input === 'object' && !Array.isArray(input)) return input as Record<string, unknown>
  if (typeof input === 'string') {
    const trimmed = input.trim()
    if (!trimmed) return {}
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
    } catch {
      // malformed JSON — fall back to empty args instead of double-encoding
    }
  }
  return {}
}

// A delegation result stays in the transcript verbatim so the user can read it,
// but the delegated session's output is untrusted text: replaying it as a user
// turn lets a sub-session "instruct" the source model. The model therefore sees
// a pointer and reads the body with the `delegate_result` tool, where it arrives
// as tool data.
function llmTextFor(message: ChatMessage): string {
  const d = message.delegation
  if (d?.direction !== 'result') return message.text
  return `[delegation ${d.id}] sub-session "${d.peerName}" finished. ` +
    `Read the result with delegate_result({ id: "${d.id}" }).`
}

// Non-image attachments are not inlined (providers disagree on PDF/Office
// support and the bytes would bloat every replay); the model gets their paths
// and opens them with its own tools.
export function withAttachedFiles(text: string, attachments?: ImageAttachment[]): string {
  const files = (attachments ?? []).filter(a => !a.dataUrl && a.path)
  if (files.length === 0) return text
  const list = files.map(f => `- ${f.path} (${f.mimeType || 'unknown type'}, ${f.size} bytes)`).join('\n')
  const note = '<attached-files>\nThe user attached these files. Open them with your tools as needed ' +
    '(`office` for .docx/.xlsx/.pptx, `read` for text files, `bash` for anything else such as PDF):\n' +
    `${list}\n</attached-files>`
  return text.trim() ? `${text}\n\n${note}` : note
}

export function toLlmMessages(items: TranscriptItem[], opts?: ToLlmOptions): ModelMessage[] {
  const result: ModelMessage[] = []
  if (opts?.turnContext) result.push({ role: 'user', content: opts.turnContext })
  let pendingAssistant: { text: string; calls: ToolCallData[]; reasoning?: string } | null = null
  let pendingResults: ModelMessage[] = []

  const flush = () => {
    if (pendingAssistant) {
      const content: AssistantPart[] = []
      // DeepSeek and other reasoning models require echoing back reasoning_content
      // in subsequent requests — and it must precede the text/tool-call parts, in
      // the order the model produced it (think first, then answer/act). A dropped
      // reasoning block makes the provider reject the replayed turn with
      // "reasoning_content in the thinking mode must be passed back to the API".
      if (pendingAssistant.reasoning) {
        content.push({ type: 'reasoning', text: pendingAssistant.reasoning })
      }
      if (pendingAssistant.text) content.push({ type: 'text', text: pendingAssistant.text })
      for (const call of pendingAssistant.calls) {
        content.push({
          type: 'tool-call',
          toolCallId: call.id,
          toolName: call.tool,
          input: normalizeToolInput(call.input)
        })
      }
      // The SDK omits reasoning_content when there is no reasoning part; DeepSeek
      // then rejects reasoning-less assistant messages (e.g. a background-shell
      // exit notice) — send the field explicitly as an empty string.
      const emptyReasoning = opts?.echoAllReasoning && !pendingAssistant.reasoning
      result.push(emptyReasoning
        ? { role: 'assistant', content, providerOptions: { openaiCompatible: { reasoning_content: '' } } }
        : { role: 'assistant', content })
      pendingAssistant = null
    }
    result.push(...pendingResults)
    pendingResults = []
  }

  const maxOutput = opts?.toolOutputMaxChars
  const truncate = opts?.truncate
  const fullFrom = recentTurnStart(items, opts?.keepFullTurns ?? 0)

  // Reasoning is echoed only inside the current tool loop (after the last user
  // message), matching DeepSeek/Anthropic semantics. Replaying every past
  // turn's reasoning bloats context and primes the model to repeat itself.
  let lastUserIndex = -1
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]
    if (it.kind === 'message' && it.message.role === 'user') { lastUserIndex = i; break }
  }

  for (let index = 0; index < items.length; index++) {
    const item = items[index]
    if (item.kind === 'message') {
      flush()
      if (item.message.role === 'user') {
        const images = (item.message.images ?? []).filter(img => Boolean(img.dataUrl))
        const text = withAttachedFiles(llmTextFor(item.message), item.message.images)
        const hasText = text.trim().length > 0
        if (images.length === 0) {
          result.push({ role: 'user', content: text })
        } else {
          const parts: Array<{ type: 'text'; text: string } | { type: 'image'; image: string }> = []
          if (hasText) {
            parts.push({ type: 'text', text })
          }
          for (const img of images) {
            parts.push({ type: 'image', image: img.dataUrl })
          }
          result.push({
            role: 'user',
            content: parts
          })
        }
      } else {
        pendingAssistant = { text: item.message.text, calls: [], reasoning: opts?.echoAllReasoning || index > lastUserIndex ? item.message.reasoning : undefined }
      }
    } else if (item.kind === 'tool') {
      // A tool item must follow the assistant message that made the call. An
      // orphan tool item (e.g. an aborted tool appended after the next turn's
      // user message) would serialize as a "tool" message with no preceding
      // assistant tool_calls, which providers reject with a 400 — drop it so
      // the conversation stays replayable.
      if (!pendingAssistant) continue
      pendingAssistant.calls.push(item.tool)
      let value = item.tool.output ?? 'ok'
      if (maxOutput !== undefined && index < fullFrom) value = truncateToolOutput(value, maxOutput)
      if (truncate) value = truncate(item.tool.id, value)
      const error = item.tool.error
      const output: { type: 'text'; value: string } | { type: 'error-text'; value: string } =
        error
          ? { type: 'error-text', value: item.tool.output && value ? `${value}\n\nERROR: ${error}` : error }
          : { type: 'text', value }
      pendingResults.push({
        role: 'tool',
        content: [{
          type: 'tool-result',
          toolCallId: item.tool.id,
          toolName: item.tool.tool,
          output
        }]
      })
    }
    // A persisted error item is UI state, not conversation: the model must
    // never see it, so it is skipped entirely.
  }
  flush()
  return result
}

export function toToolDefinition(def: ToolDefinition): Tool {
  // No execute: the SDK only reports calls; SessionRunner runs them.
  return {
    description: def.description,
    inputSchema: toInputSchema(def.schema)
  }
}

function toInputSchema(schema: ToolSchema): FlexibleSchema<any> {
  if (typeof schema.parse === 'function') return schema as FlexibleSchema<any>
  return jsonSchema(schema as Record<string, unknown>)
}
