import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { grepTool } from '../../src/main/agent/tools/grep'
import {
  searchProject as search,
  searchProjectDetailed as searchDetailed,
  SEARCH_MAX_RESULTS,
  type ProjectSearchOptions
} from '../../src/main/project-search'

function makeProject(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'meow-search-'))
  mkdirSync(path.join(root, 'src'))
  writeFileSync(path.join(root, 'src', 'a.ts'), 'const foo = 1\nconst bar = 2\n')
  writeFileSync(path.join(root, 'README.md'), 'foo appears here too\n')
  mkdirSync(path.join(root, 'node_modules', 'dep'), { recursive: true })
  writeFileSync(path.join(root, 'node_modules', 'dep', 'index.js'), 'foo in a dependency\n')
  return root
}

describe.each(['auto', 'js'] as const)('%s engine', engine => {
  const searchProject = (root: string, pattern: string, options: ProjectSearchOptions = {}) =>
    search(root, pattern, { engine, ...options })
  const searchProjectDetailed = (root: string, pattern: string, options: ProjectSearchOptions = {}) =>
    searchDetailed(root, pattern, { engine, ...options })

  describe('searchProject', () => {
    it('returns relative path, 1-based line and trimmed text', async () => {
      const hits = await searchProject(makeProject(), 'foo')
      expect(hits).toContainEqual({ path: 'src/a.ts', line: 1, text: 'const foo = 1' })
    })

    it('skips node_modules', async () => {
      const hits = await searchProject(makeProject(), 'foo')
      expect(hits.map(h => h.path)).not.toContain('node_modules/dep/index.js')
    })

    it('restricts candidates with include globs', async () => {
      const hits = await searchProject(makeProject(), 'foo', { include: ['**/*.md'] })
      expect(hits.map(h => h.path)).toEqual(['README.md'])
    })

    it('caps the number of hits', async () => {
      const hits = await searchProject(makeProject(), 'foo', { maxResults: 1 })
      expect(hits).toHaveLength(1)
    })

    it('rejects an invalid pattern', async () => {
      await expect(searchProject(makeProject(), 'foo(')).rejects.toThrow()
    })

    it('exposes the agent-facing result cap', () => {
      expect(SEARCH_MAX_RESULTS).toBe(200)
    })
  })

  describe('searchProjectDetailed', () => {
    function makeRepo(): string {
      const root = makeProject()
      execFileSync('git', ['init', '-q'], { cwd: root })
      writeFileSync(path.join(root, '.gitignore'), 'out/\nnode_modules/\n')
      mkdirSync(path.join(root, 'out'))
      writeFileSync(path.join(root, 'out', 'bundle.js'), 'foo in build output\n')
      return root
    }

    it('finds a match past the 500th file', async () => {
      const root = mkdtempSync(path.join(tmpdir(), 'meow-search-many-'))
      for (let i = 0; i < 620; i++) writeFileSync(path.join(root, `f${String(i).padStart(4, '0')}.txt`), i === 610 ? 'needle\n' : 'hay\n')
      const result = await searchProjectDetailed(root, 'needle')
      expect(result.hits.map(h => h.path)).toEqual(['f0610.txt'])
      expect(result.incomplete).toBeUndefined()
    })

    it('skips git-ignored files, but searches an ignored directory given as the root', async () => {
      const root = makeRepo()
      expect((await searchProject(root, 'foo')).map(h => h.path)).toEqual(['README.md', 'src/a.ts'])
      expect((await searchProject(root, 'foo', { include: ['**/*.js'] })).map(h => h.path)).toEqual(['out/bundle.js'])
      expect((await searchProject(path.join(root, 'out'), 'foo')).map(h => h.path)).toEqual(['bundle.js'])
    })

    it('searches inside a nested repository', async () => {
      const root = makeRepo()
      mkdirSync(path.join(root, 'nested'))
      execFileSync('git', ['init', '-q'], { cwd: path.join(root, 'nested') })
      writeFileSync(path.join(root, 'nested', 'n.ts'), 'foo nested\n')
      expect((await searchProject(root, 'foo')).map(h => h.path)).toContain('nested/n.ts')
    })

    it('says why it stopped early', async () => {
      expect((await searchProjectDetailed(makeProject(), 'const', { maxResults: 1 })).incomplete).toBe('results')
      expect((await searchProjectDetailed(makeProject(), 'const', { maxResults: 2 })).incomplete).toBeUndefined()
      expect((await searchProjectDetailed(makeProject(), 'zzz', { timeBudgetMs: -1 })).incomplete).toBe('time')
      expect((await searchProjectDetailed(makeProject(), 'zzz', { maxCandidates: 0 })).incomplete).toBe('files')
    })

    it('accepts a leading (?i)', async () => {
      expect(await searchProject(makeProject(), '(?i)CONST FOO')).toHaveLength(1)
    })
  })
})

describe('grep tool', () => {
  const ctx = (cwd: string) => ({ cwd, ask: async () => null })

  it('searches a single file given as path and reports a missing path', async () => {
    const root = makeProject()
    expect((await grepTool.run({ pattern: 'foo', path: 'src/a.ts' }, ctx(root))).output).toBe('a.ts:1: const foo = 1')
    expect((await grepTool.run({ pattern: 'foo', path: 'nope' }, ctx(root))).error).toMatch(/path not found/)
  })

  it('tells the model when only the first matches are shown', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'meow-search-cap-'))
    writeFileSync(path.join(root, 'a.txt'), 'x\n'.repeat(SEARCH_MAX_RESULTS + 1))
    expect((await grepTool.run({ pattern: 'x' }, ctx(root))).output).toContain('first 200 matches only')
  })
})
