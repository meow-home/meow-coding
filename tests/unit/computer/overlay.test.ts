import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DriverError, type DesktopDriver } from '../../../src/main/computer/driver-protocol'
import { TRAVEL_MS, WindowOverlay, type OverlayView } from '../../../src/main/computer/overlay'

let enabled: boolean
let visible: boolean
let gone: boolean
let placed: Array<{ windowId: string; overlayId: string }>
let surfaces: Array<{ id: string; views: OverlayView[]; destroyed: boolean }>
let overlay: WindowOverlay

const target = { windowId: '1', app: 'Notepad', summary: 'Save' }
const last = (i = 0): OverlayView | undefined => surfaces[i].views.at(-1)

beforeEach(() => {
  vi.useFakeTimers()
  enabled = true
  visible = true
  gone = false
  placed = []
  surfaces = []
  const driver = {
    call: async (_method: string, params: { windowId: string; overlayId: string }) => {
      placed.push(params)
      if (gone) throw new DriverError('gone', 'the window is closed')
      return { visible, offset: { x: 7, y: 0 } }
    },
    dispose: async () => {}
  } as unknown as DesktopDriver
  overlay = new WindowOverlay({
    driver,
    enabled: () => enabled,
    createSurface: () => {
      const surface = { id: `s${surfaces.length}`, views: [] as OverlayView[], destroyed: false }
      surfaces.push(surface)
      return { id: surface.id, ready: Promise.resolve(), render: view => surface.views.push(view), destroy: () => { surface.destroyed = true } }
    },
    log: () => {}
  })
})

afterEach(() => {
  overlay.dispose()
  vi.useRealTimers()
})

describe('WindowOverlay', () => {
  it('waits for the pointer to arrive, in pixels of the drawing', async () => {
    let arrived = false
    void overlay.point('a', target, { x: 107, y: 50 }).then(() => { arrived = true })
    await vi.advanceTimersByTimeAsync(TRAVEL_MS - 50)
    expect(last()).toMatchObject({ visible: true, app: 'Notepad', summary: 'Save', pointer: { x: 100, y: 50 } })
    expect(arrived).toBe(false)
    await vi.advanceTimersByTimeAsync(100)
    expect(arrived).toBe(true)
  })

  it('does not delay an action nobody can see, or one that was stopped', async () => {
    visible = false
    await overlay.point('a', target, { x: 1, y: 1 })
    expect(last()?.pointer).toBeUndefined()
    visible = true
    const abort = new AbortController()
    const moving = overlay.point('a', target, { x: 1, y: 1 }, abort.signal)
    await vi.advanceTimersByTimeAsync(10)
    abort.abort()
    await moving
  })

  it('follows the window, and ends with it', async () => {
    overlay.show('a', target)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(placed.length).toBeGreaterThan(5)
    expect(surfaces[0].views).toHaveLength(1)
    gone = true
    await vi.advanceTimersByTimeAsync(200)
    expect(surfaces[0].destroyed).toBe(true)
    const calls = placed.length
    await vi.advanceTimersByTimeAsync(1_000)
    expect(placed).toHaveLength(calls)
  })

  it('has one drawing per session and forgets the pointer in another window', async () => {
    void overlay.point('a', target, { x: 107, y: 50 })
    await vi.advanceTimersByTimeAsync(500)
    overlay.show('a', { windowId: '2', app: 'Excel' })
    overlay.show('b', target)
    await vi.advanceTimersByTimeAsync(200)
    expect(surfaces).toHaveLength(2)
    expect(last()).toMatchObject({ app: 'Excel', summary: '', visible: true })
    expect(last()?.pointer).toBeUndefined()
    overlay.hide('a')
    expect(surfaces.map(s => s.destroyed)).toEqual([true, false])
  })

  it('goes away when it is turned off', async () => {
    overlay.show('a', target)
    await vi.advanceTimersByTimeAsync(50)
    enabled = false
    await vi.advanceTimersByTimeAsync(1_200)
    expect(surfaces[0].destroyed).toBe(true)
    await overlay.point('a', target, { x: 1, y: 1 })
    expect(surfaces).toHaveLength(1)
  })
})
