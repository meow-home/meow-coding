import { describe, expect, it } from 'vitest'
import { resolveBrowserUrl } from '../../../src/main/browser/url-utils'

describe('resolveBrowserUrl', () => {
  it.runIf(process.platform === 'win32')('turns a Windows drive path into a file URL', () => {
    expect(resolveBrowserUrl('C:\\my docs\\a.html')).toBe('file:///C:/my%20docs/a.html')
    expect(resolveBrowserUrl('C:/docs/a.html')).toBe('file:///C:/docs/a.html')
  })

  it('leaves web URLs unchanged', () => {
    expect(resolveBrowserUrl('https://example.com/a')).toBe('https://example.com/a')
  })
})
