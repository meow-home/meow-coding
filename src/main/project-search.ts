import { execFile } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { glob } from 'glob'
import path from 'node:path'
import { searchWithRipgrep } from './ripgrep'
import type { ProjectSearchHit } from '../shared/types'

export const SEARCH_MAX_RESULTS = 200
export const SEARCH_MAX_FILE_BYTES = 1024 * 1024
export const SEARCH_MAX_CANDIDATES = 20_000
export const SEARCH_MAX_LINE_CHARS = 160
export const SEARCH_TIME_BUDGET_MS = 20_000
export const SEARCH_IGNORE = ['**/node_modules/**', '**/.git/**']

// Files read at once. The search runs in the main process: awaiting each batch
// also lets IPC and window events through while a large project is scanned.
const READ_BATCH = 32
const GIT_TIMEOUT_MS = 10_000

export interface ProjectSearchOptions {
  /** Search exactly these files (relative to the root) instead of listing the project. */
  files?: string[]
  include?: string[]
  maxResults?: number
  maxFileBytes?: number
  maxCandidates?: number
  timeBudgetMs?: number
  /** 'js' skips ripgrep; for tests. */
  engine?: 'auto' | 'js'
}

export interface ProjectSearchResult {
  hits: ProjectSearchHit[]
  /** Why the search stopped early; absent when every candidate was searched. */
  incomplete?: 'results' | 'files' | 'time'
  scannedFiles: number
}

function globFiles(root: string, patterns: string[]): Promise<string[]> {
  return glob(patterns, { cwd: root, nodir: true, posix: true, ignore: SEARCH_IGNORE, dot: false })
}

/** Tracked and untracked files git does not ignore, relative to `root`; null outside a repository. */
function gitFiles(root: string): Promise<string[] | null> {
  return new Promise(resolve => {
    execFile(
      'git',
      ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
      { cwd: root, timeout: GIT_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, windowsHide: true },
      (err, stdout) => resolve(err ? null : [...new Set(stdout.split('\0').filter(Boolean))])
    )
  })
}

function isHiddenOrIgnored(rel: string): boolean {
  return rel.split('/').some(part => part.startsWith('.') || part === 'node_modules')
}

// Build output is most of what a project ignores, so git's list keeps it from
// crowding out the source. A directory git ignores lists nothing: the caller
// asked for it by path, so it is globbed instead.
async function listCandidates(root: string, include?: string[]): Promise<string[]> {
  const listed = await gitFiles(root)
  if (include && include.length > 0) {
    const matched = await globFiles(root, include)
    if (!listed) return matched
    const known = new Set(listed)
    const kept = matched.filter(rel => known.has(rel))
    return kept.length > 0 ? kept : matched
  }
  const visible = listed?.filter(rel => !isHiddenOrIgnored(rel)) ?? []
  return visible.length > 0 ? visible : globFiles(root, ['**/*'])
}

// Throws on an invalid pattern; callers decide whether that is an error (the
// grep tool) or simply no results (the overlay, where the user is typing).
// A leading (?i) is ripgrep syntax models use often; JavaScript has no such prefix.
function compile(pattern: string): RegExp {
  return pattern.startsWith('(?i)') ? new RegExp(pattern.slice(4), 'i') : new RegExp(pattern)
}

type FileContent = { text: string } | { directory: true } | null

async function readCandidate(full: string, maxFileBytes: number): Promise<FileContent> {
  try {
    const st = await stat(full)
    if (st.isDirectory()) return { directory: true }
    if (!st.isFile() || st.size > maxFileBytes) return null
    return { text: await readFile(full, 'utf-8') }
  } catch {
    return null
  }
}

export async function searchProjectDetailed(
  root: string,
  pattern: string,
  options: ProjectSearchOptions = {}
): Promise<ProjectSearchResult> {
  const {
    files,
    include,
    maxResults = SEARCH_MAX_RESULTS,
    maxFileBytes = SEARCH_MAX_FILE_BYTES,
    maxCandidates = SEARCH_MAX_CANDIDATES,
    timeBudgetMs = SEARCH_TIME_BUDGET_MS
  } = options
  const regex = compile(pattern)
  // ripgrep answers the plain project search only. An include glob would override
  // its ignore rules, and a file list or candidate cap has no equivalent there.
  if (options.engine !== 'js' && !files && !include?.length && options.maxCandidates === undefined && timeBudgetMs > 0) {
    const found = await searchWithRipgrep(root, pattern, {
      maxResults, maxFileBytes, timeBudgetMs, maxLineChars: SEARCH_MAX_LINE_CHARS
    })
    if (found) return found
  }
  const deadline = Date.now() + timeBudgetMs
  const candidates = files ? [...files] : (await listCandidates(root, include)).sort()
  const hits: ProjectSearchHit[] = []
  let scannedFiles = 0
  let at = 0
  while (at < candidates.length) {
    if (at >= maxCandidates) return { hits, incomplete: 'files', scannedFiles }
    if (Date.now() > deadline) return { hits, incomplete: 'time', scannedFiles }
    const batch = candidates.slice(at, Math.min(at + READ_BATCH, maxCandidates))
    // By what was read, not by READ_BATCH: a directory below appends to the list.
    at += batch.length
    const contents = await Promise.all(batch.map(rel => readCandidate(path.resolve(root, rel), maxFileBytes)))
    for (let i = 0; i < batch.length; i++) {
      const content = contents[i]
      if (!content) continue
      if ('directory' in content) {
        // A submodule or a nested repository is one entry in git's list.
        const base = batch[i].replace(/\/$/, '')
        const nested = await globFiles(path.resolve(root, base), ['**/*'])
        candidates.push(...nested.map(rel => `${base}/${rel}`))
        continue
      }
      scannedFiles++
      const lines = content.text.split('\n')
      for (let n = 0; n < lines.length; n++) {
        if (!regex.test(lines[n])) continue
        if (hits.length >= maxResults) return { hits, incomplete: 'results', scannedFiles }
        hits.push({ path: batch[i], line: n + 1, text: lines[n].trim().slice(0, SEARCH_MAX_LINE_CHARS) })
      }
    }
  }
  return { hits, scannedFiles }
}

export async function searchProject(
  root: string,
  pattern: string,
  options: ProjectSearchOptions = {}
): Promise<ProjectSearchHit[]> {
  return (await searchProjectDetailed(root, pattern, options)).hits
}
