import { t } from '../i18n'
import type {
  AgentConfig, ChatErrorItem, ChatEvent, ChatMessage, ChatTranscriptItem, ImageAttachment, PendingPromptInfo, QueuedMessage, TodoItem, ToolCallData
} from '../../shared/types'
import {
  MAX_TEXT, MAX_TOOL_CHARS,
  type RemoteEvent, type RemoteImage, type RemoteItem, type RemoteMessage, type RemotePrompt, type RemoteQueued, type RemoteSession,
  type RemoteTodo, type RemoteToolCall, type RemoteTranscript
} from '../../shared/remote-protocol'

/**
 * Everything that leaves this computer is built here, field by field, so a field
 * added to an internal type is not sent until someone adds it below.
 */

export const MAX_QUEUED_CHARS = 30_000
export const MAX_PAGE_BYTES = 900 * 1024
const MAX_CALL_BYTES = 256 * 1024
const REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>\s*/g

export const byteLength = (value: unknown): number => Buffer.byteLength(JSON.stringify(value) ?? '')

export function cut(text: string, max: number): string {
  if (text.length <= max) return text
  const last = text.charCodeAt(max - 1)
  const end = last >= 0xd800 && last <= 0xdbff ? max - 1 : max
  return `${text.slice(0, end)}… [cut, ${text.length - end} more characters]`
}

const clean = (text: string): string => text.replace(REMINDER, '')
const baseName = (file: string): string => file.split(/[\\/]/).filter(Boolean).pop() ?? ''

function cutDeep(value: unknown, max: number): unknown {
  if (typeof value === 'string') return cut(value, max)
  if (Array.isArray(value)) return value.map(v => cutDeep(v, max))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cutDeep(v, max)]))
  return value
}

/** Builds with full strings first, then with ever shorter ones until the result fits. */
function shrink<T>(build: (max: number) => T, max: number, bytes: number, last: () => T): T {
  for (let limit = max; limit >= 100; limit = Math.floor(limit / 4)) {
    const built = build(limit)
    if (byteLength(built) <= bytes) return built
  }
  return last()
}

const fromAttachment = (i: ImageAttachment): RemoteImage => ({ name: cut(i.name, 200), mimeType: i.mimeType, size: i.size })

export function toRemoteCall(call: ToolCallData, bytes = MAX_CALL_BYTES): RemoteToolCall {
  const build = (max: number): RemoteToolCall => ({
    id: call.id,
    tool: call.tool,
    input: cutDeep(call.input ?? {}, max) as Record<string, unknown>,
    ...(call.output === undefined ? {} : { output: cut(clean(call.output), max) }),
    ...(call.error === undefined ? {} : { error: cut(clean(call.error), max) }),
    permission: call.permission,
    ...(call.images?.length ? { images: call.images.map(i => ({ name: baseName(i.path), mimeType: i.mimeType })) } : {})
  })
  return shrink(build, MAX_TOOL_CHARS, bytes, () => ({ id: call.id, tool: call.tool, input: {}, permission: call.permission }))
}

function messageText(m: ChatMessage): string {
  if (m.notice) {
    const status = m.notice.exitCode === null ? t('stopped') : t('code {code}', { code: m.notice.exitCode })
    return `${t('[meow] Background task finished')}: ${m.notice.command} (${status})`
  }
  return m.displayText ?? clean(m.text)
}

export function toRemoteMessage(m: ChatMessage, bytes = MAX_PAGE_BYTES): RemoteMessage {
  const base = { id: m.id, role: m.role, createdAt: m.createdAt, ...(m.via === 'remote' ? { via: m.via } : {}) }
  const build = (max: number): RemoteMessage => ({
    ...base,
    text: cut(clean(messageText(m)), max),
    ...(m.reasoning ? { reasoning: cut(m.reasoning, max) } : {}),
    ...(m.images?.length ? { images: m.images.map(fromAttachment) } : {})
  })
  return shrink(build, MAX_TEXT, bytes, () => ({ ...base, text: '' }))
}

const toRemoteError = (e: ChatErrorItem): RemoteItem => ({ kind: 'error', id: e.id, message: cut(e.message, 4000) })

export function toRemoteItem(item: ChatTranscriptItem, bytes = MAX_PAGE_BYTES): RemoteItem {
  if (item.kind === 'message') return { kind: 'message', message: toRemoteMessage(item.message, bytes) }
  if (item.kind === 'tool') return { kind: 'tool', tool: toRemoteCall(item.tool, Math.min(bytes, MAX_CALL_BYTES)) }
  return toRemoteError(item.error)
}

