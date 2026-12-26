import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { ChatTranscriptItem } from '../../src/shared/types'
import { textImages } from '../../src/shared/remote-protocol'
import { findImage, imageType, loadImage, MAX_IMAGE_BYTES } from '../../src/main/remote/images'

const dir = mkdtempSync(path.join(tmpdir(), 'meow-remote-img-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(32)])
const reply = (text: string, id = 'm1'): ChatTranscriptItem => ({ kind: 'message', message: { id, role: 'assistant', text, createdAt: 1 } })
const asked = (text: string): ChatTranscriptItem => ({ kind: 'message', message: { id: 'u1', role: 'user', text, createdAt: 1 } })

describe('textImages', () => {
  it('finds Markdown and HTML images with their exact place and source', () => {
    const text = 'Here:\n![screen](C:\\proj\\.tmp-shot.png)\nand <img alt="x" src="out/b.jpg"> ![c](<my shot.png> "title")'
    const found = textImages(text)
    expect(found.map(i => [i.alt, i.src])).toEqual([['screen', 'C:\\proj\\.tmp-shot.png'], ['', 'out/b.jpg'], ['c', 'my shot.png']])
    expect(text.slice(found[0].start, found[0].end)).toBe('![screen](C:\\proj\\.tmp-shot.png)')
  })

  it('leaves code alone', () => {
    expect(textImages('`![a](a.png)`\n```md\n![b](b.png)\n```\n![c](c.png)').map(i => i.src)).toEqual(['c.png'])
  })
})

describe('findImage', () => {
  const cwd = 'C:\\proj'
  it('resolves a source that a reply shows', () => {
    expect(findImage([reply('![s](shots/a.png)')], { src: 'shots/a.png' }, cwd)).toEqual({ file: 'C:\\proj\\shots\\a.png' })
    expect(findImage([reply('![s](D:\\tmp\\a.png)')], { src: 'D:\\tmp\\a.png' }, cwd)).toEqual({ file: 'D:\\tmp\\a.png' })
  })

  it('refuses everything the session does not show as an image', () => {
    const items = [reply('see C:\\Users\\me\\passport.png, `![x](code.png)` and ![k](id_rsa) ![w](https://x.test/a.png)'), asked('![mine](user.png)')]
    for (const src of ['C:\\Users\\me\\passport.png', 'other.png', 'code.png', 'user.png', 'id_rsa', 'https://x.test/a.png']) {
      expect(findImage(items, { src }, cwd), src).toBeNull()
    }
  })

  it.each(['\\\\evil.test\\share\\a.png', '//evil.test/share/a.png', 'file:////evil.test/share/a.png', '\\/evil.test/share/a.png'])('never opens the network path %s', src => {
    expect(findImage([reply(`![a](${src})`)], { src }, cwd)).toBeNull()
  })

  it('finds the images of a tool call and of a message by number', () => {
    const items: ChatTranscriptItem[] = [
      { kind: 'message', message: { id: 'u1', role: 'user', text: '', createdAt: 1, images: [{ id: 'i', name: 'a.png', mimeType: 'image/png', size: 40, dataUrl: `data:image/png;base64,${PNG.toString('base64')}` }] } },
      { kind: 'tool', tool: { id: 'c1', tool: 'computer', input: {}, permission: 'allowed', images: [{ path: 'C:\\data\\x.png', mimeType: 'image/png', width: 1, height: 1 }] } }
    ]
    expect(findImage(items, { itemId: 'c1', index: 0 }, cwd)).toEqual({ file: 'C:\\data\\x.png' })
    expect(findImage(items, { itemId: 'c1', index: 1 }, cwd)).toBeNull()
    expect(findImage(items, { itemId: 'u1', index: 0 }, cwd)).toEqual({ bytes: PNG })
    expect(findImage(items, { itemId: 'gone', index: 0 }, cwd)).toBeNull()
  })
})

describe('loadImage', () => {
  it('sends a small image as it is', async () => {
    const file = path.join(dir, 'a.png')
    writeFileSync(file, PNG)
    const shrink = vi.fn(() => null)
    expect(await loadImage({ file }, shrink)).toEqual({ mimeType: 'image/png', data: PNG.toString('base64') })
    expect(shrink).not.toHaveBeenCalled()
  })

  it('refuses a file that only has the name of an image, a folder and a missing file', async () => {
    const file = path.join(dir, 'secret.png')
    writeFileSync(file, 'password = hunter2 and some more text')
    for (const f of [file, dir, path.join(dir, 'missing.png')]) expect(await loadImage({ file: f }, () => null), f).toBeNull()
  })

  it('shrinks a large image, and sends nothing when that is not possible', async () => {
    const bytes = Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE_BYTES)])
    expect(await loadImage({ bytes }, () => Buffer.from('jpeg'))).toEqual({ mimeType: 'image/jpeg', data: Buffer.from('jpeg').toString('base64') })
    expect(await loadImage({ bytes }, () => null)).toBeNull()
    expect(await loadImage({ bytes }, () => bytes)).toBeNull()
  })

  it('knows the image types by content', () => {
    const pad = (s: string): Buffer => Buffer.concat([Buffer.from(s, 'latin1'), Buffer.alloc(16)])
    expect([pad('GIF89a'), pad('RIFF0000WEBP'), pad('\xff\xd8\xff'), pad('<svg xmlns="x">'), pad('MZ')].map(imageType)).toEqual(['image/gif', 'image/webp', 'image/jpeg', null, null])
  })
})
