import { describe, expect, it, vi } from 'vitest'
import { ProviderUsageService, providerUsageKind } from '../../src/main/provider-usage'

const URL_GO = 'https://opencode.ai/inference/go/v1/usage'
const URL_BALANCE = 'https://opencode.ai/console/api/billing/status'
const URL_SPENT = 'https://opencode.ai/console/api/v2/usage/export?range=30d'
const csv = [
  'day,user_type,user_id,user_name,provider,model,requests,cost_micro_cents,cost_usd',
  '2026-11-24,member,user_1,"Ada, ""A""",opencode,m,2,1,1.25',
  '2026-11-24,member,user_1,ada,opencode-go,m,2,1,0.50',
  '2026-11-23,member,user_1,ada,openai,m,2,1,99'
].join('\r\n')
const money = { balanceMicroCents: '4250000000', availableMicroCents: '4250000000', creditLimitMicroCents: null }
const body = {
  usage: {
    rolling: { status: 'ok', percent: 30, resetsAt: '2026-11-21T15:00:00.000Z' },
    weekly: { status: 'rate-limited', percent: 100, resetsAt: '2026-11-23T00:00:00.000Z' },
    monthly: { status: 'ok', percent: 50, resetsAt: 'nonsense' }
  }
}
const reply = (status: number, json: unknown = {}): Response =>
  ({ ok: status === 200, status, json: async () => json, text: async () => json }) as unknown as Response
const server = (go: Response, balance: Response = reply(200, money), spent: Response = reply(200, csv)) =>
  vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => 
    String(input) === URL_GO ? go : String(input) === URL_SPENT ? spent : balance)

describe('providerUsageKind', () => {
  it('tells OpenCode Go, Zen and the rest apart', () => {
    expect(providerUsageKind('opencode-go')).toBe('go')
    expect(providerUsageKind('opencode-go', 'https://opencode.ai/inference/go/openai/v1')).toBe('go')
    expect(providerUsageKind('mine', 'https://opencode.ai/zen/go/v1')).toBe('go')
    expect(providerUsageKind('opencode')).toBe('zen')
    expect(providerUsageKind('opencode', 'https://opencode.ai/inference/openai/v1')).toBe('zen')
    expect(providerUsageKind('openai')).toBeNull()
  })

  it('never sends the key of another host to opencode.ai', () => {
    expect(providerUsageKind('opencode-go', 'https://proxy.example/go/v1')).toBeNull()
    expect(providerUsageKind('opencode', 'http://opencode.ai/inference/openai/v1')).toBeNull()
    expect(providerUsageKind('opencode-go', 'https://evil-opencode.ai/go/v1')).toBeNull()
    expect(providerUsageKind('opencode-go', 'not a url')).toBeNull()
  })
})

describe('ProviderUsageService', () => {
  it('reads the three limits and the balance with the stored key', async () => {
    const fetchFn = server(reply(200, body))
    const result = await new ProviderUsageService(fetchFn).get('go', 'k')
    for (const url of [URL_GO, URL_BALANCE, URL_SPENT]) {
      expect(fetchFn).toHaveBeenCalledWith(url, expect.objectContaining({ headers: { Authorization: 'Bearer k' } }))
    }
    expect(result).toEqual({ status: 'ok', balance: { status: 'ok', usd: 42.5, spentUsd: 1.75 }, limits: [
      { kind: 'rolling', percent: 30, limited: false, resetsAt: '2026-11-21T15:00:00.000Z' },
      { kind: 'weekly', percent: 100, limited: true, resetsAt: '2026-11-23T00:00:00.000Z' },
      { kind: 'monthly', percent: 50, limited: false, resetsAt: null }
    ] })
  })

  it('keeps the limits when the balance cannot be read', async () => {
    const balance = async (answer: Response) => {
      const result = await new ProviderUsageService(server(reply(200, body), answer)).get('go', 'k')
      return result.status === 'ok' && result.limits.length === 3 ? result.balance : result
    }
    expect(await balance(reply(403))).toEqual({ status: 'forbidden' })
    expect(await balance(reply(500))).toEqual({ status: 'unavailable' })
    expect(await balance(reply(200, { balanceMicroCents: null }))).toEqual({ status: 'unavailable' })
    expect(await balance(reply(200, { balanceMicroCents: '0' }))).toEqual({ status: 'ok', usd: 0, spentUsd: 1.75 })
  })

  it('keeps the balance when the key cannot read usage', async () => {
    for (const spent of [reply(403), reply(200, 'unexpected')]) {
      const result = await new ProviderUsageService(server(reply(200, body), reply(200, money), spent)).get('go', 'k')
      expect(result).toMatchObject({ balance: { status: 'ok', usd: 42.5, spentUsd: null } })
    }
  })

  it('reads only the balance for Zen', async () => {
    const get = (answer: Response) => {
      const fetchFn = server(reply(500), answer)
      return new ProviderUsageService(fetchFn).get('zen', 'k').then(result => ({ result, calls: fetchFn.mock.calls.length }))
    }
    expect(await get(reply(200, money))).toEqual({ calls: 2, result: { status: 'ok', limits: [], balance: { status: 'ok', usd: 42.5, spentUsd: 1.75 } } })
    expect((await get(reply(403))).result).toEqual({ status: 'ok', limits: [], balance: { status: 'forbidden' } })
    expect((await get(reply(401))).result).toEqual({ status: 'rejected' })
    expect((await get(reply(502))).result).toEqual({ status: 'http', code: 502 })
  })

  it('shares an answer for a minute unless forced', async () => {
    let now = 0
    const fetchFn = server(reply(200, body))
    const service = new ProviderUsageService(fetchFn, () => now)
    const reads = (): number => fetchFn.mock.calls.filter(([url]) => url === URL_GO).length
    await Promise.all([service.get('go', 'k'), service.get('go', 'k')])
    await service.get('go', 'k')
    expect(reads()).toBe(1)
    await service.get('go', 'k', true)
    await service.get('go', 'other')
    expect(reads()).toBe(3)
    now = 61_000
    await service.get('go', 'k')
    expect(reads()).toBe(4)
  })

  it('says why there are no numbers', async () => {
    const get = (fetchFn: typeof fetch) => new ProviderUsageService(fetchFn).get('go', 'k')
    expect(await get(server(reply(401)))).toEqual({ status: 'rejected' })
    expect(await get(server(reply(403)))).toEqual({ status: 'no-plan' })
    expect(await get(server(reply(500)))).toEqual({ status: 'http', code: 500 })
    expect(await get(server(reply(200, { usage: {} })))).toEqual({ status: 'unreachable' })
    expect(await get(vi.fn(async () => { throw new Error('offline') }))).toEqual({ status: 'unreachable' })
  })
})
