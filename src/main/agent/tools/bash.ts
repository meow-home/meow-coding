import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import kill from 'tree-kill'
import { z } from 'zod'
import type { ToolDefinition, ToolRunResult } from './types'

interface BashInput {
  command: string
  timeoutMs?: number
  run_in_background?: boolean
}

const MAX_OUTPUT = 1024 * 1024

// Git Bash's bash.exe re-execs itself once before running the user's
// command, so the real process tree is bash.exe -> bash.exe -> command,
// not bash.exe -> command. tree-kill's single taskkill /t snapshot can
// miss the innermost command if it fires before that re-exec settles.
// Waiting this long (from spawn time) before killing gives the tree time
// to form. This is a heuristic, not a guarantee: bash -lc is a login
// shell that sources the user's profile (~/.bash_profile, /etc/profile),
// so a heavy profile (nvm/conda/pyenv init, etc.) can push formation
// past this window on some machines, leaving a residual — smaller than
// before this fix, but non-zero — orphan risk. 600ms covers normal
// profile load comfortably without adding perceptible Stop latency,
// since it's measured from spawn time, not from when Stop was pressed.
const WINDOWS_KILL_GRACE_MS = 600

export const bashTool: ToolDefinition = {
  name: 'bash',
  description:
    'Run a shell command in the project directory and return stdout+stderr. On Windows this runs in ' +
    'Git Bash, so use unix commands (ls, pwd, cat, sed, awk, find, grep, git, npm). ' +
    'Prefer run_in_background: true for any command that does not return promptly (dev servers, watchers, ' +
    'long builds, log tails) instead of waiting for it to finish; then read its output with bash_output and ' +
    'stop it with kill_shell. A command still running after timeoutMs moves to the background instead of being ' +
    'killed: never start it again, you are woken when it exits. When commands are independent, combine related ' +
    'read-only ones into a single call instead of running them one per response.',
  schema: z.object({
    command: z.string().describe('The shell command to run.'),
    timeoutMs: z.number().int().optional().describe('How long to wait in milliseconds before moving on (default 120000).'),
    run_in_background: z.boolean().optional()
      .describe('Run in the background and return immediately; read output with bash_output, stop with kill_shell.')
  }),
  async run(input, ctx): Promise<ToolRunResult> {
    const { command, timeoutMs = 120_000, run_in_background } = input as unknown as BashInput
    if (!command || typeof command !== 'string') {
      return { error: 'bash: missing "command" (string)' }
    }
    if (run_in_background) {
      if (!ctx.backgroundProcs || !ctx.agentId) {
        return { error: 'bash: background execution is not available in this context' }
      }
      const res = ctx.backgroundProcs.start(ctx.agentId, command, ctx.cwd)
      if ('error' in res) return { error: res.error }
      return {
        output: `Background bash started. id=${res.id}. Read new output with bash_output({ id: "${res.id}" }); stop it with kill_shell({ id: "${res.id}" }).`,
        background: true
      }
    }
    const fallbackCwd = existsSync(ctx.cwd) ? ctx.cwd : homedir()
    const usedFallback = fallbackCwd !== ctx.cwd
    const note = usedFallback
      ? `[meow] working dir "${ctx.cwd}" khong ton tai, chay tu "${fallbackCwd}".\n`
      : ''
    const resolved = buildShellCommand(command, fallbackCwd)
    return new Promise<ToolRunResult>(resolve => {
      const child = spawn(resolved.command, resolved.args, {
        cwd: fallbackCwd,
        env: process.env as Record<string, string>,
        windowsHide: true,
        windowsVerbatimArguments: resolved.verbatim ?? false
      })
      const spawnedAt = Date.now()
      let stdout = ''
      let stderr = ''
      let settled = false
      let timedOut = false
      let aborted = false

      const onStdout = (d: Buffer): void => {
        if (stdout.length < MAX_OUTPUT) stdout += d.toString()
      }
      const onStderr = (d: Buffer): void => {
        if (stderr.length < MAX_OUTPUT) stderr += d.toString()
      }

      const done = (result: ToolRunResult) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        ctx.signal?.removeEventListener('abort', onAbort)
        resolve(result)
      }
      const killAfterGrace = (onDone: () => void) => {
        const remaining = process.platform === 'win32'
          ? WINDOWS_KILL_GRACE_MS - (Date.now() - spawnedAt)
          : 0
        const doKill = () => {
          if (!child.pid || child.exitCode !== null || child.signalCode !== null) {
            onDone()
            return
          }
          try {
            kill(child.pid, onDone)
          } catch {
            onDone()
          }
        }
        if (remaining > 0) setTimeout(doKill, remaining)
        else doKill()
      }
      const output = (): string => (stdout + (stderr ? '\n[stderr]\n' + stderr : '')).trim()
      const moveToBackground = (): boolean => {
        // An exited shell whose pipes a grandchild still holds has nothing left to hand over.
        if (!ctx.backgroundProcs || !ctx.agentId || child.exitCode !== null || child.signalCode !== null) return false
        const soFar = output()
        child.stdout.off('data', onStdout)
        child.stderr.off('data', onStderr)
        const res = ctx.backgroundProcs.adopt(ctx.agentId, {
          child, command, cwd: fallbackCwd, startedAt: spawnedAt, output: soFar ? `${soFar}\n` : ''
        })
        if ('error' in res) {
          child.stdout.on('data', onStdout)
          child.stderr.on('data', onStderr)
          return false
        }
        done({
          output: `${note}The command was still running after ${timeoutMs}ms and moved to the background. id=${res.id}. ` +
            'Do not start it again. You are woken when it exits; read new output with ' +
            `bash_output({ id: "${res.id}" }), or stop it with kill_shell({ id: "${res.id}" }).\n` +
            `Output so far:\n${soFar || '(none)'}`,
          background: true
        })
        return true
      }
      const timer = setTimeout(() => {
        if (aborted || moveToBackground()) return
        timedOut = true
        killAfterGrace(() => done({ error: `bash: timeout after ${timeoutMs}ms. If this is a long-running command (a dev server, watcher, or long build), re-run it with run_in_background and read its output with bash_output.` }))
      }, timeoutMs)
      const onAbort = () => {
        aborted = true
        killAfterGrace(() => done({ error: 'bash: aborted by user' }))
      }
      if (ctx.signal) {
        if (ctx.signal.aborted) onAbort()
        else ctx.signal.addEventListener('abort', onAbort, { once: true })
      }

      child.stdout.on('data', onStdout)
      child.stderr.on('data', onStderr)
      child.on('error', (err) => done({ error: `bash: ${err.message}` }))
      child.on('close', (code) => {
        if (timedOut || aborted) return
        const text = output()
        if (code === 0) return done({ output: note + (text || '(no output)') })
        done({ error: `bash: exit code ${code}\n${note}${text}` })
      })
    })
  }
}

