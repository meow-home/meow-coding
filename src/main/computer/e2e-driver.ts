import { writeFileSync } from 'node:fs'
import { nativeImage } from 'electron'
import { PROTOCOL_VERSION, DriverError, type DesktopDriver, type DriverMethod, type DriverMethods, type ElementInfo, type WindowInfo } from './driver-protocol'

const WIDTH = 400
const HEIGHT = 300

const NOTEPAD: WindowInfo = {
  id: '1', title: 'note.txt - Notepad', exe: 'C:\\Windows\\notepad.exe', description: 'Notepad', pid: 1,
  bounds: { x: 0, y: 0, width: WIDTH, height: HEIGHT }, minimized: false, modal: false, elevated: false, console: false
}

const ELEMENTS: ElementInfo[] = [
  { n: 1, role: 'edit', name: 'Text', rect: { x: 0, y: 30, width: WIDTH, height: 200 }, interactive: true, enabled: true },
  { n: 2, role: 'button', name: 'Save', rect: { x: 300, y: 250, width: 80, height: 30 }, interactive: true, enabled: true }
]

/** A desktop with one app, for the e2e tests: they must not touch the real one. */
export class E2EDesktopDriver implements DesktopDriver {
  async call<M extends DriverMethod>(method: M, params: DriverMethods[M]['params'], signal?: AbortSignal): Promise<DriverMethods[M]['result']> {
    if (signal?.aborted) throw new DriverError('aborted', 'stopped')
    return this.answer(method, params) as DriverMethods[M]['result']
  }

  onEvent(): void {}

  async dispose(): Promise<void> {}

  private answer(method: DriverMethod, params: unknown): unknown {
    const window = { width: WIDTH, height: HEIGHT }
    switch (method) {
      case 'hello': return { protocol: PROTOCOL_VERSION }
      case 'apps.installed': return {
        apps: [
          { appId: 'notepad', name: 'Notepad', target: NOTEPAD.exe },
          { appId: 'paint', name: 'Paint', target: 'C:\\Windows\\mspaint.exe' }
        ]
      }
      case 'windows.list': return { windows: [NOTEPAD], idleMs: 60_000 }
      case 'window.capture': {
        const pixels = Buffer.alloc(WIDTH * HEIGHT * 4, 0xc0)
        writeFileSync((params as { path: string }).path, nativeImage.createFromBitmap(pixels, window).toJPEG(80))
        return { image: window, window, region: { x: 0, y: 0, ...window }, blank: false }
      }
      case 'window.elements': return { window, elements: ELEMENTS, complete: true, covered: false }
      case 'screen.state': return {
        windows: [NOTEPAD], foreground: NOTEPAD.id, displays: [{ id: '1', bounds: { x: 0, y: 0, ...window }, primary: true }], at: [NOTEPAD.id, NOTEPAD.id]
      }
      case 'screen.capture': {
        const pixels = Buffer.alloc(WIDTH * HEIGHT * 4, 0xc0)
        writeFileSync((params as { path: string }).path, nativeImage.createFromBitmap(pixels, window).toJPEG(80))
        return { image: window, region: { x: 0, y: 0, ...window }, masked: false, changed: false }
      }
      case 'windows.hide': return { hidden: [] }
      case 'window.activate': return { front: true }
      case 'window.overlay': return { visible: false, offset: { x: 0, y: 0 } }
      default: return { outcome: 'done', foregroundChanged: false }
    }
  }
}
