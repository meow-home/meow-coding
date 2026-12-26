// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RemoteStatus } from '../../src/shared/remote-types'
import RemoteTab from '../../src/renderer/src/components/settings/RemoteTab'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root
let push: (status: RemoteStatus) => void

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
})

const unlinked: RemoteStatus = { state: 'unlinked', sessions: [], watching: {} }
const account = { name: 'Linh', email: 'linh@example.com' }
const linked: RemoteStatus = {
  state: 'online', host: 'chat.example.com', account,
  sessions: [{ id: 'a1', name: 'Fix login', project: 'shop' }, { id: 'b2', name: 'Rate limit', project: 'api' }],
  watching: { a1: 1 }
}

async function render(initial: RemoteStatus) {
  const api = {
    getRemoteStatus: async () => initial,
    onRemoteStatus: (cb: (s: RemoteStatus) => void) => { push = cb; return () => {} },
    startRemoteLink: vi.fn(async () => initial),
    confirmRemoteLink: vi.fn(async () => initial),
    cancelRemoteLink: vi.fn(async () => unlinked),
    unlinkRemote: vi.fn(async () => unlinked),
    setRemoteSession: vi.fn(async () => linked),
    stopAllRemote: vi.fn(async () => ({ ...linked, sessions: [] }))
  }
  window.api = api as unknown as Window['api']
  await act(async () => root.render(createElement(RemoteTab)))
  return api
}

const buttons = (text: string) => [...document.querySelectorAll('button')].filter(b => b.textContent?.trim() === text)
const click = (el: HTMLElement) => act(async () => el.click())

describe('RemoteTab', () => {
  it('starts linking with the typed address', async () => {
    const api = await render(unlinked)
    const input = container.querySelector('input') as HTMLInputElement
    expect(buttons('Link')[0].disabled).toBe(true)
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'https://chat.example.com')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await click(buttons('Link')[0])
    expect(api.startRemoteLink).toHaveBeenCalledWith('https://chat.example.com')
  })

  it('walks through the code and the account', async () => {
    const api = await render(unlinked)
    await act(async () => push({ ...unlinked, pairing: { step: 'waiting', code: 'K7QM-3XRD', url: 'https://chat.example.com/link', expiresAt: 1 } }))
    expect(container.textContent).toContain('K7QM-3XRD')
    expect(container.querySelector('a')?.getAttribute('href')).toBe('https://chat.example.com/link')
    const confirm = async (): Promise<void> => {
      await act(async () => push({ ...unlinked, pairing: { step: 'confirm', account, host: 'chat.example.com' } }))
    }
    await confirm()
    expect(container.textContent).toContain('Linh (linh@example.com) on chat.example.com')
    await click(buttons('Not my account')[0])
    expect(api.confirmRemoteLink).toHaveBeenCalledWith(false)
    await confirm()
    await click(buttons('Link')[0])
    expect(api.confirmRemoteLink).toHaveBeenLastCalledWith(true)
  })

  it('lists shared sessions of every project and stops them', async () => {
    const api = await render(linked)
    expect(container.textContent).toContain('shop · screens watching: 1')
    expect(container.textContent).toContain('Rate limit')
    await click(container.querySelector('input[role="switch"]') as HTMLElement)
    expect(api.setRemoteSession).toHaveBeenCalledWith('a1', false)
    await click(buttons('Stop sharing all')[0])
    expect(api.stopAllRemote).toHaveBeenCalledOnce()
    expect(container.textContent).toContain('No session is shared.')
  })

  it('unlinks only after a confirmation', async () => {
    const api = await render(linked)
    await click(buttons('Unlink this computer')[0])
    expect(api.unlinkRemote).not.toHaveBeenCalled()
    await click(buttons('Unlink')[0])
    expect(api.unlinkRemote).toHaveBeenCalledOnce()
    expect(container.querySelector('form')).not.toBeNull()
  })

  it('shows the error main reports', async () => {
    await render({ ...unlinked, error: 'The server did not answer.' })
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('The server did not answer.')
  })
})
