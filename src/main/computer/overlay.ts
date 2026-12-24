import type { DesktopDriver, OverlayPlace } from './driver-protocol'
import type { Point } from './types'

/** How long the pointer takes to its next target. Actions wait for it. */
export const TRAVEL_MS = 350
const TRACK_MS = 100
/** The setting is read from disk, so not in every round. */
const ROUNDS_PER_CHECK = 10
const READY_MS = 1_500

export interface OverlayTarget {
  windowId: string
  app: string
  /** What the model says it is doing. */
  summary?: string
}

/** What the drawing shows. Points are physical pixels from its top-left corner. */
export interface OverlayView {
  visible: boolean
  app: string
  summary: string
  pointer?: Point
  /** Raised with every press, so the same place can be pressed twice. */
  presses: number
}

/** A transparent window that lets every click through. */
export interface OverlaySurface {
  /** Window handle, as in `WindowInfo.id`. */
  id: string
  ready: Promise<void>
  render(view: OverlayView): void
  destroy(): void
}

/** Shows the user where a session works. It never changes or fails an action. */
export interface ActivityOverlay {
  show(owner: string, target: OverlayTarget): void
  /** Moves the pointer to a place in the window, and resolves when it has arrived. */
  point(owner: string, target: OverlayTarget, at: Point, signal?: AbortSignal): Promise<void>
  /** The pointer presses where it is. */
  press(owner: string): void
  hide(owner: string): void
  dispose(): void
}

interface Item { target: OverlayTarget; surface: OverlaySurface; view: OverlayView; rendered: string }

export interface WindowOverlayDeps {
  driver: DesktopDriver
  /** Read on every use, so a change applies at once. */
  enabled: () => boolean
  createSurface: () => OverlaySurface
  log: (message: string) => void
}

/**
 * One drawing per session, over the window it used last. The helper keeps it
 * directly above that window in the stacking order, so whatever covers the
 * window covers the drawing too.
 */
export class WindowOverlay implements ActivityOverlay {
  private items = new Map<string, Item>()
  private disposed = false

  constructor(private deps: WindowOverlayDeps) {}

  show(owner: string, target: OverlayTarget): void {
    if (this.disposed || !this.deps.enabled()) return this.hide(owner)
    const item = this.items.get(owner)
    if (!item) return this.open(owner, target)
    if (item.target.windowId !== target.windowId) {
      item.view.pointer = undefined
      item.view.visible = false
    }
    item.target = target
    Object.assign(item.view, { app: target.app, summary: target.summary ?? '' })
    this.render(item)
  }

  async point(owner: string, target: OverlayTarget, at: Point, signal?: AbortSignal): Promise<void> {
    this.show(owner, target)
    const item = this.items.get(owner)
    if (!item) return
    await waitFor(item.surface.ready, READY_MS, signal)
    const place = await this.place(owner, item, signal)
    // Nobody can see the pointer, so there is nothing to wait for.
    if (!place?.visible) return
    item.view.pointer = { x: at.x - place.offset.x, y: at.y - place.offset.y }
    this.render(item)
    await waitFor(undefined, TRAVEL_MS, signal)
  }

  press(owner: string): void {
    const item = this.items.get(owner)
    if (!item?.view.visible) return
    item.view.presses++
    this.render(item)
  }

  hide(owner: string): void {
    const item = this.items.get(owner)
    if (!item) return
    this.items.delete(owner)
    item.surface.destroy()
  }

  dispose(): void {
    this.disposed = true
    for (const owner of [...this.items.keys()]) this.hide(owner)
  }

  private open(owner: string, target: OverlayTarget): void {
    let surface: OverlaySurface
    try {
      surface = this.deps.createSurface()
    } catch (err) {
      this.deps.log(`overlay failed: ${err instanceof Error ? err.message : String(err)}`)
      return
    }
    const view: OverlayView = { visible: false, app: target.app, summary: target.summary ?? '', presses: 0 }
    const item: Item = { target, surface, view, rendered: '' }
    this.items.set(owner, item)
    void this.track(owner, item)
  }

  private async track(owner: string, item: Item): Promise<void> {
    await waitFor(item.surface.ready, READY_MS)
    for (let round = 1; this.items.get(owner) === item; round++) {
      if (round % ROUNDS_PER_CHECK === 0 && !this.deps.enabled()) return this.hide(owner)
      await this.place(owner, item)
      await waitFor(undefined, TRACK_MS)
    }
  }

  /** Puts the drawing over its window. Without the window, or without the helper, the drawing ends. */
  private async place(owner: string, item: Item, signal?: AbortSignal): Promise<OverlayPlace | undefined> {
    const { windowId } = item.target
    try {
      const place = await this.deps.driver.call('window.overlay', { windowId, overlayId: item.surface.id }, signal)
      // Another window may have become the target meanwhile.
      if (this.items.get(owner) !== item || item.target.windowId !== windowId) return undefined
      item.view.visible = place.visible
      this.render(item)
      return place
    } catch {
      if (!signal?.aborted && this.items.get(owner) === item && item.target.windowId === windowId) this.hide(owner)
      return undefined
    }
  }

  private render(item: Item): void {
    const text = JSON.stringify(item.view)
    if (text === item.rendered) return
    item.rendered = text
    item.surface.render({ ...item.view })
  }
}

/** Resolves with the promise, after the time, or on abort, whichever is first. */
function waitFor(promise: Promise<unknown> | undefined, ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const finish = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    if (signal?.aborted) return finish()
    signal?.addEventListener('abort', finish, { once: true })
    promise?.then(finish, finish)
  })
}
