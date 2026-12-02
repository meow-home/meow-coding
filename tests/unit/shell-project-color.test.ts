import { describe, expect, it } from 'vitest'
import {
  PROJECT_COLORS,
  normalizeProjectPath,
  projectColor
} from '../../src/renderer/src/shell/project-color'

describe('normalizeProjectPath', () => {
  it('uses forward slashes and a lower-case drive letter', () => {
    expect(normalizeProjectPath('E:\\Git\\GitHub\\meow-coding')).toBe('e:/Git/GitHub/meow-coding')
    expect(normalizeProjectPath('c:/work/app')).toBe('c:/work/app')
  })

  it('drops trailing slashes', () => {
    expect(normalizeProjectPath('E:\\Git\\meow-coding\\')).toBe('e:/Git/meow-coding')
    expect(normalizeProjectPath('E:\\')).toBe('e:')
    expect(normalizeProjectPath('/home/me/app/')).toBe('/home/me/app')
  })

  it('leaves POSIX paths untouched', () => {
    expect(normalizeProjectPath('/home/me/app')).toBe('/home/me/app')
  })
})

describe('projectColor', () => {
  it('always returns one of the six project colors', () => {
    for (const path of ['E:/Git/meow-coding', '/home/me/app', '', 'E:\\', 'C:/x']) {
      expect(PROJECT_COLORS).toContain(projectColor(path))
    }
  })

  it('is stable for the same path', () => {
    const path = 'E:/Git/GitHub/meow-coding'
    expect(projectColor(path)).toBe(projectColor(path))
    expect(projectColor('E:/Git/GitHub/meow-coding')).toBe('#0EA5E9')
  })

  it('gives the same folder the same color whatever the separator, drive case or trailing slash', () => {
    const expected = projectColor('E:\\Git\\GitHub\\meow-coding')
    expect(projectColor('e:/git/github/meow-coding')).toBe(expected)
    expect(projectColor('E:/Git/GitHub/meow-coding/')).toBe(expected)
    expect(projectColor('E:\\Git\\GitHub\\meow-coding\\\\')).toBe(expected)
  })

  it('spreads different paths over all six colors', () => {
    const colors = new Set<string>()
    for (let i = 0; i < 60; i++) colors.add(projectColor(`E:/work/project-${i}`))
    expect(colors.size).toBe(PROJECT_COLORS.length)
  })
})
