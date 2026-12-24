import { EventEmitter } from 'node:events'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import kill from 'tree-kill'
import { buildShellCommand } from './tools/bash'

export interface BgDataEvent { id: string; chunk: string }
export interface BgStartEvent { id: string; agentId: string }
export interface BgExitEvent { id: string; exitCode: number | null }

export interface BgExitInfo {
  id: string
  agentId: string
  sessionId: string
  command: string
  exitCode: number | null
}

export interface BackgroundProcessStoreOpts {
  getSessionId: (agentId: string) => string
  onExit: (info: BgExitInfo) => void
  maxPerAgent?: number
  maxBufferBytes?: number
  maxBufferLines?: number
}

interface Entry {
  id: string
  agentId: string
  sessionId: string
  command: string
  cwd: string
  startedAt: number
  endedAt?: number
  child: ChildProcess
  status: 'running' | 'exited'
  exitCode: number | null
  buffer: string
  readOffset: number
  truncatedMarked: boolean
}

const DEFAULT_MAX_PER_AGENT = 10
const DEFAULT_MAX_BYTES = 256 * 1024
const DEFAULT_MAX_LINES = 2000
const EXITED_TTL_MS = 5 * 60_000

export class BackgroundProcessStore extends EventEmitter {
  private entries = new Map<string, Entry>()

  constructor(private opts: BackgroundProcessStoreOpts) {
    super()
    // Many monitors may subscribe to one store; lift the 10-listener warning cap.
    this.setMaxListeners(0)
  }

  /** Read-only view of a process for observers (monitors), without touching readOffset. */
  inspect(id: string): { status: 'running' | 'exited'; exitCode: number | null; buffer: string; command: string } | undefined {
    const e = this.entries.get(id)
    return e ? { status: e.status, exitCode: e.exitCode, buffer: e.buffer, command: e.command } : undefined
  }

  private get maxPerAgent(): number { return this.opts.maxPerAgent ?? DEFAULT_MAX_PER_AGENT }
  private get maxBytes(): number { return this.opts.maxBufferBytes ?? DEFAULT_MAX_BYTES }
  private get maxLines(): number { return this.opts.maxBufferLines ?? DEFAULT_MAX_LINES }

  count(agentId: string): number {
    let n = 0
    for (const e of this.entries.values()) if (e.agentId === agentId && e.status === 'running') n++
    return n
  }

  list(agentId: string): { id: string; command: string; cwd: string; startedAt: number; endedAt?: number; status: 'running' | 'exited'; exitCode: number | null }[] {
    const out: { id: string; command: string; cwd: string; startedAt: number; endedAt?: number; status: 'running' | 'exited'; exitCode: number | null }[] = []
    for (const e of this.entries.values()) {
      if (e.agentId === agentId) {
        out.push({ id: e.id, command: e.command, cwd: e.cwd, startedAt: e.startedAt, endedAt: e.endedAt, status: e.status, exitCode: e.exitCode })
      }
    }
    return out
  }

  start(agentId: string, command: string, cwd: string): { id: string } | { error: string } {
    if (!command || typeof command !== 'string') return { error: 'bash: missing "command" (string)' }
    if (this.count(agentId) >= this.maxPerAgent) {
      return { error: `bash: too many background processes (max ${this.maxPerAgent}). Stop one with kill_shell first.` }
    }
    const dir = existsSync(cwd) ? cwd : homedir()
    const resolved = buildShellCommand(command, dir)
    const child = spawn(resolved.command, resolved.args, {
      cwd: dir,
      env: process.env as Record<string, string>,
      windowsHide: true,
      windowsVerbatimArguments: resolved.verbatim ?? false
    })
    return { id: this.track({ agentId, command, cwd: dir, child, startedAt: Date.now() }) }
  }

  /**
   * Takes over a foreground command that outlived its timeout. `output` is what the caller already
   * returned to the model: it stays visible in the buffer but does not count as unread.
   */
  adopt(
    agentId: string,
    proc: { child: ChildProcess; command: string; cwd: string; startedAt: number; output: string }
  ): { id: string } | { error: string } {
    if (this.count(agentId) >= this.maxPerAgent) {
      return { error: `bash: too many background processes (max ${this.maxPerAgent}). Stop one with kill_shell first.` }
    }
    return { id: this.track({ agentId, ...proc }) }
  }

