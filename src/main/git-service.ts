import { execFile } from 'node:child_process'
import type {
  GitActionResult, GitBlameLine, GitBranch, GitCommit, GitDiffFile, GitDiffResult, GitFileChange, GitStatusDetail
} from '../shared/types'

const TIMEOUT_MS = 15000
const MAX_BUFFER = 64 * 1024 * 1024

export class GitCommandError extends Error {
  readonly command: string
  readonly stderr: string
  constructor(command: string, stderr: string) {
    super(stderr.trim() || `git ${command} failed`)
    this.command = command
    this.stderr = stderr
  }
}

const COMMIT_FORMAT = '--format=%H%x1f%an%x1f%ae%x1f%at%x1f%s%x1f%b%x1e'

export class GitService {
  private run(projectPath: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      execFile(
        'git',
        args,
        { cwd: projectPath, timeout: TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: MAX_BUFFER },
        (err, stdout, stderr) => {
          if (err) reject(new GitCommandError(args.join(' '), stderr || (err as Error).message))
          else resolve({ stdout, stderr })
        }
      )
    })
  }

  private async runResult(projectPath: string, args: string[]): Promise<GitActionResult> {
    try {
      await this.run(projectPath, args)
      return { ok: true }
    } catch (err) {
      if (err instanceof GitCommandError) {
        return { ok: false, error: err.stderr || err.message, command: err.command }
      }
      return { ok: false, error: String(err), command: args.join(' ') }
    }
  }

  // --- branches -----------------------------------------------------------

  static parseBranches(stdout: string): GitBranch[] {
    const out: GitBranch[] = []
    for (const line of stdout.split('\n')) {
      if (!line.trim()) continue
      const [refname, head] = line.split('\t')
      if (!refname) continue
      let name: string
      let isRemote: boolean
      if (refname.startsWith('refs/remotes/')) {
        isRemote = true
        name = refname.slice('refs/remotes/'.length)
      } else if (refname.startsWith('refs/heads/')) {
        isRemote = false
        name = refname.slice('refs/heads/'.length)
      } else {
        continue // e.g. refs/stash, tag refs — not switchable branches
      }
      out.push({
        name,
        isRemote,
        isCurrent: head?.trim() === '*'
      })
    }
    return out
  }

  async getBranches(projectPath: string): Promise<GitBranch[]> {
    const { stdout } = await this.run(projectPath, [
      'branch', '-a', '--format=%(refname)%09%(HEAD)'
    ])
    return GitService.parseBranches(stdout)
  }

  async createBranch(projectPath: string, name: string, base: string): Promise<GitActionResult> {
    return this.runResult(projectPath, ['branch', name, base])
  }

  async checkout(projectPath: string, branch: string): Promise<GitActionResult> {
    if (branch.startsWith('origin/')) {
      const short = branch.slice('origin/'.length)
      // Create a local tracking branch; fail cleanly if it already exists.
      const check = await this.runResult(projectPath, ['rev-parse', '--verify', `refs/heads/${short}`])
      if (check.ok) return this.runResult(projectPath, ['checkout', short])
      return this.runResult(projectPath, ['checkout', '-b', short, '--track', branch])
    }
    return this.runResult(projectPath, ['checkout', branch])
  }

  // --- stash --------------------------------------------------------------

  async stashPush(projectPath: string): Promise<GitActionResult> {
    return this.runResult(projectPath, ['stash', 'push', '-u', '-m', 'meow-switch'])
  }

  async stashPop(projectPath: string): Promise<GitActionResult> {
    return this.runResult(projectPath, ['stash', 'pop'])
  }

  async discard(projectPath: string): Promise<GitActionResult> {
    const co = await this.runResult(projectPath, ['checkout', '--', '.'])
    if (!co.ok) return co
    // -f removes untracked files/dirs; -x is intentionally omitted so ignored
    // files (node_modules, out) survive a discard.
    return this.runResult(projectPath, ['clean', '-fd'])
  }

  // --- status -------------------------------------------------------------

  static parseStatus(stdout: string): GitStatusDetail {
    let branch: string | null = null
    let upstream: string | null = null
    let ahead = 0
    let behind = 0
    const files: GitFileChange[] = []
    for (const line of stdout.split('\n')) {
      if (line.startsWith('## ')) {
        const rest = line.slice(3)
        if (rest.startsWith('HEAD (no branch)')) {
          branch = null
        } else if (rest.startsWith('No commits yet on ')) {
          branch = rest.slice('No commits yet on '.length).trim() || null
        } else {
          // "local...upstream [ahead 2, behind 1]"; the tracking part is optional.
          const sep = rest.indexOf('...')
          branch = (sep === -1 ? rest : rest.slice(0, sep)).trim() || null
          if (sep !== -1) {
            const [name, info = ''] = rest.slice(sep + 3).split(' [')
            upstream = name.trim() || null
            const counts = info.replace(/\]$/, '')
            if (counts.includes('gone')) {
              // The remote branch was deleted, so nothing tracks it anymore.
              upstream = null
            } else {
              const a = counts.match(/ahead (\d+)/)
              const b = counts.match(/behind (\d+)/)
              ahead = a ? Number(a[1]) : 0
              behind = b ? Number(b[1]) : 0
            }
          }
        }
        continue
      }
      if (!line.trim()) continue
      const xy = line.slice(0, 2)
      if (xy === '??') {
        files.push({ path: line.slice(3), status: 'untracked', staged: false, unstaged: true })
        continue
      }
      // porcelain v1: "XY path"; path is the whole remainder (may contain
      // spaces). Renames render as "old -> new".
      const staged = xy[0] !== ' ' && xy[0] !== '?'
      const unstaged = xy[1] !== ' '
      let path = line.slice(3)
      let status: GitFileChange['status'] = 'modified'
      // Either column carries the kind: " D" is a working-tree deletion, "D " a
      // staged one, and both must read as deleted (the old X-only check showed
      // them as modified).
      if (xy[0] === 'A' || xy[1] === 'A') status = 'added'
      else if (xy[0] === 'D' || xy[1] === 'D') status = 'deleted'
      else if (xy[0] === 'R' || xy[1] === 'R') {
        status = 'renamed'
        path = path.includes(' -> ') ? path.split(' -> ')[1] : path
      } else if (xy[0] === 'T' || xy[1] === 'T') status = 'typechange'
      files.push({ path, status, staged, unstaged })
    }
    return { branch, headOid: null, upstream, ahead, behind, files }
  }

  /**
   * `git diff --numstat` as a path → counts map. Binary files report "-" and are
   * skipped; renames report the new path only, which is the one the status lists.
   */
  static parseNumstat(stdout: string): Map<string, { additions: number; deletions: number }> {
    const out = new Map<string, { additions: number; deletions: number }>()
    for (const line of stdout.split('\n')) {
      if (!line.trim()) continue
      const parts = line.split('\t')
      if (parts.length < 3) continue
      const path = parts.slice(2).join('\t')
      if (parts[0] === '-' || parts[1] === '-') continue
      out.set(path, { additions: Number(parts[0]) || 0, deletions: Number(parts[1]) || 0 })
    }
    return out
  }
  private async numstat(projectPath: string, staged: boolean): Promise<Map<string, { additions: number; deletions: number }>> {
    const args = ['diff', '--numstat']
    if (staged) args.push('--cached')
    try {
      const { stdout } = await this.run(projectPath, args)
      return GitService.parseNumstat(stdout)
    } catch {
      // A repo without an index (or a git too old for --numstat) still lists files;
      // the stats are decoration, never a reason to fail the status.
      return new Map()
    }
  }
  async getStatusDetail(projectPath: string): Promise<GitStatusDetail | null> {
    try {
      // --untracked-files=all: the default collapses a new directory into one
      // "dir/" entry, which the panel would list as an unnamed folder instead
      // of the files inside it.
      const { stdout } = await this.run(projectPath, ['status', '--porcelain', '-b', '--untracked-files=all'])
      const detail = GitService.parseStatus(stdout)
      // Status first: a non-repo must not spawn the two numstat calls at all.
      const [work, staged] = await Promise.all([
        this.numstat(projectPath, false),
        this.numstat(projectPath, true)
      ])
      const stats: NonNullable<GitStatusDetail['stats']> = {}
      for (const file of detail.files) {
        const w = work.get(file.path)
        const s = staged.get(file.path)
        if (file.unstaged && w) stats[`work:${file.path}`] = w
        if (file.staged && s) stats[`staged:${file.path}`] = s
      }
      return { ...detail, stats }
    } catch {
      return null
    }
  }

  // --- diff ---------------------------------------------------------------

  async getDiff(projectPath: string, file?: string, staged = false): Promise<string> {
    const args = ['diff']
    if (staged) args.push('--cached')
    if (file) args.push('--', file)
    const { stdout } = await this.run(projectPath, args)
    if (stdout.trim() || !file || staged) return stdout
    // An untracked file has nothing to diff against the index, so the pane
    // would stay empty; show its whole content as an addition instead.
    return this.diffUntracked(projectPath, file)
  }

  private async diffUntracked(projectPath: string, file: string): Promise<string> {
    const { stdout: others } = await this.run(projectPath, [
      'ls-files', '--others', '--exclude-standard', '-z', '--', file
    ])
    if (!others.split('\0').includes(file)) return ''
    return new Promise((resolve, reject) => {
      execFile(
        'git',
        ['diff', '--no-index', '--', '/dev/null', file],
        { cwd: projectPath, timeout: TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: MAX_BUFFER },
        (err, stdout) => {
          // --no-index exits 1 whenever the two sides differ, which is the
          // normal case here; only a spawn/other failure is an error.
          if (err && (err as { code?: unknown }).code !== 1) {
            reject(new GitCommandError(`diff --no-index ${file}`, String(err)))
            return
          }
          resolve(stdout)
        }
      )
    })
  }

  static parseDiffTree(stdout: string): GitDiffResult {
    const files: GitDiffFile[] = []
    const blocks = stdout.split('\ndiff --git ')
    for (let i = 0; i < blocks.length; i++) {
      let block = blocks[i]
      if (i > 0) block = `diff --git ${block}`
      if (!block.startsWith('diff --git ')) continue
      const headerLines = block.split('\n')
      const first = headerLines[0]
      // "diff --git a/x b/x" or "diff --git a/x b/y" (rename)
      const m = first.match(/^diff --git a\/(.*?) b\/(.*)$/)
      if (!m) continue
      const raw = block
      let additions = 0
      let deletions = 0
      for (const l of headerLines) {
        if (/^\+[^+]/.test(l)) additions++
        else if (/^-[^-]/.test(l)) deletions++
      }
      let status = 'modified'
      if (raw.includes('\nnew file mode')) status = 'added'
      else if (raw.includes('\ndeleted file mode')) status = 'deleted'
      else if (raw.includes('\nrename from ') || raw.includes('\nsimilarity index')) status = 'renamed'
      else if (raw.includes('\nold mode ') && raw.includes('\nnew mode ')) status = 'typechange'
      files.push({
        path: m[2],
        status,
        additions,
        deletions,
        raw: raw.trimEnd()
      })
    }
    return { files }
  }

  async getCommitDiff(projectPath: string, sha: string): Promise<GitDiffResult> {
    // `git show` without --format skips the commit header and uses a combined
    // diff for merge commits (--cc), which parseDiffTree can consume.
    const { stdout } = await this.run(projectPath, ['show', '--format=', sha])
    return GitService.parseDiffTree(stdout)
  }

  async compareCommits(projectPath: string, a: string, b: string): Promise<GitDiffResult> {
    const { stdout } = await this.run(projectPath, ['diff', a, b])
    return GitService.parseDiffTree(stdout)
  }

  // --- log ----------------------------------------------------------------

  static parseCommits(stdout: string): GitCommit[] {
    const out: GitCommit[] = []
    for (const rec of stdout.split('\x1e')) {
      if (!rec.trim()) continue
      // Git appends a newline after the %x1e record separator for every
      // commit, so records after the first carry a leading "\n" — strip it
      // or the hash becomes "\\n432402…" and git rejects it downstream.
      const fields = rec.trim().split('\x1f')
      const [hash, author, authorEmail, dateStr, subject, ...body] = fields
      if (!hash) continue
      out.push({
        hash,
        shortHash: hash.slice(0, 7),
        author,
        authorEmail: authorEmail ?? '',
        date: Number(dateStr) || 0,
        subject: subject ?? '',
        // Trailing empty body field yields a dangling \x1f before the record
        // separator; strip it so multi-line messages stay clean.
        message: body.join('\x1f').replace(/\x1f+$/, '').trim(),
        unpushed: false
      })
    }
    return out
  }

  async getCommits(projectPath: string, file?: string, count = 200): Promise<GitCommit[]> {
    const args = ['log', '-n', String(count), COMMIT_FORMAT]
    if (file) args.push('--follow', '--', file)
    const { stdout } = await this.run(projectPath, args)
    const commits = GitService.parseCommits(stdout)
    const unpushed = await this.unpushedHashes(projectPath)
    if (unpushed.size === 0) return commits
    return commits.map(c => (unpushed.has(c.hash) ? { ...c, unpushed: true } : c))
  }

  /** Hashes reachable from HEAD but not from the upstream; empty when nothing tracks it. */
  private async unpushedHashes(projectPath: string): Promise<Set<string>> {
    try {
      const { stdout } = await this.run(projectPath, ['rev-list', '@{upstream}..HEAD'])
      return new Set(stdout.split('\n').filter(Boolean))
    } catch {
      return new Set()
    }
  }

  async getFileHistory(projectPath: string, file: string): Promise<GitCommit[]> {
    const { stdout } = await this.run(projectPath, [
      'log', '-n', '200', '--follow', COMMIT_FORMAT, '--', file
    ])
    return GitService.parseCommits(stdout)
  }

  // --- blame --------------------------------------------------------------

  static parseBlame(stdout: string): GitBlameLine[] {
    const out: GitBlameLine[] = []
    let cur: Partial<GitBlameLine> | null = null
    for (const line of stdout.split('\n')) {
      if (line.startsWith('\t')) {
        if (cur && cur.sha && cur.finalLine != null) {
          out.push({
            finalLine: cur.finalLine,
            origLine: cur.origLine ?? 0,
            sha: cur.sha,
            shortSha: cur.sha.slice(0, 7),
            author: cur.author ?? '',
            authorTime: cur.authorTime ?? 0,
            summary: cur.summary ?? '',
            code: line.slice(1)
          })
        }
        cur = null
      } else if (cur) {
        if (line.startsWith('author ')) cur.author = line.slice('author '.length)
        else if (line.startsWith('author-time ')) cur.authorTime = Number(line.slice('author-time '.length))
        else if (line.startsWith('summary ')) cur.summary = line.slice('summary '.length)
      } else {
        const m = line.match(/^([0-9a-f]{40}) (\d+) (\d+)(?: (\d+))?$/)
        if (m) {
          cur = {
            sha: m[1],
            origLine: Number(m[2]),
            finalLine: Number(m[3])
          }
        }
      }
    }
    return out
  }

  async getBlame(projectPath: string, file: string): Promise<GitBlameLine[]> {
    const { stdout } = await this.run(projectPath, ['blame', '--line-porcelain', '--', file])
    return GitService.parseBlame(stdout)
  }
}
