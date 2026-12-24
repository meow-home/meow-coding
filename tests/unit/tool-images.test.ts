import { existsSync, mkdtempSync, readdirSync, rmSync, unlinkSync, utimesSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fitImage } from '../../src/main/image-fit'
import { ToolImageStore, type NormalizeImage } from '../../src/main/tool-images'

const asJpeg: NormalizeImage = bytes =>
  bytes.length === 0 ? null : { bytes, mimeType: 'image/jpeg', width: 10, height: 20 }

describe('ToolImageStore', () => {
  let root: string
  let store: ToolImageStore

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'meow-tool-images-'))
    store = new ToolImageStore(root, asJpeg)
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('saves under the session folder and returns a reference', async () => {
    const image = await store.save('s1', Buffer.from('abc'), 'image/png')
    expect(image).toMatchObject({ mimeType: 'image/jpeg', width: 10, height: 20 })
    expect(path.dirname(image!.path)).toBe(path.join(root, 's1'))
    expect(store.load(image!.path)).toBe(Buffer.from('abc').toString('base64'))
  })

  it('returns null and writes nothing for bytes that are not an image', async () => {
    expect(await store.save('s1', new Uint8Array(), 'image/png')).toBeNull()
    expect(readdirSync(root)).toEqual([])
  })

  it.each(['../evil', '..', 'a/b', 'a\\b', ''])('keeps session id %j inside the root', async id => {
    const image = await store.save(id, Buffer.from('x'), 'image/png')
    const rel = path.relative(root, image!.path)
    expect(rel.startsWith('..')).toBe(false)
    expect(rel.split(path.sep)).toHaveLength(2)
  })

  it('serves a second read from the cache and null for a missing file', async () => {
    const image = await store.save('s1', Buffer.from('abc'), 'image/png')
    const first = store.load(image!.path)
    unlinkSync(image!.path)
    expect(store.load(image!.path)).toBe(first)
    expect(store.load(path.join(root, 's1', 'gone.jpg'))).toBeNull()
  })

  it('gives equal content the same path and different content another', async () => {
    const a = await store.save('s1', Buffer.from('a'), 'image/png')
    const again = await store.save('s1', Buffer.from('a'), 'image/png')
    const b = await store.save('s1', Buffer.from('b'), 'image/png')
    expect(again!.path).toBe(a!.path)
    expect(b!.path).not.toBe(a!.path)
  })

  it('removes one session, including its cached images', async () => {
    const a = await store.save('s1', Buffer.from('a'), 'image/png')
    const b = await store.save('s2', Buffer.from('b'), 'image/png')
    store.load(a!.path)
    store.removeSession('s1')
    expect(store.load(a!.path)).toBeNull()
    expect(existsSync(path.join(root, 's1'))).toBe(false)
    expect(existsSync(b!.path)).toBe(true)
  })

  it('purges old files and empty folders only', async () => {
    const old = await store.save('s1', Buffer.from('a'), 'image/png')
    const fresh = await store.save('s2', Buffer.from('b'), 'image/png')
    utimesSync(old!.path, new Date(1000), new Date(1000))
    store.purgeOlderThan(Date.now() - 60_000)
    expect(existsSync(path.join(root, 's1'))).toBe(false)
    expect(existsSync(fresh!.path)).toBe(true)
    new ToolImageStore(path.join(root, 'absent'), asJpeg).purgeOlderThan(0)
  })
})

describe('fitImage', () => {
  it('shrinks to the long-edge and pixel limits, and never enlarges', () => {
    expect(fitImage(1920, 1080)).toEqual({ width: 1429, height: 804 })
    expect(fitImage(4000, 100)).toEqual({ width: 1568, height: 39 })
    expect(fitImage(800, 600)).toEqual({ width: 800, height: 600 })
    expect(fitImage(100_000, 1)).toEqual({ width: 1568, height: 1 })
  })
})
