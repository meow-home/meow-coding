import type { FlexibleSchema, ModelMessage, Tool } from 'ai'
import { jsonSchema, tool } from 'ai'
import type { ChatMessage, ChatTranscriptItem, ImageAttachment, ToolCallData } from '../../shared/types'
import type { ToolDefinition, ToolSchema } from './tools/types'

export type TranscriptItem = ChatTranscriptItem

type AssistantPart = { type: 'text'; text: string } | { type: 'tool-call'; toolCallId: string; toolName: string; input: unknown } | { type: 'reasoning'; text: string }

export interface ToLlmOptions {
  truncate?: (toolId: string, text: string) => string
  /**
   * Replay the reasoning of every assistant message, not only the current tool
   * loop, and send an empty `reasoning_content` for messages that have none.
   * DeepSeek thinking mode requires this for any request that carries tools.
   */
  echoAllReasoning?: boolean
  /** How images returned by tools reach the model. Absent: as a text note. */
  images?: ToolImageOptions
}

/**
 * `tool-result`: inside the result. `user-message`: in one user message after
 * the results, for APIs whose tool messages hold text only. `none`: the model
 * cannot read images, so it gets a note.
 */
export type ToolImageForm = 'tool-result' | 'user-message' | 'none'

export interface ToolImageOptions {
  form: ToolImageForm
  /** Base64 content of a stored image, or null when the file is gone. */
  load: (path: string) => string | null
}

type ToolOutput =
  | { type: 'text'; value: string }
  | { type: 'error-text'; value: string }
  | { type: 'content'; value: Array<{ type: 'text'; text: string } | { type: 'image-data'; data: string; mediaType: string }> }

const IMAGE_DROPPED_NOTE = '[An older image was removed to save context. Run the tool again if you still need it.]'
const IMAGE_MISSING_NOTE = '[An image from this result is no longer available.]'
const IMAGE_UNSUPPORTED_NOTE = '[This result has an image, but the current model does not accept images.]'

interface LoadedImage { data: string; mimeType: string }

function resolveImages(call: ToolCallData, opts?: ToolImageOptions): { loaded: LoadedImage[]; notes: string[] } {
  const loaded: LoadedImage[] = []
  const notes = new Set<string>()
  for (const image of call.images ?? []) {
    if (image.dropped) {
      notes.add(IMAGE_DROPPED_NOTE)
    } else if (!opts || opts.form === 'none') {
      notes.add(IMAGE_UNSUPPORTED_NOTE)
    } else {
      const data = opts.load(image.path)
      if (data === null) notes.add(IMAGE_MISSING_NOTE)
      else loaded.push({ data, mimeType: image.mimeType })
    }
  }
  return { loaded, notes: [...notes] }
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
  let pendingAssistant: { text: string; calls: ToolCallData[]; reasoning?: string } | null = null
  let pendingResults: ModelMessage[] = []
  let pendingImages: Array<{ type: 'text'; text: string } | { type: 'image'; image: string }> = []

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
    // Only after every result of the step: a user message between two results
    // leaves the later calls unanswered and the provider rejects the request.
    if (pendingImages.length > 0) result.push({ role: 'user', content: pendingImages })
    pendingResults = []
    pendingImages = []
  }

  const truncate = opts?.truncate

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
        const note = item.message.context?.note ?? ''
        const content = note ? (text.trim() ? `${note}\n\n${text}` : note) : text
        const hasText = content.trim().length > 0
        if (images.length === 0) {
          result.push({ role: 'user', content })
        } else {
          const parts: Array<{ type: 'text'; text: string } | { type: 'image'; image: string }> = []
          if (hasText) {
            parts.push({ type: 'text', text: content })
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
      if (truncate) value = truncate(item.tool.id, value)
      const error = item.tool.error
      const { loaded, notes } = error ? { loaded: [], notes: [] } : resolveImages(item.tool, opts?.images)
      if (notes.length > 0) value = `${value}\n${notes.join('\n')}`
      let output: ToolOutput = error
        ? { type: 'error-text', value: item.tool.output && value ? `${value}\n\nERROR: ${error}` : error }
        : { type: 'text', value }
      if (loaded.length > 0 && opts?.images?.form === 'tool-result') {
        // Exactly one text part: for models before Gemini 3 the Google SDK turns
        // each one into its own function response with the same id.
        output = {
          type: 'content',
          value: [
            { type: 'text', text: value },
            ...loaded.map(img => ({ type: 'image-data' as const, data: img.data, mediaType: img.mimeType }))
          ]
        }
      } else if (loaded.length > 0) {
        pendingImages.push({ type: 'text', text: `Image returned by the ${item.tool.tool} tool (call ${item.tool.id}):` })
        for (const img of loaded) pendingImages.push({ type: 'image', image: `data:${img.mimeType};base64,${img.data}` })
      }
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
