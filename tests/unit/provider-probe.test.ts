import { describe, expect, it } from 'vitest'
import { ModelsCatalog } from '../../src/main/models-catalog'

function catalogWith(respond: () => Promise<unknown>) {
  const calls: { url: string; headers: Record<string, string> }[] = []
  const catalog = new ModelsCatalog('unused.json', (async (url: string, init?: RequestInit) => {
    calls.push({ url, headers: init?.headers as Record<string, string> })
    return respond()
  }) as unknown as typeof fetch)
  return { catalog, calls }
}

describe('ModelsCatalog.probe', () => {
  it('reports the model count and trims the address', async () => {
    const { catalog, calls } = catalogWith(async () => ({ ok: true, status: 200, json: async () => ({ data: [{}, {}] }) }))
    expect(await catalog.probe('mine', 'https://mine.example/v1/', 'k')).toEqual({ status: 'ok', models: 2 })
    expect(calls[0].url).toBe('https://mine.example/v1/models')
    expect(calls[0].headers.Authorization).toBe('Bearer k')
  })

  it.each([
    ['anthropic', 'https://api.anthropic.com/v1/models', 'x-api-key'],
    ['google', 'https://generativelanguage.googleapis.com/v1beta/models', 'x-goog-api-key']
  ])('sends the %s key in its own header', async (id, url, header) => {
    const { catalog, calls } = catalogWith(async () => ({ ok: true, status: 200, json: async () => ({ models: [{}] }) }))
    expect(await catalog.probe(id, undefined, 'k')).toEqual({ status: 'ok', models: 1 })
    expect(calls[0].url).toBe(url)
    expect(calls[0].headers[header]).toBe('k')
    expect(calls[0].headers.Authorization).toBeUndefined()
  })

  it('tells a rejected key, another error and no answer apart', async () => {
    const status = (code: number) => catalogWith(async () => ({ ok: false, status: code })).catalog.probe('mine', 'https://x', 'k')
    expect(await status(401)).toEqual({ status: 'rejected' })
    expect(await status(403)).toEqual({ status: 'rejected' })
    expect(await status(404)).toEqual({ status: 'http', code: 404 })
    const down = catalogWith(async () => { throw new Error('ECONNREFUSED') })
    expect(await down.catalog.probe('mine', 'https://x', 'k')).toEqual({ status: 'unreachable' })
  })
})
