// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RemoteSessionInfo, RemoteStatus } from '../../src/shared/remote-types'
import { DRAFT_SESSION_ID } from '../../src/shared/types'
import RemoteButton from '../../src/renderer/src/components/remote/RemoteButton'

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

const status = (over: Partial<RemoteStatus> = {}): RemoteStatus =>
  ({ state: 'online', host: 'chat.example.com', sessions: [], watching: {}, ...over })
const shared = (over: Partial<RemoteStatus> = {}): RemoteStatus =>
  status({ sessions: [{ id: 'a1', name: 'Fix login', project: 'shop' }], ...over })

async function render(initial: RemoteStatus, info: Partial<RemoteSessionInfo> = {}, agentId = 'a1') {
  const onOpenSettings = vi.fn()
  const setRemoteSession = vi.fn(async (_id: string, on: boolean) => (on ? shared() : status()))
  window.api = {
    getRemoteStatus: async () => initial,
    getRemoteSessionInfo: async () => ({ link: 'https://chat.example.com/remote/d/a1', bashAllowed: false, ...info }),
    onRemoteStatus: (cb: (s: RemoteStatus) => void) => { push = cb; return () => {} },
    setRemoteSession,
    reconnectRemote: vi.fn(async () => initial)
  } as unknown as Window['api']
  await act(async () => root.render(createElement(RemoteButton, { agentId, onOpenSettings })))
  return { onOpenSettings, setRemoteSession }
}

const trigger = () => container.querySelector('button') as HTMLButtonElement
const toggle = () => document.querySelector('input[role="switch"]') as HTMLInputElement
const buttonWith = (text: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === text)
const click = (el: HTMLElement) => act(async () => el.click())

describe('RemoteButton', () => {
  it('leads to the settings while the computer is not linked', async () => {
    const { onOpenSettings } = await render(status({ state: 'unlinked', host: undefined }))
    await click(trigger())
    expect(toggle()).toBeNull()
    await click(buttonWith('Link…')!)
    expect(onOpenSettings).toHaveBeenCalledOnce()
  })

  it('switches this session on and off', async () => {
    const { setRemoteSession } = await render(status())
    await click(trigger())
    expect(toggle().checked).toBe(false)
    expect(buttonWith('Copy link')).toBeUndefined()
    await click(toggle())
    expect(setRemoteSession).toHaveBeenLastCalledWith('a1', true)
    expect(toggle().checked).toBe(true)
    expect(trigger().textContent).toBe('Remote')
    await click(toggle())
    expect(setRemoteSession).toHaveBeenLastCalledWith('a1', false)
  })

  it('stays off for a session that is not shared while another one is', async () => {
    await render(shared(), {}, 'b2')
    expect(trigger().classList.contains('on')).toBe(false)
  })

  it('shows who is watching and copies the link', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    await render(shared({ watching: { a1: 2 } }))
    await click(trigger())
    expect(document.body.textContent).toContain('screens watching: 2')
    await click(buttonWith('Copy link')!)
    expect(writeText).toHaveBeenCalledWith('https://chat.example.com/remote/d/a1')
  })

  it('warns only when commands run without asking', async () => {
    await render(status(), { bashAllowed: true })
    await click(trigger())
    expect(document.querySelector('.remote-menu-warning')).not.toBeNull()
  })

  it('shows a lost connection without switching the session off', async () => {
    await render(shared())
    await act(async () => push(shared({ state: 'offline' })))
    expect(trigger().className).toContain('waiting')
    await click(trigger())
    expect(toggle().checked).toBe(true)
    expect(document.body.textContent).toContain('Reconnecting…')
  })

  it('says so when the switch was not accepted', async () => {
    const { setRemoteSession } = await render(status())
    setRemoteSession.mockResolvedValueOnce(status())
    await click(trigger())
    await click(toggle())
    expect(document.querySelector('[role="alert"]')).not.toBeNull()
  })

  it('is disabled for a draft', async () => {
    await render(status(), {}, DRAFT_SESSION_ID)
    expect(trigger().disabled).toBe(true)
    expect(trigger().title).toBe('Send a message first')
  })
})
