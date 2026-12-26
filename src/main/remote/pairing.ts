import { z } from 'zod'
import { t } from '../i18n'
import type { RemoteAccount } from '../../shared/remote-types'

const PAIRING_TTL_MS = 10 * 60_000
const POLL_MS = 3_000
const REQUEST_TIMEOUT_MS = 15_000

const started = z.object({
  pairingId: z.string().regex(/^[\w-]{1,100}$/),
  secret: z.string().min(1).max(500),
  code: z.string().regex(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/)
})
const account = z.object({ name: z.string().max(500), email: z.string().max(500) })
const polled = z.discriminatedUnion('status', [
  z.object({ status: z.enum(['pending', 'denied', 'expired']) }),
  z.object({ status: z.literal('approved'), token: z.string().startsWith('meow_desk_').max(500), deviceId: z.string().min(1).max(200), account })
])

export interface PairingGrant { origin: string; token: string; deviceId: string; account: RemoteAccount }
export type PairingOutcome = { grant: PairingGrant } | { error: string } | { cancelled: true }

type Fetch = typeof fetch

async function request(fetchFn: Fetch, url: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  // A redirect could carry the secret or the token to another host.
  return fetchFn(url, { ...init, redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
}

const post = (body: object): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

/** Tells the server to forget this computer. False when it could not be told. */
export async function revokeSelf(origin: string, token: string, fetchFn: Fetch = fetch): Promise<boolean> {
  try {
    const res = await request(fetchFn, `${origin}/api/desktop/self`, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } })
    return res.ok || res.status === 401
  } catch {
    return false
  }
}

/** One attempt to link: a code shown here and in the browser, then polling until the user decides there. */
export class Pairing {
  private abort = new AbortController()

  constructor(private deps: { fetch?: Fetch; pollMs?: number; ttlMs?: number } = {}) {}

  /** Rejects with a message for the user when the server does not take part. */
  async start(origin: string, device: { deviceName: string; platform: string }): Promise<{ code: string; url: string; expiresAt: number; result: Promise<PairingOutcome> }> {
    const fetchFn = this.deps.fetch ?? fetch
    let res: Response
    try {
      res = await request(fetchFn, `${origin}/api/desktop/pair`, post(device), this.abort.signal)
    } catch {
      throw new Error(t('Could not reach the server. Check the address and your connection.'))
    }
    if (res.status === 429) throw new Error(t('Too many attempts. Try again in a few minutes.'))
    const parsed = res.ok ? started.safeParse(await res.json().catch(() => null)) : null
    if (!parsed?.success) throw new Error(t('This server does not support remote control.'))
    const { pairingId, secret, code } = parsed.data
    const expiresAt = Date.now() + (this.deps.ttlMs ?? PAIRING_TTL_MS)
    return {
      code,
      expiresAt,
      // Built here, so the server cannot make this computer open another address.
      url: `${origin}/pair?code=${code}`,
      result: this.poll(origin, pairingId, secret, expiresAt)
    }
  }

  cancel(): void {
    this.abort.abort()
  }

  private async poll(origin: string, pairingId: string, secret: string, expiresAt: number): Promise<PairingOutcome> {
    const { signal } = this.abort
    while (!signal.aborted && Date.now() < expiresAt) {
      await new Promise<void>(resolve => {
        const done = (): void => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve() }
        const timer = setTimeout(done, this.deps.pollMs ?? POLL_MS)
        signal.addEventListener('abort', done)
      })
      if (signal.aborted) break
      try {
        // Not aborted by cancel: an approval could be on its way, and its token must then be revoked.
        const res = await request(this.deps.fetch ?? fetch, `${origin}/api/desktop/pair/${pairingId}/poll`, post({ secret }))
        const parsed = res.ok ? polled.safeParse(await res.json()) : null
        const answer = parsed?.success ? parsed.data : null
        if (!answer || answer.status === 'pending') continue
        if (answer.status === 'denied') return { error: t('The request was denied in the browser.') }
        if (answer.status !== 'approved') break
        const { token, deviceId, account: who } = answer
        if (!signal.aborted) return { grant: { origin, token, deviceId, account: who } }
        await revokeSelf(origin, token, this.deps.fetch)
      } catch {
        // Offline for a moment: keep asking until the code expires.
      }
    }
    return signal.aborted ? { cancelled: true } : { error: t('The code has expired. Start again.') }
  }
}