const BASH_OUTPUT_DEFAULT_WAIT_S = 15
const BASH_OUTPUT_MAX_WAIT_S = 300

export const bashOutputTool: ToolDefinition = {
  name: 'bash_output',
  concurrencySafe: true,
  description:
    'Read new stdout/stderr produced by a background shell (started with bash run_in_background) since your last read. ' +
    `Waits up to wait_s seconds (default ${BASH_OUTPUT_DEFAULT_WAIT_S}, max ${BASH_OUTPUT_MAX_WAIT_S}) and returns as soon as ` +
    'there is new output or the shell exits, so never call it in a tight loop: pass a larger wait_s to wait longer, or end ' +
    'your turn — you are woken when the shell exits. Optionally pass a regex filter to keep only matching lines.',
  schema: z.object({
    id: z.string().describe('The background shell id returned by bash run_in_background.'),
    filter: z.string().optional().describe('Optional regex; only matching lines are returned.'),
    wait_s: z.number().optional()
      .describe(`Seconds to wait for new output (default ${BASH_OUTPUT_DEFAULT_WAIT_S}, max ${BASH_OUTPUT_MAX_WAIT_S}); 0 returns immediately.`)
  }),
  async run(input, ctx): Promise<ToolRunResult> {
    const { id, filter, wait_s } = input as unknown as { id: string; filter?: string; wait_s?: number }
    const store = ctx.backgroundProcs
    if (!store) return { error: 'bash_output: background processes are not available here' }
    const waitS = typeof wait_s === 'number' && Number.isFinite(wait_s)
      ? Math.min(Math.max(wait_s, 0), BASH_OUTPUT_MAX_WAIT_S)
      : BASH_OUTPUT_DEFAULT_WAIT_S
    const deadline = Date.now() + waitS * 1000
    let r = store.readNew(id, filter)
    while (!('error' in r) && !r.text && r.status === 'running' && !ctx.signal?.aborted) {
      const left = deadline - Date.now()
      if (left <= 0) break
      await store.waitForNew(id, left, ctx.signal)
      r = store.readNew(id, filter)
    }
    if ('error' in r) return { error: r.error }
    const attrs = r.status === 'exited'
      ? `status="exited" exit_code="${r.exitCode ?? 'null'}"`
      : 'status="running"'
    return { output: `<bash id="${id}" ${attrs}>\n${r.text || '(no new output)'}\n</bash>` }
  }
}

