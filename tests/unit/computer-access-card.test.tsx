// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatEvent, ComputerAccessRequest, PendingPromptInfo } from '../../src/shared/types'
import ChatPanel from '../../src/renderer/src/components/chat/ChatPanel'
import { policyFor } from '../../src/main/computer/tiers'
import vi_ from '../../src/renderer/src/i18n/vi'

let root: ReturnType<typeof createRoot> | undefined

globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.ResizeObserver = class ResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

afterEach(() => {
  if (root) act(() => root?.unmount())
  root = undefined
  document.body.innerHTML = ''
})

const access: ComputerAccessRequest = {
  reason: 'Copy the **totals** <img src=x>',
  apps: [
    { id: 'excel', name: 'Excel', tier: 'full', icon: 'data:image/png;base64,AA==' },
    { id: 'code', name: 'Visual Studio Code', tier: 'click', warning: 'A click can run code.' },
    { id: 'chrome', name: 'Google Chrome', tier: 'view' }
  ]
}

async function mount(pending: PendingPromptInfo | null) {
  const events: { current?: (e: ChatEvent) => void } = {}
  const respondPrompt = vi.fn(async () => undefined)
  const lists = ['getAgentVariants', 'getChatTodos', 'listCommands', 'listModels', 'listSubagents']
  window.api = new Proxy({}, {
    get: (_target, key: string) => {
      if (key === 'listChatTranscript') return async () => ({ items: [], hasMore: false })
      if (key === 'onChatEvent') return (listener: (e: ChatEvent) => void) => { events.current = listener; return () => {} }
      if (lists.includes(key)) return async () => []
      if (key === 'getContextInfo') return async () => ({ limit: 128000, compactThreshold: 100000, sessionCost: 0 })
      if (key === 'isChatRunning') return async () => true
      if (key === 'getPendingPrompt') return async () => pending
      if (key === 'respondPrompt') return respondPrompt
      return async () => undefined
    }
  }) as Window['api']
  const container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => { root?.render(createElement(ChatPanel, { agentId: 'a1', cwd: 'C:/repo' })) })
  return { container, events, respondPrompt }
}

const card = (container: HTMLElement) => container.querySelector('.computer-access') as HTMLElement
const button = (container: HTMLElement, name: string) => card(container).querySelector(`button.${name}`) as HTMLButtonElement

describe('approval card for desktop apps', () => {
  it('shows the apps, and what the model wrote as plain text', async () => {
    const { container, events } = await mount(null)
    await act(async () => events.current?.({ type: 'prompt-request', agentId: 'a1', promptId: 'p1', kind: 'computer-access', access }))
    expect(container.querySelectorAll('.chat-prompt')).toHaveLength(1)
    expect(card(container).querySelector('.computer-access-reason')?.textContent).toBe(`Meow says${access.reason}`)
    expect(card(container).querySelectorAll('img')).toHaveLength(1)
    expect([...card(container).querySelectorAll('li')].map(li => li.textContent)).toEqual([
      'ExcelFull access', 'VVisual Studio CodeA click can run code.Click only', 'GGoogle ChromeView only'
    ])
  })

  it('says what full control means, also without new apps', async () => {
    const { container } = await mount({ promptId: 'p3', kind: 'computer-access', access: { reason: 'r', apps: [], fullControl: true } })
    expect(card(container).textContent).toContain('Press Esc at any time to stop')
    expect(card(container).querySelector('ul')).toBeNull()
    expect(document.activeElement).toBe(button(container, 'deny'))
    expect(button(container, 'allow').textContent).toBe('Let Meow take over')
  })

  it('starts on Deny and ignores the keys of the permission prompt', async () => {
    const { container, events, respondPrompt } = await mount(null)
    await act(async () => events.current?.({ type: 'prompt-request', agentId: 'a1', promptId: 'p1', kind: 'computer-access', access }))
    expect(document.activeElement).toBe(button(container, 'deny'))
    for (const key of ['1', '2', '3', 'ArrowRight', 'Tab']) {
      await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })) })
    }
    expect(respondPrompt).not.toHaveBeenCalled()
    await act(async () => button(container, 'deny').click())
    expect(respondPrompt).toHaveBeenCalledWith('a1', 'p1', { allow: false, text: undefined, always: false })
    expect(card(container)).toBeNull()
  })

  it('closes when the prompt is resolved elsewhere, but not for another prompt', async () => {
    const { container, events } = await mount({ promptId: 'p2', kind: 'computer-access', access })
    await act(async () => events.current?.({ type: 'prompt-resolved', agentId: 'a1', promptId: 'other' }))
    expect(card(container)).not.toBeNull()
    await act(async () => events.current?.({ type: 'prompt-resolved', agentId: 'a1', promptId: 'p2' }))
    expect(card(container)).toBeNull()
  })

  it('comes back after a remount and can be allowed', async () => {
    const { container, respondPrompt } = await mount({ promptId: 'p2', kind: 'computer-access', access })
    await act(async () => button(container, 'allow').click())
    expect(respondPrompt).toHaveBeenCalledWith('a1', 'p2', { allow: true, text: undefined, always: false })
  })

  it('has a translation for every warning', () => {
    for (const exe of ['code', 'explorer', 'regedit']) {
      const policy = policyFor({ id: exe, name: exe, exe: `C:\\x\\${exe}.exe` }, new Set())
      expect(vi_).toHaveProperty([policy.blocked ? '' : policy.warning!])
    }
    for (const key of ['View only', 'Click only', 'Full access', 'done', 'ineffective', 'unsupported', 'error', 'not executed']) {
      expect(vi_).toHaveProperty([key])
    }
  })
})
