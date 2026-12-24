import type { ComputerTier } from '../../shared/types'

export const GRANT_IDLE_MS = 2 * 3_600_000
export const GRANT_MAX_MS = 24 * 3_600_000

export interface Grant { id: string; name: string; tier: ComputerTier }

interface Entry extends Grant { grantedAt: number; usedAt: number }

/** App approvals per session. In memory only, so a restart ends all of them. */
export class GrantStore {
  private byOwner = new Map<string, Map<string, Entry>>()

  constructor(private now: () => number = Date.now) {}

  add(owner: string, app: Grant): void {
    const apps = this.byOwner.get(owner) ?? new Map<string, Entry>()
    const now = this.now()
    apps.set(app.id, { id: app.id, name: app.name, tier: app.tier, grantedAt: now, usedAt: now })
    this.byOwner.set(owner, apps)
  }

  /** The approval if it is still valid; restarts its idle time. */
  use(owner: string, id: string): Grant | null {
    const entry = this.live(owner).find(e => e.id === id)
    if (!entry) return null
    entry.usedAt = this.now()
    return { id: entry.id, name: entry.name, tier: entry.tier }
  }

  list(owner: string): Grant[] {
    return this.live(owner).map(({ id, name, tier }) => ({ id, name, tier }))
  }

  clearOwner(owner: string): void {
    this.byOwner.delete(owner)
  }

  private live(owner: string): Entry[] {
    const apps = this.byOwner.get(owner)
    if (!apps) return []
    const now = this.now()
    for (const entry of [...apps.values()]) {
      if (now - entry.usedAt >= GRANT_IDLE_MS || now - entry.grantedAt >= GRANT_MAX_MS) apps.delete(entry.id)
    }
    return [...apps.values()]
  }
}
