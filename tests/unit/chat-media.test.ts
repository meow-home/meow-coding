import { describe, expect, it } from 'vitest'
import type { ToolCallData } from '../../src/shared/types'
import {
  mediaKind,
  mediaMimeType,
  mediaUrl,
  parseMediaUrlPath,
  resolveChatMediaSrc,
  resolveLocalPath
} from '../../src/shared/media'
import { clusterImageThumbs, splitChatMedia } from '../../src/renderer/src/components/chat/chatMediaBlocks'

const WIN_CWD = 'E:\\Git\\proj'

describe('shared media helpers', () => {
  it('classifies image and video files by extension', () => {
    expect(mediaKind('out/still.png')).toBe('image')
    expect(mediaKind('out/still.JPG')).toBe('image')
    expect(mediaKind('out/diagram.svg')).toBe('image')
    expect(mediaKind('out/clip.mp4')).toBe('video')
    expect(mediaKind('out/clip.webm')).toBe('video')
    expect(mediaKind('src/app.ts')).toBeNull()
    expect(mediaKind('README')).toBeNull()
    expect(mediaMimeType('out/clip.mov')).toBe('video/quicktime')
    expect(mediaMimeType('out/still.svg')).toBe('image/svg+xml')
    expect(mediaMimeType('src/app.ts')).toBeNull()
  })

  it('round-trips a local path through a meow-media URL', () => {
    const abs = 'E:\\Git\\proj\\out\\still image.png'
    const url = mediaUrl(abs)
    expect(url.startsWith('meow-media://media/')).toBe(true)
    expect(parseMediaUrlPath(url)).toBe(abs)
    expect(parseMediaUrlPath('https://example.com/a.png')).toBeNull()
  })

  it('resolves relative paths against cwd and normalizes segments', () => {
    expect(resolveLocalPath('out/still.png', WIN_CWD)).toBe('E:\\Git\\proj\\out\\still.png')
    expect(resolveLocalPath('./out/../out/a.png', WIN_CWD)).toBe('E:\\Git\\proj\\out\\a.png')
    expect(resolveLocalPath('D:\\other\\a.png', WIN_CWD)).toBe('D:\\other\\a.png')
    expect(resolveLocalPath('out/a.png', '/home/me/proj')).toBe('/home/me/proj/out/a.png')
  })

  it('resolves local, file://, remote and data sources', () => {
    const local = resolveChatMediaSrc('out/still.png', WIN_CWD)
    expect(local).toEqual({ kind: 'image', url: mediaUrl('E:\\Git\\proj\\out\\still.png'), path: 'E:\\Git\\proj\\out\\still.png' })
    expect(resolveChatMediaSrc('<out/clip.mp4>', WIN_CWD)?.kind).toBe('video')
    expect(resolveChatMediaSrc('file:///E:/Git/proj/out/a%20b.png', WIN_CWD)?.path).toBe('E:\\Git\\proj\\out\\a b.png')
    expect(resolveChatMediaSrc('out/a%20b.png', WIN_CWD)?.path).toBe('E:\\Git\\proj\\out\\a b.png')
    expect(resolveChatMediaSrc('https://cdn.example.com/pic', WIN_CWD)).toEqual({ kind: 'image', url: 'https://cdn.example.com/pic' })
    expect(resolveChatMediaSrc('https://cdn.example.com/clip.mp4?t=1', WIN_CWD)?.kind).toBe('video')
    expect(resolveChatMediaSrc('data:image/png;base64,AAAA', WIN_CWD)).toEqual({ kind: 'image', url: 'data:image/png;base64,AAAA' })
    expect(resolveChatMediaSrc('data:text/html,<b>x</b>', WIN_CWD)).toBeNull()
    expect(resolveChatMediaSrc('out/still.png', WIN_CWD, 'video')).toBeNull()
    expect(resolveChatMediaSrc('out/notes.txt', WIN_CWD)).toBeNull()
    expect(resolveChatMediaSrc('', WIN_CWD)).toBeNull()
  })
})

