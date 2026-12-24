import {
  DriverError,
  type DesktopDriver, type DriverMethod, type DriverMethods, type ElementInfo, type InstalledApp, type WindowInfo
} from '../../src/main/computer/driver-protocol'

type Handler<M extends DriverMethod> = (params: DriverMethods[M]['params']) => DriverMethods[M]['result'] | Promise<DriverMethods[M]['result']>

export function fakeWindow(id: string, exe: string, extra: Partial<WindowInfo> = {}): WindowInfo {
  return {
    id, exe, title: `Window ${id}`, bounds: { x: 100, y: 50, width: 800, height: 600 },
    minimized: false, modal: false, pid: 1000 + Number(id), elevated: false, console: false, ...extra
  }
}

export function fakeElement(n: number, role: string, name: string, extra: Partial<ElementInfo> = {}): ElementInfo {
  return { n, role, name, rect: { x: 10, y: 10 * n, width: 80, height: 8 }, interactive: true, enabled: true, ...extra }
}

/** Desktop in memory. Records every call; `on` replaces the answer of a method. */
export class FakeDesktopDriver implements DesktopDriver {
  calls: Array<{ method: DriverMethod; params: any }> = []
  installed: InstalledApp[] = []
  windows: WindowInfo[] = []
  elements: ElementInfo[] = []
  foreground: string | undefined
  idleMs = 60_000
  covered = false
  disposed = false
  private handlers: { [M in DriverMethod]?: Handler<M> } = {}

  on<M extends DriverMethod>(method: M, handler: Handler<M>): void {
    (this.handlers as Record<string, unknown>)[method] = handler
  }

  /** Calls that reach into an app, without the bookkeeping ones. */
  get actions(): string[] {
    return this.calls.map(c => c.method).filter(m => m !== 'windows.list' && m !== 'apps.installed')
  }

  async call<M extends DriverMethod>(method: M, params: DriverMethods[M]['params'], signal?: AbortSignal): Promise<DriverMethods[M]['result']> {
    if (signal?.aborted) throw new DriverError('aborted', 'stopped')
    this.calls.push({ method, params })
    const handler = this.handlers[method] as Handler<M> | undefined
    return handler ? await handler(params) : this.answer(method, params) as DriverMethods[M]['result']
  }

  async dispose(): Promise<void> {
    this.disposed = true
  }

  private answer(method: DriverMethod, params: any): unknown {
    switch (method) {
      case 'apps.installed': return { apps: this.installed }
      case 'app.launch': return { foregroundChanged: false }
      case 'windows.list': return { windows: this.windows, foreground: this.foreground, idleMs: this.idleMs }
      case 'window.capture': {
        const { width, height } = this.windows.find(w => w.id === params.windowId)!.bounds
        const region = params.region ?? { x: 0, y: 0, width, height }
        return { image: { width: region.width, height: region.height }, window: { width, height }, region, blank: false }
      }
      case 'window.elements': {
        const { width, height } = this.windows.find(w => w.id === params.windowId)!.bounds
        return { window: { width, height }, elements: this.elements, complete: true, covered: this.covered }
      }
      case 'window.menu': return params.path ? { outcome: 'done', foregroundChanged: false } : { outcome: 'done', foregroundChanged: false, items: ['File', 'Edit'] }
      default: return { outcome: 'done', foregroundChanged: false }
    }
  }
}
