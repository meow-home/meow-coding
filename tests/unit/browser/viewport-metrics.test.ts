import { describe, expect, it } from 'vitest'
import { ViewportMetrics, type ViewportMode } from '../../../src/main/browser/viewport-metrics'

interface Call { mode: ViewportMode; resolve: () => void; reject: (err: Error) => void }

function setup(): { metrics: ViewportMetrics; calls: Call[]; modes: () => ViewportMode[] } {
  const calls: Call[] = []
  const metrics = new ViewportMetrics(mode => new Promise((resolve, reject) => {
    calls.push({ mode, resolve, reject })
  }))
  return { metrics, calls, modes: () => calls.map(call => call.mode) }
}

const tick = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))

describe('ViewportMetrics', () => {
  it('applies a request once and skips a repeat of the same mode', async () => {
    const { metrics, calls, modes } = setup()
    const first = metrics.request('panel')
    calls[0].resolve()
    await first
    await metrics.request('panel')
    expect(modes()).toEqual(['panel'])
  })

  it('holds changes back during a navigation without blocking the caller', async () => {
    const { metrics, calls, modes } = setup()
    metrics.navigationStarted()
    await metrics.request('panel')
    await metrics.request('offscreen')
    await metrics.request('panel')
    expect(modes()).toEqual([])
    const settled = metrics.navigationSettled()
    expect(modes()).toEqual(['panel'])
    calls[0].resolve()
    await settled
  })

  it('starts a navigation only after the change in flight', async () => {
    const { metrics, calls, modes } = setup()
    void metrics.request('panel')
    let began = false
    const begin = metrics.beginNavigation().then(() => { began = true })
    await tick()
    expect(began).toBe(false)
    calls[0].resolve()
    await begin
    await metrics.request('offscreen')
    expect(modes()).toEqual(['panel'])
  })

  it('never overlaps two changes and ends on the last requested mode', async () => {
    const { metrics, calls, modes } = setup()
    void metrics.request('panel')
    const last = metrics.request('offscreen')
    expect(modes()).toEqual(['panel'])
    calls[0].resolve()
    await tick()
    expect(modes()).toEqual(['panel', 'offscreen'])
    calls[1].resolve()
    await last
  })

  it('settles when the change fails and applies it again on the next sync', async () => {
    const { metrics, calls, modes } = setup()
    const failed = metrics.request('panel')
    calls[0].reject(new Error('the page crashed'))
    await failed
    const retried = metrics.sync()
    expect(modes()).toEqual(['panel', 'panel'])
    calls[1].resolve()
    await retried
  })

  it('applies again when invalidated, also during a change', async () => {
    const { metrics, calls, modes } = setup()
    const done = metrics.request('panel')
    metrics.invalidate()
    calls[0].resolve()
    await tick()
    expect(modes()).toEqual(['panel', 'panel'])
    calls[1].resolve()
    await done
  })
})