describe('splitChatMedia', () => {
  it('splits markdown text around local images and videos', () => {
    const text = 'First paragraph.\n\n![still](out/still.png)\n\n![clip](out/clip.mp4)\n\nDone.'
    const blocks = splitChatMedia(text, WIN_CWD)
    expect(blocks).toEqual([
      { kind: 'markdown', text: 'First paragraph.' },
      { kind: 'media', mediaKind: 'image', url: mediaUrl('E:\\Git\\proj\\out\\still.png'), alt: 'still', path: 'E:\\Git\\proj\\out\\still.png' },
      { kind: 'media', mediaKind: 'video', url: mediaUrl('E:\\Git\\proj\\out\\clip.mp4'), alt: 'clip', path: 'E:\\Git\\proj\\out\\clip.mp4' },
      { kind: 'markdown', text: 'Done.' }
    ])
  })

  it('turns a markdown link to a video into a player, but keeps image links as links', () => {
    const video = splitChatMedia('See [the clip](out/clip.mp4).', WIN_CWD)
    expect(video.some(b => b.kind === 'media' && b.mediaKind === 'video')).toBe(true)
    const image = splitChatMedia('See [the still](out/still.png).', WIN_CWD)
    expect(image).toEqual([{ kind: 'markdown', text: 'See [the still](out/still.png).' }])
  })

  it('handles HTML img/video tags and remote images', () => {
    const blocks = splitChatMedia(
      '<video src="out/clip.webm" controls></video>\n<img src="https://example.com/a.png" alt="x">',
      WIN_CWD
    )
    expect(blocks.filter(b => b.kind === 'media').map(b => b.kind === 'media' && b.mediaKind)).toEqual(['video', 'image'])
  })

  it('ignores media syntax inside fenced and inline code', () => {
    const fenced = 'Example:\n```md\n![x](out/still.png)\n```\nDone.'
    expect(splitChatMedia(fenced, WIN_CWD)).toEqual([{ kind: 'markdown', text: fenced }])
    const inline = 'Use `![x](out/still.png)` to show a picture.'
    expect(splitChatMedia(inline, WIN_CWD)).toEqual([{ kind: 'markdown', text: inline }])
  })

  it('leaves non-media local paths as markdown text', () => {
    const text = '![doc](out/report.txt)'
    expect(splitChatMedia(text, WIN_CWD)).toEqual([{ kind: 'markdown', text }])
  })
})

let seq = 0
function call(tool: string, input: Record<string, unknown>): ToolCallData {
  return { id: `tc-${++seq}`, tool, input, permission: 'allowed' }
}

describe('clusterImageThumbs', () => {
  it('collects image files from read/write/edit and apply-patch calls, deduped and capped', () => {
    const patch = '*** Begin Patch\n*** Update File: out/patched.png\n*** Add File: out/second.jpg\n*** End Patch'
    const thumbs = clusterImageThumbs([
      call('read', { file_path: 'out/a.png' }),
      call('read', { file_path: 'E:\\Git\\proj\\out\\a.png' }),
      call('read', { file_path: 'src/app.ts' }),
      call('write', { file_path: 'out/clip.mp4' }),
      call('apply-patch', { patch })
    ], WIN_CWD)
    expect(thumbs.map(t => t.name)).toEqual(['a.png', 'patched.png', 'second.jpg'])
    expect(thumbs[0].url).toBe(mediaUrl('E:\\Git\\proj\\out\\a.png'))
  })

  it('includes the images a tool returned, named after the tool', () => {
    const image = { path: 'C:\\data\\tool-images\\s1\\0a1b.jpg', mimeType: 'image/jpeg', width: 1, height: 1 }
    const shot = { ...call('mcp__web__shot', {}), images: [image] }
    expect(clusterImageThumbs([shot, shot], WIN_CWD)).toEqual([{ url: mediaUrl(image.path), path: image.path, name: 'mcp__web__shot' }])
  })

  it('caps the number of thumbnails and ignores unrelated tools', () => {
    const calls = [
      call('bash', { command: 'ls out/a.png' }),
      ...Array.from({ length: 6 }, (_, i) => call('read', { file_path: `out/img${i}.png` }))
    ]
    expect(clusterImageThumbs(calls, WIN_CWD)).toHaveLength(4)
    expect(clusterImageThumbs([], WIN_CWD)).toEqual([])
  })
})
