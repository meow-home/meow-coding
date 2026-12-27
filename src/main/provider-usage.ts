import type { ProviderBalance, ProviderUsageLimit, ProviderUsageResult } from '../shared/types'

const GO_USAGE_URL = 'https://opencode.ai/inference/go/v1/usage'
const BALANCE_URL = 'https://opencode.ai/console/api/billing/status'
const SPENT_URL = 'https://opencode.ai/console/api/v2/usage/export?range=30d'
const MICRO_CENTS_PER_USD = 100_000_000
const CACHE_TTL_MS = 60_000
const KINDS = ['rolling', 'weekly', 'monthly'] as const

/** `go` has plan limits and the workspace balance; `zen` is pay as you go, so only the balance. */
export type ProviderUsageKind = 'go' | 'zen'

/**
 * What a provider can report, or null for nothing. The key is only ever sent to
 * opencode.ai, so an opencode entry pointed at another host (a proxy with its
 * own key) reports nothing.
 */
export function providerUsageKind(providerId: string, baseUrl?: string): ProviderUsageKind | null {
  if (!baseUrl) return providerId === 'opencode-go' ? 'go' : providerId === 'opencode' ? 'zen' : null
  try {
    const url = new URL(baseUrl)
    if (url.protocol !== 'https:' || url.hostname !== 'opencode.ai') return null
    return url.pathname.split('/').includes('go') ? 'go' : 'zen'
  } catch {
    return null
  }
}

function parseLimits(body: unknown): ProviderUsageLimit[] {
  const usage = (body as { usage?: Record<string, unknown> } | null)?.usage
  return KINDS.flatMap(kind => {
    const meter = usage?.[kind] as { status?: unknown; percent?: unknown; resetsAt?: unknown } | undefined
    if (typeof meter?.percent !== 'number' || !Number.isFinite(meter.percent)) return []
    return [{
      kind,
      percent: Math.min(100, Math.max(0, Math.round(meter.percent))),
      limited: meter.status === 'rate-limited',
      resetsAt: typeof meter.resetsAt === 'string' && !Number.isNaN(Date.parse(meter.resetsAt)) ? meter.resetsAt : null
    }]
  })
}

/** Amounts are strings in micro-cents. `available` also counts the credit line of an invoiced workspace. */
function parseBalance(body: unknown): number | null {
  const { availableMicroCents, balanceMicroCents } = (body ?? {}) as Record<string, unknown>
  const raw = availableMicroCents ?? balanceMicroCents
  if ((typeof raw !== 'string' && typeof raw !== 'number') || raw === '') return null
  const usd = Number(raw) / MICRO_CENTS_PER_USD
  return Number.isFinite(usd) ? usd : null
}

/**
 * Sums the usage export (CSV). Only OpenCode's own providers are paid from the
 * balance; a row of the user's own provider key is an estimate billed elsewhere.
 */
function parseSpent(csv: string): number | null {
  const [head = '', ...lines] = csv.trim().split(/\r?\n/)
  const cells = (line: string): string[] =>
    [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(m => m[1] ?? m[2])
  const columns = cells(head)
  const provider = columns.indexOf('provider')
  const cost = columns.indexOf('cost_usd')
  if (provider < 0 || cost < 0) return null
  const total = lines.map(cells)
    .filter(row => row[provider]?.startsWith('opencode'))
    .reduce((sum, row) => sum + Number(row[cost]), 0)
  return Number.isFinite(total) ? total : null
}

export class ProviderUsageService {
  private readonly cache = new Map<string, { at: number; result: ProviderUsageResult }>()
  private readonly inFlight = new Map<string, Promise<ProviderUsageResult>>()

  constructor(
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    private readonly now: () => number = Date.now
  ) {}

  /** Every open session asks after each turn, so answers are shared for a minute; `force` skips that. */
  async get(kind: ProviderUsageKind, apiKey: string, force = false): Promise<ProviderUsageResult> {
    const id = `${kind}:${apiKey}`
    const cached = this.cache.get(id)
    if (!force && cached && this.now() - cached.at < CACHE_TTL_MS) return cached.result
    const pending = this.inFlight.get(id)
    if (pending) return pending
    const request = (kind === 'go' ? this.readGo(apiKey) : this.readZen(apiKey)).then(result => {
      this.cache.set(id, { at: this.now(), result })
      return result
    }).finally(() => this.inFlight.delete(id))
    this.inFlight.set(id, request)
    return request
  }

  private async readGo(apiKey: string): Promise<ProviderUsageResult> {
    const [usage, balance] = await Promise.all([this.read(GO_USAGE_URL, apiKey), this.readBalance(apiKey)])
    if (usage.status === 401) return { status: 'rejected' }
    if (usage.status === 403) return { status: 'no-plan' }
    if (usage.status === null) return { status: 'unreachable' }
    if (usage.status !== 200) return { status: 'http', code: usage.status }
    const limits = parseLimits(usage.body)
    return limits.length > 0 ? { status: 'ok', limits, balance: balance.balance } : { status: 'unreachable' }
  }

  private async readZen(apiKey: string): Promise<ProviderUsageResult> {
    const { status, balance } = await this.readBalance(apiKey)
    if (status === 401) return { status: 'rejected' }
    if (status !== null && status !== 200 && status !== 403) return { status: 'http', code: status }
    return balance.status === 'unavailable' ? { status: 'unreachable' } : { status: 'ok', limits: [], balance }
  }

  private async readBalance(apiKey: string): Promise<{ status: number | null; balance: ProviderBalance }> {
    const { status, body } = await this.read(BALANCE_URL, apiKey)
    if (status === 403) return { status, balance: { status: 'forbidden' } }
    const usd = status === 200 ? parseBalance(body) : null
    if (usd === null) return { status, balance: { status: 'unavailable' } }
    const spent = await this.read(SPENT_URL, apiKey, 'text')
    return { status, balance: { status: 'ok', usd, spentUsd: typeof spent.body === 'string' ? parseSpent(spent.body) : null } }
  }

  /** `status` is null when there was no readable answer. */
  private async read(url: string, apiKey: string, as: 'json' | 'text' = 'json'): Promise<{ status: number | null; body?: unknown }> {
    try {
      const res = await this.fetchFn(url, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(10_000)
      })
      return res.ok ? { status: 200, body: await res[as]() } : { status: res.status }
    } catch {
      return { status: null }
    }
  }
}