/** Keeps the newest items that fit. `hasMore` then lets the page ask for the rest. */
export function fitTranscript(items: ChatTranscriptItem[], hasMore: boolean, bytes = MAX_PAGE_BYTES): RemoteTranscript {
  const kept: RemoteItem[] = []
  let left = bytes
  for (let i = items.length - 1; i >= 0; i--) {
    let item = toRemoteItem(items[i])
    let size = byteLength(item) + 1
    if (size > left) {
      if (kept.length > 0) return { items: kept, hasMore: true }
      item = toRemoteItem(items[i], left)
      size = byteLength(item) + 1
    }
    kept.unshift(item)
    left -= size
  }
  return { items: kept, hasMore }
}

/** Computer use is approved at the computer, so the web learns only that something waits there. */
export function toRemotePrompt(p: PendingPromptInfo): RemotePrompt {
  if (p.kind === 'computer-access') return { promptId: p.promptId, kind: p.kind }
  return {
    promptId: p.promptId,
    kind: p.kind,
    ...(p.call ? { call: toRemoteCall(p.call) } : {}),
    ...(p.question === undefined ? {} : { question: cut(p.question, MAX_TOOL_CHARS) }),
    ...(p.options ? {
      options: p.options.map(o => ({ label: o.label, ...(o.description === undefined ? {} : { description: cut(o.description, 2000) }) }))
    } : {}),
    ...(p.multiple === undefined ? {} : { multiple: p.multiple }),
    ...(p.custom === undefined ? {} : { custom: p.custom }),
    ...(p.submitLabel === undefined ? {} : { submitLabel: p.submitLabel }),
    ...(p.skipLabel === undefined ? {} : { skipLabel: p.skipLabel }),
    ...(p.customLabel === undefined ? {} : { customLabel: p.customLabel })
  }
}

export const queuedText = (q: QueuedMessage): string => q.displayText ?? clean(q.text)
export const toRemoteQueue = (queue: QueuedMessage[]): RemoteQueued[] =>
  queue.map(q => ({ id: q.id, text: cut(queuedText(q), MAX_QUEUED_CHARS) }))

export const toRemoteTodos = (todos: TodoItem[]): RemoteTodo[] =>
  todos.map(todo => ({ content: cut(todo.content, 2000), status: todo.status }))

export function toRemoteSession(agent: AgentConfig, status: RemoteSession['status'], updatedAt: number): RemoteSession {
  return {
    id: agent.id,
    name: agent.name.slice(0, 200),
    project: baseName(agent.cwd).slice(0, 200),
    model: agent.model?.slice(0, 200) ?? null,
    mode: agent.mode ?? 'build',
    status,
    updatedAt
  }
}

/**
 * `null`: not for the web. `'resync'`: something shown was taken back, which v1 has
 * no event for, so the page loads the state again.
 */
export function toRemoteEvent(e: ChatEvent): RemoteEvent | 'resync' | null {
  switch (e.type) {
    case 'text-delta':
    case 'reasoning-delta': return { type: e.type, delta: e.delta }
    case 'turn-started':
    case 'step-start':
    case 'compacted': return { type: e.type }
    case 'tool-start':
    case 'tool-result': return { type: e.type, call: toRemoteCall(e.call) }
    case 'prompt-request': return { type: e.type, ...toRemotePrompt(e) }
    case 'prompt-resolved': return { type: e.type, promptId: e.promptId }
    case 'user-message':
    case 'message-appended': return { type: e.type, message: toRemoteMessage(e.message) }
    case 'message-removed': return { type: e.type, messageId: e.messageId }
    case 'queue-updated': return { type: e.type, queue: toRemoteQueue(e.queue) }
    case 'todo-updated': return { type: e.type, todos: toRemoteTodos(e.todos) }
    case 'notice': return { type: e.type, text: cut(e.text, 4000) }
    case 'error': return { type: e.type, message: cut(e.message, 4000), ...(e.errorId ? { errorId: e.errorId } : {}) }
    case 'error-removed': return { type: e.type, errorId: e.errorId }
    case 'done': return { type: e.type, reason: e.reason }
    case 'step-discarded':
    case 'session-created': return 'resync'
    case 'usage':
    case 'retry':
    case 'compaction-start':
    case 'compaction-failed':
    case 'assistant-stored':
    case 'subagent-event': return null
    default: return unmapped(e)
  }
}

/** A new `ChatEvent` type does not compile until someone decides above whether it may be sent. */
function unmapped(_: never): null {
  return null
}
