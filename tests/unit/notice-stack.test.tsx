// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import NoticeStack from '../../src/renderer/src/components/NoticeStack'
import { gitSyncTitle } from '../../src/renderer/src/components/chat/BranchChip'
import type { BrowserStatusInfo } from '../../src/shared/browser-types'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })

describe('NoticeStack', () => {
  let host: HTMLDivElement
  let root: Root
  beforeEach(() => {
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })

  const titles = async (browser: Partial<BrowserStatusInfo>, chromeNeeded: boolean, updateVersion: string | null) => {
    const noop = () => {}
    await act(async () => root.render(createElement(NoticeStack, {
      browser: browser as BrowserStatusInfo, chromeNeeded, updateVersion, layoutKey: '',
      onOpenBrowserSettings: noop, onDismissChrome: noop, onRestart: noop, onOpenUpdate: noop, onDismissUpdate: noop
    })))
    return [...host.querySelectorAll('.notice-title')].map(n => n.textContent)
  }

  it('shows nothing until something needs the user', async () => {
    expect(await titles({ paired: false }, false, null)).toEqual([])
    expect(await titles({ paired: false }, true, '1.0.0')).toEqual(['Update ready', 'The agent needs Chrome'])
  })

  it('drops the Chrome notice once an extension is connected', async () => {
    expect(await titles({ paired: true }, true, null)).toEqual([])
  })

  it('shows only the approval while an extension waits, and approves that id', async () => {
    const approveBrowserExtension = vi.fn(async () => {})
    ;(window as unknown as { api: unknown }).api = { approveBrowserExtension }
    const pendingExtension = { extensionId: 'abc' } as BrowserStatusInfo['pendingExtension']
    expect(await titles({ paired: false, pendingExtension }, true, '1.0.0')).toEqual(['Chrome wants to connect'])
    await act(async () => host.querySelector<HTMLButtonElement>('.notice .btn.primary')!.click())
    expect(approveBrowserExtension).toHaveBeenCalledWith('abc')
  })
})

describe('gitSyncTitle', () => {
  const git = { branch: 'main', upstream: 'origin/main', ahead: 0, behind: 0, dirtyCount: 0 }
  const t = ((key: string, vars?: Record<string, unknown>) =>
    key.replace(/\{(\w+)\}/g, (_m, name: string) => String(vars?.[name]))) as never
  it('reads branch, sync state and changed files', () => {
    expect(gitSyncTitle(git as never, t)).toBe('main · up to date with origin/main')
    expect(gitSyncTitle({ ...git, ahead: 2, dirtyCount: 3 } as never, t))
      .toBe('main · 2 commit(s) not pushed to origin/main · 3 changed file(s)')
    expect(gitSyncTitle({ ...git, upstream: null } as never, t)).toContain('not published')
  })
})
