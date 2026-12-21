import { randomUUID } from 'node:crypto'
import type { ChatErrorItem, ChatMessage, ChatTranscriptItem, ChatTurnContext, SessionSummary, TodoItem, ToolCallData, TranscriptWindow, TranscriptWindowOpts, UsageSummary } from '../../shared/types'
import { SessionFileStore } from './session-file-store'

export const DEFAULT_SESSION_TITLE = 'New session'

export interface StoredSession {
  id: string
  agentId: string
  projectPath: string
  title: string
  items: ChatTranscriptItem[]
  todos: TodoItem[]
  usage: UsageSummary
  createdAt: number
  updatedAt: number
}

export type { SessionSummary }

/** Stable id of a transcript item, whatever its kind. */
export function itemId(item: ChatTranscriptItem): string {
  if (item.kind === 'message') return item.message.id
  if (item.kind === 'tool') return item.tool.id
  return item.error.id
}

export function titleFrom(text: string): string {
  const cleanText = text
    .replace(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g, '')
    .replace(/!\[.*?\]\(.*?\)/g, '')
    .trim()

  const line = cleanText.split('\n').find(l => l.trim().length > 0)
  let t = (line ?? '').trim().replace(/\s+/g, ' ')
  if (t.length > 60) t = t.slice(0, 59) + '…'
  return t || DEFAULT_SESSION_TITLE
}

export class SessionStore {
  private lastUpdatedAt = 0
  constructor(private store: SessionFileStore) {}

  flush(): void { this.store.flush() }

  private nextUpdatedAt(): number {
    const now = Date.now()
    if (now > this.lastUpdatedAt) this.lastUpdatedAt = now
    else this.lastUpdatedAt += 1
    return this.lastUpdatedAt
  }

  private toSummary(e: { id: string; agentId: string; title: string; messageCount: number; createdAt: number; updatedAt: number }): SessionSummary {
    return { id: e.id, agentId: e.agentId, title: e.title, messageCount: e.messageCount, createdAt: e.createdAt, updatedAt: e.updatedAt }
  }

  list(agentId: string): SessionSummary[] {
    return this.store.list()
      .filter(e => e.agentId === agentId)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map(e => this.toSummary(e))
  }

  // Summary-only StoredSessions (empty items/todos) for getStats, which reads
  // id/title/agentId/usage only.
  listAll(): StoredSession[] {
    return this.store.list().map(e => ({
      id: e.id, agentId: e.agentId, projectPath: e.projectPath, title: e.title,
      items: [], todos: [], usage: e.usage, createdAt: e.createdAt, updatedAt: e.updatedAt
    }))
  }

  get(id: string): StoredSession | null { return this.store.get(id) }

