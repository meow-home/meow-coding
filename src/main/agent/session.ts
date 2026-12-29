import { randomUUID } from 'node:crypto'
import type { ChatErrorItem, ChatMessage, ChatTranscriptItem, ChatTurnContext, SessionSummary, TodoItem, ToolCallData, TranscriptWindow, TranscriptWindowOpts, UsageSummary } from '../../shared/types'
import type { SessionDbStore, SessionRow } from './session-db-store'
import { withImagesDropped } from './image-pruning'
import { itemId } from '../../shared/history'
import { forkHistory } from './session-fork'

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

export interface ForkOptions {
  /** The last message to copy; the whole session when absent. */
  throughMessageId?: string
  /** Adapts an item to the new session (e.g. files stored per session). */
  mapItem?: (item: ChatTranscriptItem, newSessionId: string) => ChatTranscriptItem
}

export type { SessionSummary }

export { itemId }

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
  private lastUpdatedAt: number | null = null
  constructor(private store: SessionDbStore) {}

  private nextUpdatedAt(): number {
    // Starts from the stored maximum, so a clock set back cannot reorder sessions.
    const last = this.lastUpdatedAt ?? this.store.maxUpdatedAt()
    this.lastUpdatedAt = Math.max(Date.now(), last + 1)
    return this.lastUpdatedAt
  }

  private toSummary(e: SessionRow): SessionSummary {
    return { id: e.id, agentId: e.agentId, title: e.title, messageCount: e.messageCount, createdAt: e.createdAt, updatedAt: e.updatedAt }
  }

  list(agentId: string): SessionSummary[] {
    return this.store.listForAgent(agentId).map(e => this.toSummary(e))
  }

  // Summary-only StoredSessions (empty items/todos) for getStats, which reads
  // id/title/agentId/usage only.
  listAll(): StoredSession[] {
    return this.store.list().map(({ messageCount: _count, ...e }) => ({ ...e, items: [], todos: [] }))
  }

  get(id: string): StoredSession | null { return this.store.get(id) }

  has(id: string): boolean { return this.store.has(id) }

  /** The session's summary, without loading its transcript. */
  summary(id: string): SessionSummary | null {
    const row = this.store.row(id)
    return row ? this.toSummary(row) : null
  }

  latestId(agentId: string): string | null { return this.store.latestId(agentId) }

  latest(agentId: string): StoredSession | null {
    const id = this.latestId(agentId)
    return id ? this.store.get(id) : null
  }

  /** Returns the session with the given id, creating it if absent. Used so a
   *  delegated turn can target a concrete session that may not exist yet. */
  ensure(id: string, agentId: string, projectPath: string): StoredSession {
    return this.get(id) ?? this.insert(id, agentId, projectPath)
  }

  create(agentId: string, projectPath: string): StoredSession {
    return this.insert(randomUUID(), agentId, projectPath)
  }

  /**
   * Copies a session to another agent, whole or up to and including one message. The copy starts
   * with no usage: those tokens were billed to the source. Null when the source or message is gone.
   */
  fork(id: string, agentId: string, opts: ForkOptions = {}): StoredSession | null {
    const source = this.get(id); if (!source) return null
    const history = forkHistory(this.store.archived(id), source.items, opts.throughMessageId)
    if (!history) return null
    const newId = randomUUID()
    const copy = (items: ChatTranscriptItem[]): ChatTranscriptItem[] =>
      items.map(item => opts.mapItem?.(item, newId) ?? item)
    const session: StoredSession = {
      id: newId, agentId, projectPath: source.projectPath, title: source.title,
      items: copy(history.live), todos: history.todos ?? source.todos,
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
      createdAt: Date.now(), updatedAt: this.nextUpdatedAt()
    }
    this.store.create(session, copy(history.archived))
    return session
  }

  private insert(id: string, agentId: string, projectPath: string): StoredSession {
    const session: StoredSession = {
      id, agentId, projectPath, title: DEFAULT_SESSION_TITLE,
      items: [], todos: [], usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
      createdAt: Date.now(), updatedAt: this.nextUpdatedAt()
    }
    this.store.create(session)
    return session
  }

  /**
   * The full conversation as the user reads it, including what compaction took out of the prompt.
   * `get(id).items` holds only the part the model still sees.
   */
  transcript(id: string): ChatTranscriptItem[] { return this.store.window(id, Number.MAX_SAFE_INTEGER - 1).items }

  transcriptWindow(id: string, opts?: TranscriptWindowOpts): TranscriptWindow {
    return this.store.window(id, Math.max(1, Math.trunc(opts?.limit ?? 50)), opts?.beforeId || undefined)
  }

  todos(id: string): TodoItem[] { return this.store.row(id)?.todos ?? [] }

  setTodos(id: string, todos: TodoItem[]): void {
    if (this.store.has(id)) this.store.saveMeta(id, { todos, updatedAt: this.nextUpdatedAt() })
  }

  /** Replaces what the model sees (compaction, truncation); the items taken out move to the archive. */
  replaceItems(id: string, items: ChatTranscriptItem[]): void {
    if (this.store.has(id)) this.store.replaceItems(id, items, { updatedAt: this.nextUpdatedAt() })
  }

  /** Stores the turn context on one message, replacing it with a copy. */
  setMessageContext(id: string, messageId: string, context: ChatTurnContext): void {
    const s = this.store.get(id); if (!s) return
    const index = s.items.findIndex(it => it.kind === 'message' && it.message.id === messageId)
    const item = index >= 0 ? s.items[index] : undefined
    if (!item || item.kind !== 'message') return
    this.store.updateItem(id, index, { ...item, message: { ...item.message, context } }, { updatedAt: this.nextUpdatedAt() })
  }

  /** Marks the images of these tool calls as no longer sent, replacing each call with a copy. */
  markImagesDropped(id: string, toolIds: readonly string[]): void {
    const s = this.store.get(id); if (!s) return
    const ids = new Set(toolIds)
    const updatedAt = this.nextUpdatedAt()
    s.items.forEach((item, index) => {
      if (item.kind !== 'tool' || !item.tool.images || !ids.has(item.tool.id)) return
      this.store.updateItem(id, index, { ...item, tool: withImagesDropped(item.tool) }, { updatedAt })
    })
  }

  removeMessage(id: string, messageId: string): void {
    this.store.removeArchived(id, messageId)
    this.removeWhere(id, it => it.kind === 'message' && it.message.id === messageId)
  }

  private removeWhere(id: string, match: (item: ChatTranscriptItem) => boolean): boolean {
    const s = this.store.get(id); if (!s) return false
    const indexes = s.items.flatMap((it, i) => (match(it) ? [i] : []))
    if (indexes.length === 0) return false
    this.store.deleteItems(id, indexes, { updatedAt: this.nextUpdatedAt() })
    return true
  }

  truncateFromLastUser(id: string): ChatTranscriptItem[] {
    const s = this.store.get(id); if (!s) return []
    let cut = -1
    for (let i = s.items.length - 1; i >= 0; i--) {
      const item = s.items[i]
      if (item.kind === 'message' && item.message.role === 'user') { cut = i; break }
    }
    if (cut < 0) return []
    const removed = s.items.slice(cut)
    this.store.deleteItems(id, removed.map((_, i) => cut + i), { updatedAt: this.nextUpdatedAt() })
    // A turn compacted halfway has its request and older steps in the archive too.
    this.store.cutArchive(id, itemId(removed[0]))
    return removed
  }

  appendMessage(id: string, message: ChatMessage): void {
    const row = this.store.row(id); if (!row) return
    const derived = row.title === DEFAULT_SESSION_TITLE && message.role === 'user'
      ? titleFrom(message.displayText ?? message.text)
      : DEFAULT_SESSION_TITLE
    this.store.appendItem(id, { kind: 'message', message }, {
      updatedAt: this.nextUpdatedAt(),
      ...(derived !== DEFAULT_SESSION_TITLE ? { title: derived } : {})
    })
  }

  /** True when a message with the given id already exists in the session. */
  hasMessage(id: string, messageId: string): boolean {
    const session = this.get(id)
    if (!session) return false
    return session.items.some(
      it => it.kind === 'message' && it.message.id === messageId
    ) || this.store.isArchived(id, messageId)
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
    if (this.store.has(id)) this.store.appendItem(id, { kind: 'tool', tool }, { updatedAt: this.nextUpdatedAt() })
  }

  /** Persists a failed turn's error so the feed keeps its card across a reload. */
  appendError(id: string, error: ChatErrorItem): void {
    if (this.store.has(id)) this.store.appendItem(id, { kind: 'error', error }, { updatedAt: this.nextUpdatedAt() })
  }

  /** Drops a persisted error item (its turn was retried). False when absent. */
  removeError(id: string, errorId: string): boolean {
    const archived = this.store.removeArchived(id, errorId)
    return this.removeWhere(id, it => it.kind === 'error' && it.error.id === errorId) || archived
  }

  setTitle(id: string, title: string): void {
    if (this.store.has(id)) this.store.saveMeta(id, { title, updatedAt: this.nextUpdatedAt() })
  }

  touch(id: string): void {
    if (this.store.has(id)) this.store.saveMeta(id, { updatedAt: this.nextUpdatedAt() })
  }

  getUsage(id: string): UsageSummary {
    return this.store.row(id)?.usage ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 }
  }

  addUsage(id: string, usage: UsageSummary): void {
    const current = this.store.row(id)?.usage; if (!current) return
    this.store.saveMeta(id, {
      usage: {
        input: current.input + usage.input, output: current.output + usage.output,
        cacheRead: current.cacheRead + usage.cacheRead, cacheWrite: current.cacheWrite + usage.cacheWrite,
        cost: current.cost + usage.cost
      },
      updatedAt: this.nextUpdatedAt()
    })
  }

  delete(id: string): void { this.store.remove(id) }

  deleteForAgent(agentId: string): void {
    for (const e of this.store.listForAgent(agentId)) this.store.remove(e.id)
  }
}
