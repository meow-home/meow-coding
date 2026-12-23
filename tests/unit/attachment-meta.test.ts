import { describe, expect, it } from 'vitest'
import { attachmentKind, attachmentMeta, formatBytes } from '../../src/renderer/src/components/chat/attachment-meta'

describe('attachmentKind', () => {
  it('reads the extension in upper case', () => {
    expect(attachmentKind('Bao_cao_02_PLI_2_23122026.xlsx')).toBe('XLSX')
    expect(attachmentKind('notes.md')).toBe('MD')
  })

  it('falls back to the MIME subtype, then FILE', () => {
    expect(attachmentKind('paste', 'image/png')).toBe('PNG')
    expect(attachmentKind('paste')).toBe('FILE')
    // A dot at the start is a hidden name, not an extension.
    expect(attachmentKind('.gitignore')).toBe('FILE')
  })
})

describe('formatBytes', () => {
  it('scales B → KB → MB and drops a pointless decimal', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2.0 KB')
    expect(formatBytes(41_943)).toBe('41 KB')
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB')
    expect(formatBytes(24 * 1024 * 1024)).toBe('24 MB')
  })

  it('is empty when the size is unknown', () => {
    expect(formatBytes(undefined)).toBe('')
    expect(formatBytes(0)).toBe('')
  })
})

describe('attachmentMeta', () => {
  it('joins kind and size, keeping whichever half it has', () => {
    expect(attachmentMeta('report.xlsx', 2048)).toBe('XLSX · 2.0 KB')
    expect(attachmentMeta('report.xlsx')).toBe('XLSX')
    expect(attachmentMeta('clipboard', 10, 'text/plain')).toBe('PLAIN · 10 B')
  })
})