  latest(agentId: string): StoredSession | null {
    const entry = this.store.list()
      .filter(e => e.agentId === agentId)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0]
    return entry ? this.store.get(entry.id) : null
  }

  /** Returns the session with the given id, creating it if absent. Used so a
   *  delegated turn can target a concrete session that may not exist yet. */
  ensure(id: string, agentId: string, projectPath: string): StoredSession {
    const existing = this.get(id)
    if (existing) return existing
    const session: StoredSession = {
      id,
      agentId,
      projectPath,
      title: DEFAULT_SESSION_TITLE,
      items: [],
      todos: [],
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
      createdAt: Date.now(),
      updatedAt: this.nextUpdatedAt()
    }
    this.store.create(session)
    return session
  }

  create(agentId: string, projectPath: string): StoredSession {
    const session: StoredSession = {
      id: randomUUID(), agentId, projectPath, title: DEFAULT_SESSION_TITLE,
      items: [], todos: [], usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
      createdAt: Date.now(), updatedAt: this.nextUpdatedAt()
    }
    this.store.create(session)
    return session
  }

  transcript(id: string): ChatTranscriptItem[] { return this.store.get(id)?.items ?? [] }

  transcriptWindow(id: string, opts?: TranscriptWindowOpts): TranscriptWindow {
    const items = this.store.get(id)?.items ?? []
    const limit = Math.max(1, opts?.limit ?? 50)
    if (!opts?.beforeId) return { items: items.slice(-limit), hasMore: items.length > limit }
    const index = items.findIndex(it => itemId(it) === opts.beforeId)
    if (index < 0) return { items: items.slice(-limit), hasMore: items.length > limit }
    const start = Math.max(0, index - limit + 1)
    return { items: items.slice(start, index + 1), hasMore: start > 0 }
  }

  todos(id: string): TodoItem[] { return this.store.get(id)?.todos ?? [] }

  setTodos(id: string, todos: TodoItem[]): void {
    const s = this.store.get(id); if (!s) return
    s.todos = todos
    s.updatedAt = this.nextUpdatedAt()
    this.store.append(id, [{ type: 'todos', ts: s.updatedAt, todos }])
    this.store.reindex(s)
  }

  replaceItems(id: string, items: ChatTranscriptItem[]): void {
    const s = this.store.get(id); if (!s) return
    s.items = items
    s.updatedAt = this.nextUpdatedAt()
    this.store.rewrite(s)
  }

  /** Stores the turn context on one message (replacing it with a copy) and rewrites the session file. */
  setMessageContext(id: string, messageId: string, context: ChatTurnContext): void {
    const s = this.store.get(id); if (!s) return
    const index = s.items.findIndex(it => it.kind === 'message' && it.message.id === messageId)
    const item = index >= 0 ? s.items[index] : undefined
    if (!item || item.kind !== 'message') return
    s.items = s.items.map((it, i) => (i === index ? { ...item, message: { ...item.message, context } } : it))
    s.updatedAt = this.nextUpdatedAt()
    this.store.rewrite(s)
  }

  removeMessage(id: string, messageId: string): void {
    const s = this.store.get(id); if (!s) return
    const after = s.items.filter(it => !(it.kind === 'message' && it.message.id === messageId))
    if (after.length === s.items.length) return
    s.items = after
    s.updatedAt = this.nextUpdatedAt()
    this.store.rewrite(s)
  }

  truncateFromLastUser(id: string): ChatTranscriptItem[] {
    const s = this.store.get(id); if (!s) return []
    let cut = -1
    for (let i = s.items.length - 1; i >= 0; i--) {
      const item = s.items[i]
      if (item.kind === 'message' && item.message.role === 'user') { cut = i; break }
    }
    if (cut < 0) return []
    const removed = s.items.splice(cut)
    s.updatedAt = this.nextUpdatedAt()
    this.store.rewrite(s)
    return removed
  }

  appendMessage(id: string, message: ChatMessage): void {
    const s = this.store.get(id); if (!s) return
    s.items.push({ kind: 'message', message })
    const records: import('./session-records').SessionRecord[] =
      [{ type: 'message', uuid: randomUUID(), parentUuid: null, ts: message.createdAt, message }]
    if (s.title === DEFAULT_SESSION_TITLE && message.role === 'user') {
      const derived = titleFrom(message.displayText ?? message.text)
      if (derived !== DEFAULT_SESSION_TITLE) {
        s.title = derived
        records.push({ type: 'title', ts: this.nextUpdatedAt(), title: derived })
      }
    }
    s.updatedAt = this.nextUpdatedAt()
    this.store.append(id, records)
    this.store.reindex(s)
  }

  /** True when a message with the given id already exists in the session. */
  hasMessage(id: string, messageId: string): boolean {
    const session = this.get(id)
    if (!session) return false
    return session.items.some(
      it => it.kind === 'message' && it.message.id === messageId
    )
  }

  /**
   * Appends a message only when that id is absent, returning whether it was
   * written. Used for deterministic delegation/recovery payloads so a redelivery
   * never duplicates a transcript item.
   */
  appendMessageIfMissing(id: string, message: ChatMessage): Promise<boolean> {
    if (this.hasMessage(id, message.id)) return Promise.resolve(false)
    this.appendMessage(id, message)
    return Promise.resolve(true)
  }

  appendTool(id: string, tool: ToolCallData): void {
    const s = this.store.get(id); if (!s) return
    s.items.push({ kind: 'tool', tool })
    s.updatedAt = this.nextUpdatedAt()
    this.store.append(id, [{ type: 'tool', uuid: randomUUID(), parentUuid: null, ts: s.updatedAt, tool }])
    this.store.reindex(s)
  }

  /** Persists a failed turn's error so the feed keeps its card across a reload. */
  appendError(id: string, error: ChatErrorItem): void {
    const s = this.store.get(id); if (!s) return
    s.items.push({ kind: 'error', error })
    s.updatedAt = this.nextUpdatedAt()
    this.store.append(id, [{ type: 'error', uuid: randomUUID(), parentUuid: null, ts: error.createdAt, error }])
    this.store.reindex(s)
  }

  /** Drops a persisted error item (its turn was retried). False when absent. */
  removeError(id: string, errorId: string): boolean {
    const s = this.store.get(id); if (!s) return false
    const next = s.items.filter(it => !(it.kind === 'error' && it.error.id === errorId))
    if (next.length === s.items.length) return false
    s.items = next
    s.updatedAt = this.nextUpdatedAt()
    this.store.rewrite(s)
    return true
  }

  setTitle(id: string, title: string): void {
    const s = this.store.get(id); if (!s) return
    s.title = title
    s.updatedAt = this.nextUpdatedAt()
    this.store.append(id, [{ type: 'title', ts: s.updatedAt, title }])
    this.store.reindex(s)
  }

  touch(id: string): void {
    const s = this.store.get(id); if (!s) return
    s.updatedAt = this.nextUpdatedAt()
    this.store.reindex(s)
  }

  getUsage(id: string): UsageSummary {
    return this.store.get(id)?.usage ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 }
  }

  addUsage(id: string, usage: UsageSummary): void {
    const s = this.store.get(id); if (!s) return
    s.usage = {
      input: s.usage.input + usage.input, output: s.usage.output + usage.output,
      cacheRead: s.usage.cacheRead + usage.cacheRead, cacheWrite: s.usage.cacheWrite + usage.cacheWrite,
      cost: s.usage.cost + usage.cost
    }
    s.updatedAt = this.nextUpdatedAt()
    this.store.append(id, [{ type: 'usage', ts: s.updatedAt, usage: s.usage }])
    this.store.reindex(s)
  }

  delete(id: string): void { this.store.remove(id) }

  deleteForAgent(agentId: string): void {
    for (const e of this.store.list()) if (e.agentId === agentId) this.store.remove(e.id)
  }
}
