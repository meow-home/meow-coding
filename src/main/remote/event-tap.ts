import type { ChatEvent, ChatTranscriptItem, ToolCallData } from '../../shared/types'
import type { DesktopFrame, RemoteEvent } from '../../shared/remote-protocol'
import { toRemoteEvent } from './wire'

export const DELTA_MERGE_MS = 50
const DRAIN_POLL_MS = 250

/** The step being written: the transcript gets its text only when the step ends. */
interface LiveStep { startedAt: number; text: string; reasoning: string; calls: Map<string, ToolCallData> }

interface Tapped {
  seq: number
  merged: { type: 'text-delta' | 'reasoning-delta'; delta: string } | null
  timer: ReturnType<typeof setTimeout> | null
  /** Events were lost; nothing more is sent until the page is told to load the state again. */
  dropped: boolean
  step: LiveStep | null
}

/** Sends the chat events of watched sessions, in order and numbered. */
export class EventTap {
  private watched = new Map<string, number>()
  private sessions = new Map<string, Tapped>()
  private drain: ReturnType<typeof setInterval> | null = null

  constructor(private deps: {
    isShared(agentId: string): boolean
    /** False when the frame could not be sent now. */
    send(frame: DesktopFrame): boolean
    congested(): boolean
  }) {}

  /** A new connection: pages load the state again, and numbers start over. */
  reset(): void {
    this.setWatched([])
    for (const s of this.sessions.values()) { s.seq = 0; s.dropped = false }
    if (this.drain) clearInterval(this.drain)
    this.drain = null
  }

  setWatched(sessions: { id: string; screens: number }[]): void {
    this.watched = new Map(sessions.filter(s => s.screens > 0).map(s => [s.id, s.screens]))
    for (const [id, s] of this.sessions) if (!this.watched.has(id)) this.discard(s)
  }

  screens(): Record<string, number> {
    return Object.fromEntries([...this.watched].filter(([id]) => this.deps.isShared(id)))
  }

  /** The session is no longer shared: forget everything about it. */
  forget(agentId: string): void {
    const s = this.sessions.get(agentId)
    if (s) this.discard(s)
    this.sessions.delete(agentId)
  }

  push(e: ChatEvent): void {
    const id = e.agentId
    if (!this.deps.isShared(id)) return
    const s = this.get(id)
    this.track(s, e)
    if (!this.watched.has(id) || s.dropped) return
    const event = toRemoteEvent(e)
    if (event === null) return
    if (event === 'resync') {
      this.discard(s)
      this.resync(id)
      return
    }
    if (event.type === 'text-delta' || event.type === 'reasoning-delta') {
      if (s.merged && s.merged.type !== event.type) this.flush(id, s)
      if (s.merged) s.merged.delta += event.delta
      else s.merged = { type: event.type as 'text-delta', delta: event.delta }
      s.timer ??= setTimeout(() => this.flush(id, s), DELTA_MERGE_MS)
      return
    }
    this.flush(id, s)
    this.emit(id, s, event)
  }

  /** Asks every page showing the session to load it again. */
  resync(agentId: string): void {
    if (this.watched.has(agentId) && !this.deps.send({ t: 'resync', sessionId: agentId })) this.lost(this.get(agentId))
  }

  /** The number of the last event sent. Merged text goes out first, so the state read next already contains it. */
  snapshotSeq(agentId: string): number {
    const s = this.get(agentId)
    this.flush(agentId, s)
    return s.seq
  }

  /** What the running step produced and `stored` does not have yet. */
  liveItems(agentId: string, stored: ChatTranscriptItem[]): ChatTranscriptItem[] {
    const step = this.sessions.get(agentId)?.step
    if (!step) return []
    const saved = stored.some(i => i.kind === 'message' && i.message.role === 'assistant' && i.message.createdAt >= step.startedAt)
    const calls = [...step.calls.values()].filter(c => !stored.some(i => i.kind === 'tool' && i.tool.id === c.id))
    const items: ChatTranscriptItem[] = calls.map(tool => ({ kind: 'tool', tool }))
    if (saved || (!step.text && !step.reasoning)) return items
    return [{
      kind: 'message',
      message: { id: `live:${step.startedAt}`, role: 'assistant', text: step.text, reasoning: step.reasoning || undefined, createdAt: step.startedAt }
    }, ...items]
  }

  private get(id: string): Tapped {
    let s = this.sessions.get(id)
    if (!s) this.sessions.set(id, s = { seq: 0, merged: null, timer: null, dropped: false, step: null })
    return s
  }

  private track(s: Tapped, e: ChatEvent): void {
    switch (e.type) {
      case 'step-start': s.step = { startedAt: Date.now(), text: '', reasoning: '', calls: new Map() }; break
      case 'text-delta': if (s.step) s.step.text += e.delta; break
      case 'reasoning-delta': if (s.step) s.step.reasoning += e.delta; break
      case 'tool-start': s.step?.calls.set(e.call.id, e.call); break
      case 'tool-result': s.step?.calls.delete(e.call.id); break
      case 'turn-started': case 'step-discarded': case 'session-created': case 'done': case 'error': s.step = null; break
    }
  }

  private flush(id: string, s: Tapped): void {
    if (s.timer) clearTimeout(s.timer)
    s.timer = null
    const merged = s.merged
    s.merged = null
    if (merged) this.emit(id, s, merged)
  }

  private emit(id: string, s: Tapped, event: RemoteEvent): void {
    if (s.dropped) return
    if (this.deps.send({ t: 'event', sessionId: id, seq: s.seq + 1, event })) s.seq++
    else this.lost(s)
  }

  private lost(s: Tapped): void {
    this.discard(s)
    s.dropped = true
    this.drain ??= setInterval(() => {
      if (this.deps.congested()) return
      for (const [id, session] of this.sessions) {
        if (!session.dropped) continue
        session.dropped = false
        if (this.watched.has(id) && !this.deps.send({ t: 'resync', sessionId: id })) session.dropped = true
      }
      if ([...this.sessions.values()].some(x => x.dropped)) return
      clearInterval(this.drain!)
      this.drain = null
    }, DRAIN_POLL_MS)
  }

  private discard(s: Tapped): void {
    if (s.timer) clearTimeout(s.timer)
    s.timer = null
    s.merged = null
  }
}
