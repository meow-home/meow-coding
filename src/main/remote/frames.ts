import { z } from 'zod'
import { MAX_IMAGE_SRC, MAX_PAGE, MAX_TEXT, type RemoteMethod, type ServerFrame } from '../../shared/remote-protocol'

const id = z.string().min(1).max(200)
const none = z.strictObject({})

/** Strict on purpose: `session.respond` with an `always` key is refused, not ignored. */
export const requestParams = {
  'session.open': z.strictObject({ limit: z.number().int().min(1).max(MAX_PAGE).optional() }),
  'session.transcript': z.strictObject({ beforeId: id, limit: z.number().int().min(1).max(MAX_PAGE).optional() }),
  'session.send': z.strictObject({ clientId: id, text: z.string().max(MAX_TEXT).refine(text => text.trim() !== '') }),
  'session.stop': none,
  'session.respond': z.strictObject({ promptId: id, allow: z.boolean(), text: z.string().max(MAX_TEXT).optional() }),
  'session.queue.remove': z.strictObject({ itemId: id }),
  'session.queue.edit': z.strictObject({ itemId: id, text: z.string().max(MAX_TEXT).refine(text => text.trim() !== '') }),
  'session.queue.sendNow': z.strictObject({ itemId: id }),
  'session.image': z.union([
    z.strictObject({ itemId: id, index: z.number().int().min(0).max(1000) }),
    z.strictObject({ src: z.string().min(1).max(MAX_IMAGE_SRC) })
  ])
} satisfies Record<RemoteMethod, z.ZodType>

/** The method stays a plain string: the gate answers an unknown one, so a newer server does not break the connection. */
export type ServerRequest = { t: 'req'; id: string; method: string; sessionId: string; params?: unknown }
export type IncomingFrame = Exclude<ServerFrame, { t: 'req' }> | ServerRequest

const frame = z.discriminatedUnion('t', [
  z.object({
    t: z.literal('welcome'), deviceId: id,
    account: z.object({ name: z.string().max(500), email: z.string().max(500) })
  }),
  z.object({ t: z.literal('watch'), sessions: z.array(z.object({ id, screens: z.number().int().min(0) })) }),
  z.object({ t: z.literal('req'), id, method: z.string().max(100), sessionId: id, params: z.unknown() })
])

/** Null for anything malformed. */
export function parseServerFrame(raw: string): IncomingFrame | null {
  try {
    const parsed = frame.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}
