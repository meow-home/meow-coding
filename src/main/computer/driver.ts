import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import {
  DriverError, PROTOCOL_VERSION,
  type DesktopDriver, type DriverErrorCode, type DriverEvent, type DriverMethod, type DriverMethods
} from './driver-protocol'

export const DRIVER_TIMEOUT_MS = 10_000
export const DRIVER_IDLE_MS = 300_000

const EXIT_GRACE_MS = 1_000

export interface HelperDriverOptions {
  file: string
  args?: string[]
  log: (message: string) => void
  timeoutMs?: number
  idleMs?: number
}

export function desktopHelperPath(env: { packaged: boolean; resourcesPath: string; appPath: string }): string {
  const dir = env.packaged
    ? path.join(env.resourcesPath, 'desktop-helper')
    : path.join(env.appPath, 'out', 'desktop-helper', 'win32-x64')
  return path.join(dir, 'meow-desktop.exe')
}

interface Pending { id: number; resolve: (value: unknown) => void; reject: (err: DriverError) => void }

/** One run of the helper. After it ended, every request on it is rejected. */
class HelperProcess {
  readonly proc: ChildProcessWithoutNullStreams
  ended: DriverError | null = null
  private pending: Pending | null = null
  private buffer = ''
  private nextId = 1

  constructor(private options: HelperDriverOptions, private emit: (event: DriverEvent) => void) {
    this.proc = spawn(options.file, options.args ?? [], { stdio: 'pipe', windowsHide: true })
    this.proc.stdout.setEncoding('utf8')
    this.proc.stdout.on('data', (chunk: string) => this.receive(chunk))
    this.proc.stderr.setEncoding('utf8')
    this.proc.stderr.on('data', (chunk: string) => options.log(`desktop helper: ${chunk.trim().slice(0, 2_000)}`))
    // Writing to a helper that just died; 'exit' reports it.
    this.proc.stdin.on('error', () => {})
    this.proc.on('error', err => this.end(new DriverError('exited', `computer use helper failed: ${err.message}`)))
    this.proc.on('exit', code => this.end(new DriverError('exited', `computer use helper stopped (code ${code})`)))
  }

  request(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    if (this.ended) return Promise.reject(this.ended)
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.end(new DriverError('timeout', 'app not responding'))
        this.proc.kill()
      }, timeoutMs)
      const settle = <T>(fn: (value: T) => void) => (value: T): void => {
        clearTimeout(timer)
        this.pending = null
        fn(value)
      }
      this.pending = { id, resolve: settle(resolve), reject: settle(reject) }
      this.proc.stdin.write(`${JSON.stringify({ id, method, params })}\n`)
    })
  }

  /**
   * Only the helper itself is killed, never its process tree: an app the user
   * works in can be its child after `app.launch`.
   */
  stop(): Promise<void> {
    this.end(new DriverError('exited', 'computer use helper was stopped'))
    if (this.proc.exitCode !== null || this.proc.signalCode !== null || this.proc.pid === undefined) return Promise.resolve()
    return new Promise(resolve => {
      const timer = setTimeout(() => this.proc.kill(), EXIT_GRACE_MS)
      this.proc.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
      this.proc.stdin.end()
    })
  }

  private end(reason: DriverError): void {
    if (this.ended) return
    this.ended = reason
    this.pending?.reject(reason)
    this.emit('exited')
  }

  private receive(chunk: string): void {
    this.buffer += chunk
    const lines = this.buffer.split('\n')
    this.buffer = lines.pop()!
    for (const line of lines) if (line.trim()) this.handle(line)
  }

  private handle(line: string): void {
    let message: { event?: string; id?: number; ok?: boolean; result?: unknown; error?: { code: DriverErrorCode; message: string } }
    try {
      message = JSON.parse(line)
    } catch {
      this.options.log(`desktop helper: skipped a line that is not JSON (${line.length} characters)`)
      return
    }
    if (message?.event === 'escape') return this.emit('escape')
    if (!this.pending || message?.id !== this.pending.id) return
    if (message.ok) this.pending.resolve(message.result)
    else this.pending.reject(new DriverError(message.error?.code ?? 'failed', message.error?.message ?? 'unknown error'))
  }
}

/** Starts the helper on demand and runs one request at a time. */
export class HelperDriver implements DesktopDriver {
  private helper: HelperProcess | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private idle: NodeJS.Timeout | null = null
  private disposed = false
  /** Between `control.start` and `control.stop`. Stopping the helper would end full control. */
  private inControl = false
  private listeners: Array<(event: DriverEvent) => void> = []

  constructor(private options: HelperDriverOptions) {}

  onEvent(listener: (event: DriverEvent) => void): void {
    this.listeners.push(listener)
  }

  call<M extends DriverMethod>(method: M, params: DriverMethods[M]['params'], signal?: AbortSignal): Promise<DriverMethods[M]['result']> {
    const aborted = (): DriverError => new DriverError('aborted', 'stopped')
    if (signal?.aborted) return Promise.reject(aborted())
    // The caller is released on abort, while the queue still waits for the
    // helper, which cannot interrupt a call it has started.
    const run = this.queue.then(() => {
      if (signal?.aborted) throw aborted()
      return this.send(method, params)
    })
    this.queue = run.catch(() => {})
    return new Promise((resolve, reject) => {
      const onAbort = (): void => reject(aborted())
      signal?.addEventListener('abort', onAbort, { once: true })
      run.then(value => resolve(value as DriverMethods[M]['result']), reject)
        .finally(() => signal?.removeEventListener('abort', onAbort))
    })
  }

  async dispose(): Promise<void> {
    this.disposed = true
    await this.stop()
  }

  private async send(method: string, params: unknown): Promise<unknown> {
    if (this.idle) clearTimeout(this.idle)
    try {
      const helper = await this.start()
      if (method === 'control.start') this.inControl = true
      if (method === 'control.stop') this.inControl = false
      return await helper.request(method, params, this.options.timeoutMs ?? DRIVER_TIMEOUT_MS)
    } finally {
      if (!this.inControl) this.idle = setTimeout(() => void this.stop(), this.options.idleMs ?? DRIVER_IDLE_MS)
      this.idle?.unref()
    }
  }

  private async start(): Promise<HelperProcess> {
    if (this.disposed) throw new DriverError('exited', 'computer use helper was stopped')
    if (this.helper && !this.helper.ended) return this.helper
    if (!existsSync(this.options.file)) throw new DriverError('not-installed', 'computer use helper is not installed')
    const helper = new HelperProcess(this.options, event => {
      if (event === 'exited') this.inControl = false
      for (const listener of this.listeners) listener(event)
    })
    this.helper = helper
    const { protocol } = await helper.request('hello', {}, this.options.timeoutMs ?? DRIVER_TIMEOUT_MS) as { protocol: number }
    if (protocol !== PROTOCOL_VERSION) {
      void this.stop()
      throw new DriverError('version', `computer use helper has version ${protocol}, but Meow needs version ${PROTOCOL_VERSION}; reinstall Meow`)
    }
    return helper
  }

  private async stop(): Promise<void> {
    if (this.idle) clearTimeout(this.idle)
    const helper = this.helper
    this.helper = null
    await helper?.stop()
  }
}
