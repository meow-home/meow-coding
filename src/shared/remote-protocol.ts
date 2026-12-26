export const REMOTE_PROTOCOL_VERSION = 1
export const REMOTE_WS_PATH = '/ws/desktop'
export const DESKTOP_TOKEN_PREFIX = 'meow_desk_'
export const MAX_FRAME_BYTES = 1024 * 1024
export const MAX_TEXT = 100_000
export const MAX_TOOL_CHARS = 32 * 1024
export const MAX_SESSIONS = 100
export const MAX_PAGE = 200
export const CLOSE = { unauthorized: 4401, protocol: 4406, replaced: 4409 } as const

export interface RemoteSession {
  id: string; name: string; project: string; model: string | null
  mode: 'build' | 'plan'; status: 'idle' | 'running' | 'waiting'; updatedAt: number
}
export interface RemoteImage { name: string; mimeType: string; size?: number }
/** Answer to `session.image`: `data` is base64 and fits a frame. */
export interface RemoteImageData { mimeType: string; data: string }
/** Which picture: number `index` of a message or tool call, or one a reply shows, named by its source exactly as written. */
export type RemoteImageRef = { itemId: string; index: number } | { src: string }
export interface RemoteMessage {
  id: string; role: 'user' | 'assistant'; text: string; reasoning?: string
  images?: RemoteImage[]; via?: 'remote'; createdAt: number
}
export interface RemoteToolCall {
  id: string; tool: string; input: Record<string, unknown>; output?: string; error?: string
  permission: 'pending' | 'allowed' | 'denied'; images?: RemoteImage[]; diff?: string
}
export type RemoteItem =
  | { kind: 'message'; message: RemoteMessage }
  | { kind: 'tool'; tool: RemoteToolCall }
  | { kind: 'error'; id: string; message: string }
export interface RemotePrompt {
  promptId: string; kind: 'permission' | 'question' | 'computer-access'; call?: RemoteToolCall
  question?: string; options?: { label: string; description?: string }[]; multiple?: boolean; custom?: boolean
  submitLabel?: string; skipLabel?: string; customLabel?: string
}
export interface RemoteQueued { id: string; text: string }
export interface RemoteTodo { content: string; status: 'pending' | 'in_progress' | 'completed' | 'cancelled' }
export interface RemoteTranscript { items: RemoteItem[]; hasMore: boolean }
export interface RemoteSessionState {
  session: RemoteSession; seq: number; transcript: RemoteTranscript
  pendingPrompt: RemotePrompt | null; queue: RemoteQueued[]; todos: RemoteTodo[]
}
export type RemoteEvent =
  | { type: 'text-delta' | 'reasoning-delta'; delta: string }
  | { type: 'turn-started' | 'step-start' | 'compacted' }
  | { type: 'tool-start' | 'tool-result'; call: RemoteToolCall }
  | ({ type: 'prompt-request' } & RemotePrompt)
  | { type: 'prompt-resolved'; promptId: string }
  | { type: 'user-message' | 'message-appended'; message: RemoteMessage }
  | { type: 'message-removed'; messageId: string }
  | { type: 'queue-updated'; queue: RemoteQueued[] }
  | { type: 'todo-updated'; todos: RemoteTodo[] }
  | { type: 'notice'; text: string }
  | { type: 'error'; message: string; errorId?: string }
  | { type: 'error-removed'; errorId: string }
  | { type: 'done'; reason: string }
export type RemoteMethod =
  | 'session.open' | 'session.transcript' | 'session.send' | 'session.stop' | 'session.respond'
  | 'session.queue.remove' | 'session.queue.edit' | 'session.queue.sendNow' | 'session.image'
export type RemoteErrorCode = 'NOT_SHARED' | 'BAD_REQUEST' | 'PROMPT_GONE' | 'LOCAL_ONLY' | 'BUSY' | 'INTERNAL'
export type DesktopFrame =
  | { t: 'hello'; protocol: number; appVersion: string; deviceName: string; platform: string }
  | { t: 'sessions'; items: RemoteSession[] }
  | { t: 'res'; id: string; result: unknown }
  | { t: 'res'; id: string; error: { code: RemoteErrorCode; message: string } }
  | { t: 'event'; sessionId: string; seq: number; event: RemoteEvent }
  | { t: 'resync'; sessionId: string }
export type ServerFrame =
  | { t: 'welcome'; deviceId: string; account: { name: string; email: string } }
  | { t: 'watch'; sessions: { id: string; screens: number }[] }
  | { t: 'req'; id: string; method: RemoteMethod; sessionId: string; params: unknown }

export const MAX_IMAGE_SRC = 4096
export interface TextImage { start: number; end: number; alt: string; src: string }
const IMAGE_SYNTAX = /!\[([^\]]*)\]\(\s*(?:<([^>\n]+)>|([^)\s]+))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)|<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>/gi

/** The pictures a reply shows, outside of code. Both sides use this, so the page asks for exactly what the computer finds. */
export function textImages(text: string): TextImage[] {
  const found: TextImage[] = []
  let fence = ''
  let at = 0
  for (const line of text.split('\n')) {
    const mark = /^\s*(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence) {
      if (mark && mark[1].startsWith(fence) && !mark[2].trim()) fence = ''
    } else if (mark) fence = mark[1]
    else {
      for (const m of line.matchAll(IMAGE_SYNTAX)) {
        const inCode = line.slice(0, m.index).split('`').length % 2 === 0
        const src = (m[2] ?? m[3] ?? m[4] ?? m[5] ?? m[6] ?? '').trim()
        if (!inCode && src && src.length <= MAX_IMAGE_SRC) found.push({ start: at + m.index, end: at + m.index + m[0].length, alt: m[1] ?? '', src })
      }
    }
    at += line.length + 1
  }
  return found
}
