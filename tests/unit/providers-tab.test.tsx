// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ProvidersTab from '../../src/renderer/src/components/settings/ProvidersTab'
import type { MeowSettings } from '../../src/shared/types'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const settings = (ids: string[]): MeowSettings => ({
  providers: ids.map(id => ({ id, keyRef: `ref-${id}`, baseUrl: `https://${id}.example`, models: ['m'] })),
  defaultProvider: ids[0] ?? ''
} as unknown as MeowSettings)

describe('ProvidersTab', () => {
  let host: HTMLDivElement
  let root: Root
  const calls: string[] = []
  const api = {
    connectProvider: vi.fn(async () => { calls.push('connect'); return settings(['one', 'two']) }),
    testProvider: vi.fn(async () => ({ status: 'rejected' as const })),
    getProviderUsage: vi.fn(async () => ({ status: 'unsupported' as const })),
    disconnectProvider: vi.fn(async () => { calls.push('disconnect'); return settings(['two']) })
  }
  const onPersisted = vi.fn()

  beforeEach(() => {
    calls.length = 0
    vi.clearAllMocks()
    ;(window as unknown as { api: unknown }).api = api
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })

  const show = (value: MeowSettings): Promise<void> => act(async () => root.render(createElement(ProvidersTab, {
    settings: value,
    catalog: [{ id: 'zeta', name: 'Zeta', modelCount: 1 }, { id: 'openai', name: 'OpenAI', modelCount: 1 }] as never,
    onChange: () => {}, onPersisted, onFlush: async () => { calls.push('flush') }
  })))
  const type = (selector: string, value: string): Promise<void> => act(async () => {
    const input = host.querySelector<HTMLInputElement>(selector)!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const button = (text: string): HTMLButtonElement =>
    [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === text)!
  const click = (text: string): Promise<void> => act(async () => button(text).click())

  it('offers Save only for a real change and keeps the stored key', async () => {
    await show(settings(['one', 'two']))
    expect(button('Save')).toBeUndefined()
    await type('#provider-url', 'https://new.example')
    await click('Save')
    expect(calls).toEqual(['flush', 'connect'])
    expect(api.connectProvider).toHaveBeenCalledWith('one', '', 'https://new.example', ['m'], '')
    expect(onPersisted).toHaveBeenCalled()
  })

  it('discards an edit', async () => {
    await show(settings(['one']))
    await type('#provider-url', 'https://new.example')
    await click('Discard')
    expect(host.querySelector<HTMLInputElement>('#provider-url')!.value).toBe('https://one.example')
    expect(button('Save')).toBeUndefined()
  })

  it('tests with the address being typed and explains a rejected key', async () => {
    await show(settings(['one']))
    await type('#provider-url', 'https://typed.example')
    await click('Test connection')
    expect(api.testProvider).toHaveBeenCalledWith('one', '', 'https://typed.example')
    expect(host.querySelector('.provider-test-result')!.textContent).toContain('rejected this API key')
  })

  it('asks before disconnecting', async () => {
    await show(settings(['one', 'two']))
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Disconnect provider"]')!.click())
    expect(api.disconnectProvider).not.toHaveBeenCalled()
    await click('Disconnect')
    expect(api.disconnectProvider).toHaveBeenCalledWith('one')
  })

  it('opens the add form when nothing is connected, common services first', async () => {
    await show(settings([]))
    expect([...host.querySelectorAll('.provider-presets .provider-preset')].map(b => b.textContent)).toEqual(['OpenAI', 'Zeta'])
    await click('OpenAI')
    expect(button('Connect').disabled).toBe(true)
    await type('#provider-add-key', 'sk-1')
    await click('Connect')
    expect(api.connectProvider).toHaveBeenCalledWith('openai', 'sk-1', undefined)
  })
})
