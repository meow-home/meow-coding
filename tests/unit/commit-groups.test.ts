import { describe, expect, it } from 'vitest'
import type { GitCommit } from '../../src/shared/types'
import { authorInitial, authorTone, daysAgo, groupCommitsByDay } from '../../src/renderer/src/components/git/commit-groups'

const at = (hash: string, ...date: [number, number, number, number]): GitCommit =>
  ({ hash, date: new Date(...date).getTime() / 1000 }) as unknown as GitCommit

describe('groupCommitsByDay', () => {
  it('groups neighbours of the same local day', () => {
    const days = groupCommitsByDay([at('a', 2026, 11, 23, 22), at('b', 2026, 11, 23, 1), at('c', 2026, 11, 22, 23)])
    expect(days.map(d => [d.key, d.commits.length])).toEqual([['2026-12-23', 2], ['2026-12-22', 1]])
  })

  it('keeps the log order when a day comes back', () => {
    const days = groupCommitsByDay([at('a', 2026, 11, 23, 9), at('b', 2026, 11, 20, 9), at('c', 2026, 11, 23, 8)])
    expect(days.map(d => d.key)).toEqual(['2026-12-23', '2026-12-20', '2026-12-23'])
  })

  it('returns nothing for an empty log', () => {
    expect(groupCommitsByDay([])).toEqual([])
  })
})

describe('commit row helpers', () => {
  it('counts whole local days, not 24-hour spans', () => {
    const now = new Date(2026, 11, 24, 0, 5)
    expect(daysAgo(new Date(2026, 11, 24, 0, 1), now)).toBe(0)
    expect(daysAgo(new Date(2026, 11, 23, 23, 59), now)).toBe(1)
  })

  it('gives an author one stable tone and initial', () => {
    expect(authorTone('Linh')).toBe(authorTone('Linh'))
    expect(authorInitial(' đan')).toBe('Đ')
    expect(authorInitial('  ')).toBe('?')
  })
})
