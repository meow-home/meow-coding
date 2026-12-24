import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { MAX_LONG_EDGE, MAX_PIXELS } from '../image-fit'
import type { CaptureFrame } from './coords'
import { DriverError, type DesktopDriver, type DriverMethods } from './driver-protocol'
import type { Rect } from './types'

const JPEG_QUALITY = 80

interface WindowView {
  owner: string
  /** Last picture this session got of the window. */
  frame?: CaptureFrame
  /** Session that read the numbers the helper currently has for the window's elements. */
  numberedFor?: string
  /** Where those elements are, relative to the window. */
  rects?: ReadonlyMap<number, Rect>
}

export type Capture = DriverMethods['window.capture']['result'] & { bytes: Uint8Array }

export type ScreenCapture = DriverMethods['screen.capture']['result'] & { bytes: Uint8Array }

type FileParams = Pick<DriverMethods['window.capture']['params'], 'path' | 'maxLongEdge' | 'maxPixels' | 'quality'>

/**
 * Takes pictures of windows and remembers what a session last saw of each. The
 * helper writes a picture to a file, which is deleted as soon as it was read.
 */
export class Captures {
  private views = new Map<string, WindowView>()
  private ready: Promise<void> | undefined

  constructor(private driver: DesktopDriver, private dir: string) {}

  /** A session starts to work with a window. The picture another one has of it is outdated from then on. */
  claim(windowId: string, owner: string): void {
    const view = this.views.get(windowId)
    if (view?.owner !== owner) this.views.set(windowId, { owner, numberedFor: view?.numberedFor, rects: view?.rects })
  }

  frame(windowId: string, owner: string): CaptureFrame | undefined {
    const view = this.views.get(windowId)
    return view?.owner === owner ? view.frame : undefined
  }

  setFrame(owner: string, frame: CaptureFrame): void {
    const { numberedFor, rects } = this.views.get(frame.windowId) ?? {}
    this.views.set(frame.windowId, { owner, frame, numberedFor, rects })
  }

  setNumbered(windowId: string, owner: string, elements: ReadonlyArray<{ n: number; rect: Rect }>): void {
    const rects = new Map(elements.map(e => [e.n, e.rect]))
    this.views.set(windowId, { owner, frame: this.frame(windowId, owner), numberedFor: owner, rects })
  }

  elementRect(windowId: string, n: number): Rect | undefined {
    return this.views.get(windowId)?.rects?.get(n)
  }

  /** Whether element numbers of the window mean what another session was shown. */
  isNumberedForOther(windowId: string, owner: string): boolean {
    const by = this.views.get(windowId)?.numberedFor
    return by !== undefined && by !== owner
  }

  /** Windows reuses the ids of closed windows. */
  keepOnly(open: ReadonlySet<string>): void {
    for (const id of [...this.views.keys()]) if (!open.has(id)) this.views.delete(id)
  }

  removeOwner(owner: string): void {
    for (const view of this.views.values()) if (view.owner === owner) delete view.frame
  }

  take(windowId: string, region: Rect | undefined, signal?: AbortSignal): Promise<Capture> {
    return this.shoot(file => this.driver.call('window.capture', { windowId, ...(region ? { region } : {}), ...file }), signal)
  }

  /** A part of the screen on which only the windows in `allow` can be seen. */
  takeScreen(region: Rect, allow: string[], known: string[], signal?: AbortSignal): Promise<ScreenCapture> {
    return this.shoot(file => this.driver.call('screen.capture', { region, allow, known, ...file }), signal)
  }

  private shoot<T>(capture: (file: FileParams) => Promise<T>, signal?: AbortSignal): Promise<T & { bytes: Uint8Array }> {
    // The helper finishes a capture it has started. The file is therefore
    // awaited and deleted even when the caller stops waiting.
    const work = this.toFile(capture)
    if (!signal) return work
    return new Promise((resolve, reject) => {
      const stop = (): void => reject(new DriverError('aborted', 'stopped'))
      if (signal.aborted) stop()
      signal.addEventListener('abort', stop, { once: true })
      void work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
    })
  }

  private async toFile<T>(capture: (file: FileParams) => Promise<T>): Promise<T & { bytes: Uint8Array }> {
    await (this.ready ??= this.emptyDir())
    const file = path.join(this.dir, `${randomUUID()}.jpg`)
    try {
      const result = await capture({ path: file, maxLongEdge: MAX_LONG_EDGE, maxPixels: MAX_PIXELS, quality: JPEG_QUALITY })
      return { ...result, bytes: await readFile(file) }
    } finally {
      await rm(file, { force: true }).catch(() => {})
    }
  }

  /** Removes pictures left behind by a crash. */
  private async emptyDir(): Promise<void> {
    await rm(this.dir, { recursive: true, force: true }).catch(() => {})
    await mkdir(this.dir, { recursive: true })
  }
}
