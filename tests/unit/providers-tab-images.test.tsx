// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ProvidersTab from '../../src/renderer/src/components/settings/ProvidersTab'
import type { MeowSettings } from '../../src/shared/types'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const settings = (imageModels?: Record<string, boolean>): MeowSettings => ({
  providers: [{ id: 'p', apiKey: 'k', models: ['vision', 'text'], imageModels }],
  defaultProvider: 'p'
} as unknown as MeowSettings)

describe('ProvidersTab image switch', () => {
  let host: HTMLDivElement
  let root: Root
  const onChange = vi.fn()

  beforeEach(() => {
    onChange.mockReset()
    ;(window as unknown as { api: unknown }).api = { fetchProviderModels: async () => ['vision', 'text'] }
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })

  const show = async (value: MeowSettings): Promise<HTMLInputElement[]> => {
    await act(async () => root.render(createElement(ProvidersTab, {
      settings: value,
      catalog: [{ id: 'p', name: 'P', modelCount: 2, imageModels: ['vision'] }],
      onChange, onPersisted: () => {}, onRefresh: () => {}
    })))
    if (!host.querySelector('.provider-model-row')) {
      await act(async () => host.querySelector<HTMLButtonElement>('.provider-toggle-btn')!.click())
    }
    return [...host.querySelectorAll<HTMLInputElement>('.provider-model-row input[role="switch"]')]
  }

  it('shows the catalog value unless the user set one', async () => {
    expect((await show(settings())).map(s => s.checked)).toEqual([true, false])
    expect((await show(settings({ vision: false, text: true }))).map(s => s.checked)).toEqual([false, true])
  })

  it('stores a value only where it differs from the catalog', async () => {
    const [, text] = await show(settings())
    act(() => text.click())
    expect(onChange).toHaveBeenLastCalledWith({ providers: [expect.objectContaining({ imageModels: { text: true } })] })
    const [vision] = await show(settings({ vision: false }))
    act(() => vision.click())
    expect(onChange).toHaveBeenLastCalledWith({ providers: [expect.objectContaining({ imageModels: {} })] })
  })
})
