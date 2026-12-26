import type { PromptKind } from '../../shared/types'
import type { RemoteErrorCode, RemoteImageData, RemoteImageRef, RemoteMethod, RemoteSessionState, RemoteTranscript } from '../../shared/remote-protocol'
import { requestParams } from './frames'
import { MAX_QUEUED_CHARS } from './wire'

/** What a remote request may touch. Deliberately not `MeowAgentManager`, so nothing else is reachable from here. */
export interface RemoteSessionPort {
  isShared(agentId: string): boolean
  /** Registers the agent when its project was not opened since the app started. Rejects when that fails. */
  ensureReady(agentId: string): Promise<void>
  open(agentId: string, limit: number): RemoteSessionState
  transcript(agentId: string, beforeId: string, limit: number): RemoteTranscript
  /** Null when the session does not show this image, or it cannot be read or sent. */
  image(agentId: string, ref: RemoteImageRef): Promise<RemoteImageData | null>
  queueFull(agentId: string): boolean
  /** These three settle when the turn they start ends. */
  send(agentId: string, text: string): Promise<void>
  stop(agentId: string): Promise<void>
  sendQueuedNow(agentId: string, itemId: string): Promise<void>
  promptKind(agentId: string, promptId: string): PromptKind | null
  respond(agentId: string, promptId: string, answer: { allow: boolean; text?: string }): boolean
  /** The full text of a queued message, null when the id is not in the queue. */
  queuedText(agentId: string, itemId: string): string | null
  removeQueued(agentId: string, itemId: string): void
  editQueued(agentId: string, itemId: string, text: string): void
}

export type GateReply = { result: object } | { error: { code: RemoteErrorCode; message: string } }

export const CLIENT_ID_MEMORY = 200
const DEFAULT_PAGE = 100

const fail = (code: RemoteErrorCode, message: string): GateReply => ({ error: { code, message } })
const NOT_SHARED = fail('NOT_SHARED', 'This session is not shared')
const NOT_QUEUED = fail('BAD_REQUEST', 'This message is not in the queue')

/** The only way from a remote request to the agent. */
export class RemoteGate {
  /** Sends already accepted, so repeating one after a lost reply does not run it twice. */
  private accepted = new Set<string>()

  constructor(private port: RemoteSessionPort, private log: (message: string) => void) {}

  async handle(req: { method: string; sessionId: string; params?: unknown }): Promise<GateReply> {
    try {
      const reply = await this.run(req)
      if ('error' in reply) this.log(`refused ${req.method.slice(0, 40)}: ${reply.error.code}`)
      return reply
    } catch (err) {
      // The text may name files of this computer, so it stays in the local log.
      this.log(`request failed: ${err instanceof Error ? err.name : 'unknown error'}`)
      return fail('INTERNAL', 'The computer could not do this')
    }
  }

  private async run({ method, sessionId, params }: { method: string; sessionId: string; params?: unknown }): Promise<GateReply> {
    const { port } = this
    if (!port.isShared(sessionId)) return NOT_SHARED
    if (!Object.hasOwn(requestParams, method)) return fail('BAD_REQUEST', 'Unknown method')
    const name = method as RemoteMethod
    const parsed = requestParams[name].safeParse(params ?? {})
    if (!parsed.success) return fail('BAD_REQUEST', 'Invalid parameters')
    await port.ensureReady(sessionId)
    // It may have been switched off or deleted meanwhile.
    if (!port.isShared(sessionId)) return NOT_SHARED
    const p = parsed.data as { limit?: number; beforeId: string; clientId: string; text: string; promptId: string; allow: boolean; itemId: string }

    switch (name) {
      case 'session.open': return { result: port.open(sessionId, p.limit ?? DEFAULT_PAGE) }
      case 'session.transcript': return { result: port.transcript(sessionId, p.beforeId, p.limit ?? DEFAULT_PAGE) }
      case 'session.image': {
        const image = await port.image(sessionId, parsed.data as RemoteImageRef)
        if (!port.isShared(sessionId)) return NOT_SHARED
        return image ? { result: image } : fail('BAD_REQUEST', 'This image is not available')
      }
      case 'session.send': {
        const key = `${sessionId}:${p.clientId}`
        if (this.accepted.has(key)) return { result: { accepted: true } }
        if (port.queueFull(sessionId)) return fail('BUSY', 'The queue is full')
        this.accepted.add(key)
        if (this.accepted.size > CLIENT_ID_MEMORY) this.accepted.delete(this.accepted.values().next().value!)
        this.start(port.send(sessionId, p.text))
        return { result: { accepted: true } }
      }
      case 'session.stop':
        this.start(port.stop(sessionId))
        return { result: { accepted: true } }
      case 'session.respond': {
        const kind = port.promptKind(sessionId, p.promptId)
        if (kind === 'computer-access') return fail('LOCAL_ONLY', 'This can only be answered at the computer')
        const answer = { allow: p.allow, ...(p.text === undefined ? {} : { text: p.text }) }
        if (!kind || !port.respond(sessionId, p.promptId, answer)) return fail('PROMPT_GONE', 'Already answered')
        if (kind === 'permission') this.log(`permission prompt ${p.allow ? 'allowed' : 'denied'} remotely in session ${sessionId}`)
        return { result: { ok: true } }
      }
    }

    // An unchecked id would be dangerous: removing a queued message also deletes the transcript message with that id.
    const text = port.queuedText(sessionId, p.itemId)
    if (text === null) return NOT_QUEUED
    switch (name) {
      case 'session.queue.remove': port.removeQueued(sessionId, p.itemId); break
      case 'session.queue.edit':
        // The web got a cut text, so saving its edit would lose the rest.
        if (text.length > MAX_QUEUED_CHARS) return fail('BAD_REQUEST', 'This message is too long to edit remotely')
        port.editQueued(sessionId, p.itemId, p.text)
        break
      case 'session.queue.sendNow': this.start(port.sendQueuedNow(sessionId, p.itemId)); break
    }
    return { result: { ok: true } }
  }

  /** The reply means "accepted"; the turn reports its own errors as events. */
  private start(turn: Promise<void>): void {
    turn.catch(err => this.log(`turn failed: ${err instanceof Error ? err.name : 'unknown error'}`))
  }
}
