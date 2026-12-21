import { describe, expect, it } from 'vitest'
import {
  claimedTabIds, findSameUrlTab, MAX_MEOW_TABS, normalizeTabUrl, pickReusableTab, type PolicyTab
} from '../../../src/browser-extension/tab-policy'

function tab(id: number, url: string, extra: Partial<PolicyTab> = {}): PolicyTab {
  return { id, url, active: false, pinned: false, windowId: 1, lastAccessed: id * 100, ...extra }
}

describe('normalizeTabUrl', () => {
  it('drops the fragment and trailing slash but keeps the query', () => {
    expect(normalizeTabUrl('https://Example.com/a/?x=1#top')).toBe('https://example.com/a?x=1')
    expect(normalizeTabUrl('https://example.com/path/')).toBe('https://example.com/path')
    expect(normalizeTabUrl('https://example.com/')).toBe('https://example.com')
    expect(normalizeTabUrl(undefined)).toBe('')
  })
})

describe('findSameUrlTab', () => {
  it('finds a tab whose URL matches ignoring hash/trailing slash, skipping excluded and paused tabs', () => {
    const tabs = [
      tab(1, 'https://app.test/settings'),
      tab(2, 'https://app.test/settings#team'),
      tab(3, 'https://app.test/settings')
    ]
    expect(findSameUrlTab(tabs, 'https://app.test/settings')?.id).toBe(1)
    expect(findSameUrlTab(tabs, 'https://app.test/settings#other', { exclude: new Set([1]) })?.id).toBe(2)
    expect(findSameUrlTab(tabs, 'https://app.test/settings', { exclude: new Set([1, 2]), paused: new Set([3]) })).toBeUndefined()
  })
})

describe('pickReusableTab', () => {
  it('picks the least recently used idle tab in the preferred window', () => {
    const tabs = [
      tab(10, 'https://a.test', { lastAccessed: 300 }),
      tab(11, 'https://b.test', { lastAccessed: 100 }),
      tab(12, 'https://c.test', { active: true, lastAccessed: 50 }),
      tab(13, 'https://d.test', { pinned: true, lastAccessed: 10 }),
      tab(14, 'https://e.test', { windowId: 2, lastAccessed: 20 })
    ]
    expect(pickReusableTab(tabs, { preferWindowId: 1 })?.id).toBe(11)
    expect(pickReusableTab(tabs, { preferWindowId: 2 })?.id).toBe(14)
    expect(pickReusableTab(tabs, { exclude: new Set([11, 14]) })?.id).toBe(10)
  })

  it('never returns active, pinned, paused or excluded tabs', () => {
    const tabs = [
      tab(1, 'https://a.test', { active: true }),
      tab(2, 'https://b.test', { pinned: true }),
      tab(3, 'https://c.test')
    ]
    expect(pickReusableTab(tabs, { paused: new Set([3]) })).toBeUndefined()
    expect(pickReusableTab(tabs, { exclude: new Set([3]) })).toBeUndefined()
  })
})

describe('claimedTabIds', () => {
  it('collects working tabs of other owners only', () => {
    const claimed = claimedTabIds({ 'agent-1': 10, 'agent-2': 20, '': 30 }, 'agent-1')
    expect([...claimed].sort()).toEqual([20, 30])
  })

  it('caps the Meow group at a small, documented number', () => {
    expect(MAX_MEOW_TABS).toBeGreaterThanOrEqual(4)
    expect(MAX_MEOW_TABS).toBeLessThanOrEqual(8)
  })
})
