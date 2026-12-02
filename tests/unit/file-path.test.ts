import { describe, expect, it } from 'vitest'
import { baseName, joinProjectPath, relativePath } from '../../src/renderer/src/components/files/file-path'

describe('baseName', () => {
  it('returns the last segment of a posix path', () => {
    expect(baseName('/p/src/index.ts')).toBe('index.ts')
  })

  it('returns the last segment of a windows path', () => {
    expect(baseName('C:\\p\\src\\index.ts')).toBe('index.ts')
  })
})

describe('joinProjectPath', () => {
  it('joins with a slash on posix roots', () => {
    expect(joinProjectPath('/p', 'src/a.ts')).toBe('/p/src/a.ts')
  })

  it('joins with a backslash on windows roots and drops a trailing separator', () => {
    expect(joinProjectPath('C:\\p\\', 'src/a.ts')).toBe('C:\\p\\src\\a.ts')
  })
})

describe('relativePath', () => {
  it('strips a posix project root', () => {
    expect(relativePath('/p', '/p/src/a.ts')).toBe('src/a.ts')
  })

  it('strips a windows root regardless of separators', () => {
    expect(relativePath('C:\\p', 'C:\\p\\src\\a.ts')).toBe('src/a.ts')
    expect(relativePath('C:\\p', 'C:/p/src/a.ts')).toBe('src/a.ts')
  })

  it('keeps the absolute path when it sits outside the root', () => {
    expect(relativePath('/p', '/other/a.ts')).toBe('/other/a.ts')
  })
})