export const killShellTool: ToolDefinition = {
  name: 'kill_shell',
  description: 'Stop a background shell (started with bash run_in_background), killing its whole process tree.',
  schema: z.object({
    id: z.string().describe('The background shell id to stop.')
  }),
  async run(input, ctx): Promise<ToolRunResult> {
    const { id } = input as unknown as { id: string }
    if (!ctx.backgroundProcs) return { error: 'kill_shell: background processes are not available here' }
    const r = ctx.backgroundProcs.kill(id)
    if ('error' in r) return { error: r.error }
    return { output: r.killed ? `Killed background shell ${id}.` : `Background shell ${id} was already stopped.` }
  }
}

export interface ResolvedShellCommand {
  command: string
  args: string[]
  verbatim?: boolean
}

function whichPath(name: string): string | null {
  const exts = (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').filter(Boolean)
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue
    for (const ext of exts) {
      const p = path.join(dir, name + ext)
      if (existsSync(p)) return p
    }
  }
  return null
}

// Mirrors opencode: on Windows prefer Git Bash so unix commands and the
// superpowers shell scripts (bash) work. Falls back to cmd.exe.
export function gitBashPath(): string | null {
  if (process.env.MEOW_GIT_BASH_PATH) return process.env.MEOW_GIT_BASH_PATH
  const systemDrive = process.env.SystemDrive ?? 'C:'
  const candidates: string[] = [
    path.join(systemDrive, 'Program Files', 'Git', 'bin', 'bash.exe'),
    path.join(systemDrive, 'Program Files (x86)', 'Git', 'bin', 'bash.exe')
  ]
  const git = whichPath('git')
  if (git) candidates.unshift(path.join(path.dirname(path.dirname(git)), 'bin', 'bash.exe'))
  return candidates.find(p => existsSync(p)) ?? null
}

export function buildShellCommand(command: string, cwd: string): ResolvedShellCommand {
  if (process.platform === 'win32') {
    const bash = gitBashPath()
    if (bash) {
      // Use a non-login shell so user profile output cannot contaminate a
      // successful command's machine-readable result. The working directory
      // is already set by spawn, but cd explicitly in case a shell wrapper
      // changes it.
      const script = `cd -- "$1" 2>/dev/null || true\n${command}`
      return { command: bash, args: ['-c', script, 'opencode', cwd], verbatim: false }
    }
    // Pass the whole command as one quoted argv element with windowsVerbatimArguments so cmd
    // /s /c strips the outer quotes and embedded quotes (e.g. cd "D:\...") survive intact.
    return { command: 'cmd.exe', args: ['/d', '/s', '/c', '"' + command + '"'], verbatim: true }
  }
  return { command: 'sh', args: ['-c', command] }
}

export function resolveCwd(cwd: string, filePath: string): string {
  return path.isAbsolute(filePath) ? filePath : path.join(cwd, filePath)
}
