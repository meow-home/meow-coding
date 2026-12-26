import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatEvent, ChatTranscriptItem } from '../../src/shared/types'
import type { DesktopFrame } from '../../src/shared/remote-protocol'
import { DELTA_MERGE_MS, EventTap } from '../../src/main/remote/event-tap'

beforeEach(() => { vi.useFakeTimers({ now: 1000 }) })
afterEach(() => { vi.useRealTimers() })

function setup() {
  const sent: DesktopFrame[] = []
  const net = { ok: true }
  const shared = new Set(['s1', 's2'])
  const tap = new EventTap({ isShared: id => shared.has(id), congested: () => !net.ok, send: f => { if (net.ok) sent.push(f); return net.ok } })
  const text = (delta: string, agentId = 's1'): void => tap.push({ type: 'text-delta', agentId, delta })
  const watch = (...ids: string[]): void => tap.setWatched(ids.map(id => ({ id, screens: 1 })))
  const take = (): unknown[] => sent.splice(0).map(f => f.t === 'event' ? [f.sessionId, f.seq, f.event.type, 'delta' in f.event ? f.event.delta : undefined] : [f.t, 'sessionId' in f ? f.sessionId : ''])
  return { tap, net, shared, text, watch, take }
}
const started: ChatEvent = { type: 'turn-started', agentId: 's1' }

describe('EventTap', () => {
  it('sends nothing for a session nobody watches, or that is not shared', () => {
    const { tap, shared, watch, take } = setup()
    tap.push(started)
    watch('s1')
    shared.delete('s1')
    tap.push(started)
    vi.runAllTimers()
    expect(take()).toEqual([])
    expect(tap.screens()).toEqual({})
  })

  it('merges text, keeps the order and leaves no gap in the numbers', () => {
    const { tap, text, watch, take } = setup()
    watch('s1', 's2')
    text('a'); text('b'); text('x', 's2')
    tap.push({ type: 'usage', agentId: 's1', tokens: { input: 1, output: 1 }, sessionCost: 0, sessionTokens: { input: 1, output: 1 } })
    tap.push({ type: 'reasoning-delta', agentId: 's1', delta: 'r' })
    tap.push({ type: 'done', agentId: 's1', reason: 'complete' })
    vi.advanceTimersByTime(DELTA_MERGE_MS)
    expect(take()).toEqual([
      ['s1', 1, 'text-delta', 'ab'], ['s1', 2, 'reasoning-delta', 'r'], ['s1', 3, 'done', undefined], ['s2', 1, 'text-delta', 'x']
    ])
  })

  it('sends merged text before a state is read', () => {
    const { tap, text, watch, take } = setup()
    watch('s1')
    text('a')
    expect(tap.snapshotSeq('s1')).toBe(1)
    expect(take()).toEqual([['s1', 1, 'text-delta', 'a']])
    vi.runAllTimers()
    expect(take()).toEqual([])
  })

  it('asks for one reload per session once the connection has room again', () => {
    const { tap, net, text, watch, take } = setup()
    watch('s1', 's2')
    net.ok = false
    for (let i = 0; i < 5; i++) { tap.push(started); text('x', 's2'); vi.advanceTimersByTime(DELTA_MERGE_MS) }
    vi.advanceTimersByTime(1000)
    net.ok = true
    vi.advanceTimersByTime(250)
    expect(take()).toEqual([['resync', 's1'], ['resync', 's2']])
    tap.push(started)
    expect(take()).toEqual([['s1', 1, 'turn-started', undefined]])
    vi.advanceTimersByTime(1000)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reloads the page when a step is taken back', () => {
    const { tap, text, watch, take } = setup()
    watch('s1')
    text('loop loop')
    tap.push({ type: 'step-discarded', agentId: 's1', reason: 'repetition' })
    vi.runAllTimers()
    expect(take()).toEqual([['resync', 's1']])
  })

  it('drops waiting text when nobody watches any more or the session is switched off', () => {
    const { tap, text, watch, take } = setup()
    watch('s1', 's2')
    text('a'); text('b', 's2')
    watch('s2')
    tap.forget('s2')
    vi.runAllTimers()
    expect(take()).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('starts the numbers over on a new connection', () => {
    const { tap, watch, take } = setup()
    watch('s1'); tap.push(started)
    tap.reset()
    tap.push(started)
    watch('s1'); tap.push(started)
    expect(take()).toEqual([['s1', 1, 'turn-started', undefined], ['s1', 1, 'turn-started', undefined]])
  })

  it('gives a page opened in the middle of a step what was written so far', () => {
    const { tap, text } = setup()
    const call = { id: 'c1', tool: 'bash', input: {}, permission: 'pending' as const }
    tap.push({ type: 'step-start', agentId: 's1', step: 1 })
    text('half an ')
    text('answer')
    tap.push({ type: 'tool-start', agentId: 's1', call })
    const live = tap.liveItems('s1', [])
    expect(live).toMatchObject([{ kind: 'message', message: { id: 'live:1000', text: 'half an answer' } }, { kind: 'tool', tool: { id: 'c1' } }])

    const stored: ChatTranscriptItem[] = [{ kind: 'message', message: { id: 'm', role: 'assistant', text: 'half an answer', createdAt: 1000 } }]
    expect(tap.liveItems('s1', stored)).toEqual([{ kind: 'tool', tool: call }])
    tap.push({ type: 'tool-result', agentId: 's1', call })
    expect(tap.liveItems('s1', stored)).toEqual([])
    tap.push({ type: 'done', agentId: 's1', reason: 'complete' })
    expect(tap.liveItems('s1', [])).toEqual([])
  })
})