  private track(proc: {
    agentId: string; command: string; cwd: string; child: ChildProcess; startedAt: number; output?: string
  }): string {
    const { agentId, command, cwd, child, startedAt, output = '' } = proc
    const id = randomUUID().slice(0, 8)
    const entry: Entry = {
      id, agentId, sessionId: this.opts.getSessionId(agentId), command, cwd, startedAt,
      child, status: 'running', exitCode: null, buffer: '', readOffset: 0, truncatedMarked: false
    }
    this.entries.set(id, entry)
    this.emit('start', { id, agentId })
    if (output) {
      this.appendOutput(entry, output)
      entry.readOffset = entry.buffer.length
    }
    const append = (d: Buffer) => this.appendOutput(entry, d.toString())
    child.stdout?.on('data', append)
    child.stderr?.on('data', append)
    child.on('error', (err) => this.appendOutput(entry, `\n[error] ${err.message}\n`))
    child.on('close', (code) => {
      entry.status = 'exited'
      entry.endedAt = Date.now()
      entry.exitCode = code
      this.opts.onExit({ id, agentId, sessionId: entry.sessionId, command, exitCode: code })
      this.emit('exit', { id, exitCode: code })
      const timer = setTimeout(() => this.entries.delete(id), EXITED_TTL_MS)
      timer.unref?.()
    })
    return id
  }

  private appendOutput(entry: Entry, text: string): void {
    this.emit('data', { id: entry.id, chunk: text })
    entry.buffer += text
    const marker = '[…truncated…]\n'
    // The marker is anchored at the oldest position, so a plain front `slice`
    // would evict it on the very next chunk, leaving only the read/timing race
    // to observe it. Reserve its bytes and re-anchor it after each front trim.
    const markerBytes = entry.truncatedMarked ? marker.length : 0
    let dropped = 0
    if (entry.buffer.length - markerBytes > this.maxBytes) {
      const d = entry.buffer.length - markerBytes - this.maxBytes
      entry.buffer = entry.buffer.slice(markerBytes + d)
      if (entry.truncatedMarked) entry.buffer = marker + entry.buffer
      dropped += d
    }
    const lines = entry.buffer.split('\n')
    if (lines.length > this.maxLines) {
      const kept = lines.slice(lines.length - this.maxLines).join('\n')
      dropped += entry.buffer.length - kept.length
      entry.buffer = kept
    }
    if (dropped > 0) {
      if (!entry.truncatedMarked) {
        entry.buffer = marker + entry.buffer
        entry.truncatedMarked = true
        entry.readOffset = 0
      } else {
        entry.readOffset = Math.max(0, entry.readOffset - dropped)
      }
    }
  }

  readNew(id: string, filter?: string): { text: string; status: 'running' | 'exited'; exitCode: number | null } | { error: string } {
    const entry = this.entries.get(id)
    if (!entry) return { error: `bash_output: unknown id "${id}"` }
    let text = entry.buffer.slice(entry.readOffset)
    entry.readOffset = entry.buffer.length
    if (filter) {
      let re: RegExp
      try { re = new RegExp(filter) } catch { return { error: 'bash_output: invalid filter regex' } }
      text = text.split('\n').filter(l => re.test(l)).join('\n')
    }
    // Do not delete an exited entry on read: bash_output may be called more
    // than once (the agent re-checks after the exit notice), and a second read
    // should return "no new output, exited" rather than "unknown id". The TTL
    // timer scheduled on exit is the sole reaper, so the buffer still can't leak.
    return { text, status: entry.status, exitCode: entry.exitCode }
  }

  /**
   * Resolves when the shell has unread output, exits, `ms` elapses, or `signal`
   * aborts — whichever comes first. Lets bash_output block like Codex's
   * yield_time instead of forcing the model into a tight polling loop.
   */
  waitForNew(id: string, ms: number, signal?: AbortSignal): Promise<void> {
    const entry = this.entries.get(id)
    if (!entry || entry.status === 'exited' || entry.buffer.length > entry.readOffset || ms <= 0 || signal?.aborted) {
      return Promise.resolve()
    }
    return new Promise<void>(resolve => {
      const finish = (): void => {
        clearTimeout(timer)
        this.off('data', onData)
        this.off('exit', onExit)
        signal?.removeEventListener('abort', finish)
        resolve()
      }
      // 'data' fires before the chunk is buffered; the awaiting caller resumes
      // on a later microtask, after appendOutput has finished.
      const onData = (e: BgDataEvent): void => { if (e.id === id) finish() }
      const onExit = (e: BgExitEvent): void => { if (e.id === id) finish() }
      const timer = setTimeout(finish, ms)
      this.on('data', onData)
      this.on('exit', onExit)
      signal?.addEventListener('abort', finish, { once: true })
    })
  }

  kill(id: string): { killed: boolean } | { error: string } {
    const entry = this.entries.get(id)
    if (!entry) return { error: `kill_shell: unknown id "${id}"` }
    if (entry.status === 'exited') return { killed: false }
    if (entry.child.pid) { try { kill(entry.child.pid) } catch { /* already dead */ } }
    return { killed: true }
  }

  killAllForAgent(agentId: string): void {
    for (const e of this.entries.values()) {
      if (e.agentId === agentId && e.status === 'running' && e.child.pid) {
        try { kill(e.child.pid) } catch { /* already dead */ }
      }
    }
  }

  killAll(): void {
    for (const e of this.entries.values()) {
      if (e.status === 'running' && e.child.pid) {
        try { kill(e.child.pid) } catch { /* already dead */ }
      }
    }
  }
}
