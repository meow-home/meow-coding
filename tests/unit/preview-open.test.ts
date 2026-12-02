import { afterEach, describe, expect, it, vi } from 'vitest'
import { onPreviewOpen, openFilePreview } from '../../src/renderer/src/components/preview/open-preview'

const openFile = vi.fn()
vi.stubGlobal('window', { api: { openFile } })

describe('openFilePreview', () => {
  afterEach(() => {
    openFile.mockReset()
  })

  it('hands a viewable file to the preview panel', async () => {
    openFile.mockResolvedValue({ kind: 'viewer', path: 'E:/p/a.ts', root: 'E:/p' })
    const seen: unknown[] = []
    const off = onPreviewOpen(request => seen.push(request))
    await openFilePreview({ path: 'a.ts', root: 'E:/p', agentId: 'agent-1' })
    off()
    expect(seen).toEqual([{ path: 'E:/p/a.ts', root: 'E:/p', agentId: 'agent-1' }])
  })

  it('stays silent when main opens the OS app or the file is gone', async () => {
    const seen: unknown[] = []
    const off = onPreviewOpen(request => seen.push(request))
    openFile.mockResolvedValue({ kind: 'system' })
    await openFilePreview({ path: 'a.pdf', root: 'E:/p' })
    openFile.mockResolvedValue({ kind: 'missing' })
    await openFilePreview({ path: 'nope.ts', root: 'E:/p' })
    off()
    expect(seen).toEqual([])
  })

  it('stops delivering after unsubscribe', async () => {
    openFile.mockResolvedValue({ kind: 'viewer', path: 'E:/p/a.ts', root: 'E:/p' })
    const listener = vi.fn()
    const off = onPreviewOpen(listener)
    off()
    await openFilePreview({ path: 'a.ts', root: 'E:/p' })
    expect(listener).not.toHaveBeenCalled()
  })
})
