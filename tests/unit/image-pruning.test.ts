import { describe, expect, it } from 'vitest'
import { imagesToDrop } from '../../src/main/agent/image-pruning'
import type { TranscriptItem } from '../../src/main/agent/message'

const call = (id: string, images: number, dropped = false): TranscriptItem => ({
  kind: 'tool',
  tool: {
    id, tool: 'shot', input: {}, output: 'x', permission: 'allowed',
    images: Array.from({ length: images }, (_, i) => ({
      path: `${id}-${i}.jpg`, mimeType: 'image/jpeg', width: 1, height: 1, ...(dropped ? { dropped } : {})
    }))
  }
})
const calls = (count: number, prefix = 'c'): TranscriptItem[] =>
  Array.from({ length: count }, (_, i) => call(`${prefix}${i}`, 1))

describe('imagesToDrop', () => {
  it('drops nothing below 20 live images', () => {
    expect(imagesToDrop([])).toEqual([])
    expect(imagesToDrop(calls(19))).toEqual([])
  })

  it('keeps the newest 5 at 20', () => {
    expect(imagesToDrop(calls(20))).toEqual(Array.from({ length: 15 }, (_, i) => `c${i}`))
  })

  it('never splits the images of one call', () => {
    expect(imagesToDrop([...calls(14), call('a', 3), call('b', 3)])).toEqual(Array.from({ length: 14 }, (_, i) => `c${i}`))
    expect(imagesToDrop([call('all', 25)])).toEqual([])
  })

  it('does not count images already dropped', () => {
    expect(imagesToDrop([call('old', 30, true), ...calls(19)])).toEqual([])
    expect(imagesToDrop([call('old', 30, true), ...calls(20)])).not.toContain('old')
  })

  it('ignores images the user attached', () => {
    const attached: TranscriptItem = {
      kind: 'message',
      message: { id: 'u', role: 'user', text: 'look', images: Array(30).fill('data:image/png;base64,AA'), createdAt: 1 }
    }
    expect(imagesToDrop([attached, ...calls(19)])).toEqual([])
  })
})
