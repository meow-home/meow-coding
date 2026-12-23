import type { GitCommit } from '@shared/types'

export interface CommitDay {
  /** Local calendar day, `2026-12-23`. */
  key: string
  date: Date
  commits: GitCommit[]
}

const dayKey = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/**
 * Splits the log into runs of the same local day, keeping git's order: a rebased or
 * merged log is not strictly by date, so a day can come back as a second run.
 */
export function groupCommitsByDay(commits: GitCommit[]): CommitDay[] {
  const days: CommitDay[] = []
  for (const commit of commits) {
    const date = new Date(commit.date * 1000)
    const key = dayKey(date)
    const last = days[days.length - 1]
    if (last && last.key === key) last.commits.push(commit)
    else days.push({ key, date, commits: [commit] })
  }
  return days
}

/** Whole local days between two moments: 0 today, 1 yesterday. */
export function daysAgo(date: Date, now = new Date()): number {
  const midnight = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  return Math.round((midnight(now) - midnight(date)) / 86_400_000)
}

const TONES = ['blue', 'slate', 'cyan', 'green', 'amber'] as const

/** One stable tint per author, so the same person reads the same down the log. */
export function authorTone(author: string): (typeof TONES)[number] {
  let hash = 0
  for (const ch of author) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0
  return TONES[hash % TONES.length]
}

export function authorInitial(author: string): string {
  const [first] = author.trim()
  return first ? first.toUpperCase() : '?'
}
