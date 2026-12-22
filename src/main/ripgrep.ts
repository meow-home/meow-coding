import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { StringDecoder } from 'node:string_decoder'
import type { ProjectSearchHit } from '../shared/types'

export const RIPGREP_MAX_COLLECTED = 50_000

export interface RipgrepOptions {
  maxResults: number
  maxFileBytes: number
  timeBudgetMs: number
  maxLineChars: number
  /** Overrides the bundled binary; for tests. */
  binary?: string | null
}

export interface RipgrepResult {
  hits: ProjectSearchHit[]
  incomplete?: 'results' | 'time'
  scannedFiles: number
}

let cachedPath: string | null | undefined

/** The bundled ripgrep binary, or null when this build does not carry one. */
export function ripgrepPath(): string | null {
  if (cachedPath !== undefined) return cachedPath
  cachedPath = null
  try {
    // Resolved here rather than through @vscode/ripgrep's own entry point, which
    // throws at import time when the platform package is missing.
    const binary = process.platform === 'win32' ? 'rg.exe' : 'rg'
    const resolved = createRequire(import.meta.url)
      .resolve(`@vscode/ripgrep-${process.platform}-${process.arch}/bin/${binary}`)
      .replace(/app\.asar(?=[\\/])/, 'app.asar.unpacked')
    if (existsSync(resolved)) cachedPath = resolved
  } catch {
    /* not installed for this platform */
  }
  return cachedPath
}

interface RgText { text?: string; bytes?: string }

function decode(value: RgText | undefined): string {
  if (!value) return ''
  return value.text ?? Buffer.from(value.bytes ?? '', 'base64').toString('utf-8')
}

/** Incremental reader of `rg --json` output. */
export function createRipgrepParser(maxLineChars: number): {
  push(chunk: Buffer): void
  hits: ProjectSearchHit[]
  /** Files searched, from the closing summary; null until it arrives. */
  searched(): number | null
} {
  const decoder = new StringDecoder('utf8')
  const hits: ProjectSearchHit[] = []
  let rest = ''
  let searched: number | null = null

  const line = (raw: string): void => {
    if (!raw) return
    const message = JSON.parse(raw)
    if (message.type === 'match') {
      hits.push({
        path: decode(message.data.path).replace(/\\/g, '/').replace(/^\.\//, ''),
        line: message.data.line_number,
        text: decode(message.data.lines).trim().slice(0, maxLineChars)
      })
    } else if (message.type === 'summary') {
      searched = message.data.stats.searches
    }
  }

  return {
    hits,
    searched: () => searched,
    push(chunk) {
      const lines = (rest + decoder.write(chunk)).split('\n')
      rest = lines.pop() ?? ''
      for (const l of lines) line(l)
    }
  }
}

/**
 * Searches `root` with ripgrep. Null means ripgrep cannot answer (no binary, a
 * pattern its engine rejects, nothing searched) and the caller should use the
 * JavaScript engine.
 */
export function searchWithRipgrep(root: string, pattern: string, options: RipgrepOptions): Promise<RipgrepResult | null> {
  const binary = options.binary === undefined ? ripgrepPath() : options.binary
  // `\<` and `\>` are word boundaries to ripgrep but plain characters in JavaScript.
  if (!binary || /\\[<>]/.test(pattern)) return Promise.resolve(null)
  const { maxResults, maxFileBytes, timeBudgetMs, maxLineChars } = options
  const args = [
    '--json', '--no-config', '--no-messages', '--crlf', '--no-ignore-dot',
    '--max-filesize', String(maxFileBytes),
    '--max-count', String(maxResults + 1),
    '--glob', '!**/node_modules/**',
    '-e', pattern, '--', '.'
  ]
  return new Promise(resolve => {
    const parser = createRipgrepParser(maxLineChars)
    let stopped: 'results' | 'time' | null = null
    let settled = false
    const child = spawn(binary, args, { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    const stop = (reason: 'results' | 'time'): void => {
      if (stopped) return
      stopped = reason
      child.kill()
    }
    const timer = setTimeout(() => stop('time'), timeBudgetMs)
    const finish = (result: RipgrepResult | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }
    child.stdout.on('data', (chunk: Buffer) => {
      if (stopped || settled) return
      try {
        parser.push(chunk)
      } catch {
        child.kill()
        finish(null)
        return
      }
      if (parser.hits.length > RIPGREP_MAX_COLLECTED) stop('results')
    })
    child.on('error', () => finish(null))
    child.on('close', () => {
      const searched = parser.searched()
      // Exit code 2 with a summary only means some files could not be read;
      // without one the pattern or the run itself failed.
      if (!stopped && !searched) return finish(null)
      // ripgrep walks in parallel: sort before cutting, or each run would keep
      // a different set of hits.
      const hits = parser.hits.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line))
      const incomplete = stopped ?? (hits.length > maxResults ? 'results' : undefined)
      const scannedFiles = searched ?? new Set(hits.map(h => h.path)).size
      finish({ hits: hits.slice(0, maxResults), ...(incomplete ? { incomplete } : {}), scannedFiles })
    })
  })
}
