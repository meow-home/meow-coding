import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createRipgrepParser, ripgrepPath, searchWithRipgrep } from '../../src/main/ripgrep'
import { searchProjectDetailed } from '../../src/main/project-search'

const OPTIONS = { maxResults: 200, maxFileBytes: 1024 * 1024, timeBudgetMs: 20_000, maxLineChars: 160 }

function makeRoot(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'meow-rg-'))
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), content)
  }
  return root
}

const match = (file: string, line: number, text: string): string =>
  JSON.stringify({ type: 'match', data: { path: { text: file }, lines: { text }, line_number: line } }) + '\n'
const summary = (searches: number): string => JSON.stringify({ type: 'summary', data: { stats: { searches } } }) + '\n'

describe('ripgrep parser', () => {
  it('reads messages and characters split between chunks', () => {
    const parser = createRipgrepParser(160)
    const bytes = Buffer.from(match('.\\src\\a.ts', 3, '  tiếng Việt\r\n') + summary(4))
    for (const byte of bytes) parser.push(Buffer.from([byte]))
    expect(parser.hits).toEqual([{ path: 'src/a.ts', line: 3, text: 'tiếng Việt' }])
    expect(parser.searched()).toBe(4)
  })

  it('decodes a line that is not valid UTF-8', () => {
    const parser = createRipgrepParser(160)
    parser.push(Buffer.from(JSON.stringify({
      type: 'match',
      data: { path: { text: './a' }, lines: { bytes: Buffer.from('caf\xe9 foo', 'latin1').toString('base64') }, line_number: 1 }
    }) + '\n'))
    expect(parser.hits[0].text).toContain('foo')
  })
})

describe('searchWithRipgrep', () => {
  it('has a bundled binary for this platform', () => {
    expect(ripgrepPath()).not.toBeNull()
  })

  it('returns null without a binary or with one that cannot start', async () => {
    const root = makeRoot({ 'a.txt': 'foo\n' })
    expect(await searchWithRipgrep(root, 'foo', { ...OPTIONS, binary: null })).toBeNull()
    expect(await searchWithRipgrep(root, 'foo', { ...OPTIONS, binary: path.join(root, 'missing-rg') })).toBeNull()
  })

  it('returns null for patterns it cannot answer like JavaScript, and the search still finds them', async () => {
    const root = makeRoot({ 'a.txt': 'foobar\nfoobaz\n<div\n' })
    for (const [pattern, line] of [['foo(?=baz)', 2], ['(o)\\1baz', 2], ['\\<div', 3]] as const) {
      expect(await searchWithRipgrep(root, pattern, OPTIONS)).toBeNull()
      expect((await searchProjectDetailed(root, pattern)).hits.map(h => h.line)).toEqual([line])
    }
  })

  it('returns null when there was nothing to search', async () => {
    expect(await searchWithRipgrep(makeRoot({}), 'foo', OPTIONS)).toBeNull()
  })

  it('treats a leading dash as part of the pattern', async () => {
    const root = makeRoot({ 'a.txt': 'use --files here\n' })
    expect((await searchWithRipgrep(root, '--files', OPTIONS))?.hits).toHaveLength(1)
  })

  it('keeps the same first hits, in path order, on every run', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 80; i++) files[`d${i % 7}/f${String(i).padStart(3, '0')}.txt`] = 'needle\nneedle\n'
    const root = makeRoot(files)
    const js = await searchProjectDetailed(root, 'needle', { engine: 'js', maxResults: 15 })
    for (let i = 0; i < 5; i++) {
      const rg = await searchWithRipgrep(root, 'needle', { ...OPTIONS, maxResults: 15 })
      expect(rg?.hits).toEqual(js.hits)
      expect(rg?.incomplete).toBe('results')
    }
  })

  it('skips hidden, ignored, dependency and oversized files, and node_modules without a repository', async () => {
    const root = makeRoot({
      'a.txt': 'foo\n', '.hidden': 'foo\n', 'big.txt': 'foo\n' + 'x'.repeat(2000),
      'node_modules/dep/i.js': 'foo\n', 'out/b.js': 'foo\n', '.gitignore': 'out/\n'
    })
    const paths = async () => (await searchWithRipgrep(root, 'foo', { ...OPTIONS, maxFileBytes: 1000 }))?.hits.map(h => h.path)
    expect(await paths()).toEqual(['a.txt', 'out/b.js'])
    execFileSync('git', ['init', '-q'], { cwd: root })
    expect(await paths()).toEqual(['a.txt'])
  })

  it('matches Vietnamese text and an end of line before CRLF', async () => {
    const root = makeRoot({ 'thư mục/ghi chú.md': 'một\r\nxin chào\r\n' })
    expect((await searchWithRipgrep(root, 'chào$', OPTIONS))?.hits)
      .toEqual([{ path: 'thư mục/ghi chú.md', line: 2, text: 'xin chào' }])
  })

  it('stops at the time budget', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 200; i++) files[`f${i}.txt`] = 'needle\n'.repeat(500)
    expect((await searchWithRipgrep(makeRoot(files), 'needle', { ...OPTIONS, timeBudgetMs: 1 }))?.incomplete).toBe('time')
  })
})
