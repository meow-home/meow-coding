// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ProviderUsageChip, { headlineLimit } from '../../src/renderer/src/components/chat/ProviderUsageChip'
import ProviderUsageCard from '../../src/renderer/src/components/settings/ProviderUsageCard'
import { formatReset } from '../../src/renderer/src/components/common/UsageLimits'
import type { ProviderUsageLimit, ProviderUsageResult } from '../../src/shared/types'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const limit = (kind: ProviderUsageLimit['kind'], percent: number, limited = false): ProviderUsageLimit =>
  ({ kind, percent, limited, resetsAt: null })
const ok = (percent: number): ProviderUsageResult =>
  ({ status: 'ok', limits: [limit('rolling', percent), limit('weekly', 20), limit('monthly', 10)], balance: { status: 'ok', usd: 42.5, spentUsd: 0.31 } })

describe('provider usage UI', () => {
  let host: HTMLDivElement
  let root: Root
  const getProviderUsage = vi.fn<(id: string, force?: boolean) => Promise<ProviderUsageResult>>()
  const getAgentModel = vi.fn(async () => ({ provider: 'opencode-go', model: 'm' }))

  beforeEach(() => {
    vi.clearAllMocks()
    ;(window as unknown as { api: unknown }).api = { getProviderUsage, getAgentModel }
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })
  const chip = (running: boolean): Promise<void> =>
    act(async () => root.render(createElement(ProviderUsageChip, { agentId: 'a', running })))

  it('refreshes the chip when a turn ends and keeps the numbers through a network error', async () => {
    getProviderUsage.mockResolvedValue(ok(30))
    await chip(true)
    expect(host.textContent).toBe('5h 30%')
    getProviderUsage.mockResolvedValue(ok(42))
    await chip(false)
    expect(host.textContent).toBe('5h 42%')
    getProviderUsage.mockResolvedValue({ status: 'unreachable' })
    await chip(true)
    expect(host.textContent).toBe('5h 42%')
  })

  it('hides the chip after switching to a provider without limits', async () => {
    getProviderUsage.mockResolvedValue(ok(30))
    await chip(false)
    getProviderUsage.mockResolvedValue({ status: 'unsupported' })
    await act(async () => { window.dispatchEvent(new CustomEvent('meow:model-changed', { detail: { agentId: 'a' } })) })
    expect(host.textContent).toBe('')
  })

  it('shows the balance for a provider without limits, and nothing when the key cannot read it', async () => {
    getProviderUsage.mockResolvedValue({ status: 'ok', limits: [], balance: { status: 'ok', usd: 1234.5, spentUsd: null } })
    await chip(true)
    expect(host.textContent).toBe('$1,234.50')
    getProviderUsage.mockResolvedValue({ status: 'ok', limits: [], balance: { status: 'forbidden' } })
    await chip(false)
    expect(host.textContent).toBe('')
    await act(async () => root.render(createElement(ProviderUsageCard, { providerId: 'opencode', revision: 0 })))
    expect(host.textContent).toContain('Billing: Read')
  })

  it('adds the balance to the chip once a limit is reached', async () => {
    getProviderUsage.mockResolvedValue({ status: 'ok', limits: [limit('rolling', 0), limit('weekly', 100, true)], balance: { status: 'ok', usd: 9.26, spentUsd: 0.31 } })
    await chip(false)
    expect(host.textContent).toBe('Week 100% · $9.26')
  })

  it('leads with the limit closest to running out', () => {
    expect(headlineLimit([limit('rolling', 30), limit('weekly', 60)])?.kind).toBe('rolling')
    expect(headlineLimit([limit('rolling', 82), limit('weekly', 90)])?.kind).toBe('weekly')
    expect(headlineLimit([limit('rolling', 100, true), limit('weekly', 100)])?.kind).toBe('rolling')
    expect(headlineLimit([])).toBeUndefined()
  })

  it('shows the settings card, forces a refresh and explains a missing plan', async () => {
    getProviderUsage.mockResolvedValue(ok(30))
    await act(async () => root.render(createElement(ProviderUsageCard, { providerId: 'opencode-go', revision: 0 })))
    expect(host.querySelectorAll('[role="progressbar"]')).toHaveLength(3)
    expect(host.textContent).toContain('$42.50')
    expect(host.textContent).toContain('$0.31')
    getProviderUsage.mockResolvedValue({ status: 'no-plan' })
    await act(async () => host.querySelector('button')!.click())
    expect(getProviderUsage).toHaveBeenLastCalledWith('opencode-go', true)
    expect(host.textContent).toContain('no active OpenCode Go plan')
  })

  it('formats the reset time', () => {
    const t = (key: string, params: Record<string, string | number> = {}): string =>
      key.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name]))
    const now = Date.parse('2026-11-21T12:00:00Z')
    expect(formatReset('2026-11-21T14:15:00Z', now, t)).toBe('Resets in 2h 15m')
    expect(formatReset('2026-11-21T12:20:00Z', now, t)).toBe('Resets in 20m')
    expect(formatReset('2026-11-21T11:00:00Z', now, t)).toBe('Resets soon')
  })
})
