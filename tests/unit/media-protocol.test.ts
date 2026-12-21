import { afterAll, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const hoisted = vi.hoisted(() => ({
  handlers: new Map<string, (request: Request) => Promise<Response>>()
}))

vi.mock('electron', () => ({
  protocol: {
    registerSchemesAsPrivileged: vi.fn(),
    handle: (scheme: string, handler: (request: Request) => Promise<Response>) => {
      hoisted.handlers.set(scheme, handler)
    }
  }
}))

import { mediaUrl } from '../../src/shared/media'
import { registerMediaProtocol } from '../../src/main/media-protocol'

const dir = mkdtempSync(path.join(tmpdir(), 'meow-media-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function handler(): (request: Request) => Promise<Response> {
  if (!hoisted.handlers.has('meow-media')) registerMediaProtocol()
  return hoisted.handlers.get('meow-media')!
}

describe('meow-media protocol', () => {
  it('streams a local image with its MIME type', async () => {
    const file = path.join(dir, 'still.png')
    const bytes = Buffer.from([1, 2, 3, 4, 5, 6])
    writeFileSync(file, bytes)
    const res = await handler()(new Request(mediaUrl(file)))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('content-length')).toBe(String(bytes.length))
    expect(res.headers.get('accept-ranges')).toBe('bytes')
    expect(Buffer.from(await res.arrayBuffer())).toEqual(bytes)
  })

  it('answers range requests with 206 so video can seek', async () => {
    const file = path.join(dir, 'clip.mp4')
    const bytes = Buffer.from('0123456789')
    writeFileSync(file, bytes)
    const res = await handler()(new Request(mediaUrl(file), { headers: { range: 'bytes=2-5' } }))
    expect(res.status).toBe(206)
    expect(res.headers.get('content-type')).toBe('video/mp4')
    expect(res.headers.get('content-range')).toBe('bytes 2-5/10')
    expect(res.headers.get('content-length')).toBe('4')
    expect(await res.text()).toBe('2345')
  })

  it('handles open-ended and suffix ranges, and rejects out-of-bounds ones', async () => {
    const file = path.join(dir, 'clip.webm')
    writeFileSync(file, Buffer.from('abcdef'))
    const open = await handler()(new Request(mediaUrl(file), { headers: { range: 'bytes=3-' } }))
    expect(open.status).toBe(206)
    expect(await open.text()).toBe('def')
    const suffix = await handler()(new Request(mediaUrl(file), { headers: { range: 'bytes=-2' } }))
    expect(suffix.status).toBe(206)
    expect(await suffix.text()).toBe('ef')
    const bad = await handler()(new Request(mediaUrl(file), { headers: { range: 'bytes=99-100' } }))
    expect(bad.status).toBe(416)
  })

  it('rejects non-media files, missing files and foreign URLs', async () => {
    const text = path.join(dir, 'notes.txt')
    writeFileSync(text, 'hello')
    expect((await handler()(new Request(mediaUrl(text)))).status).toBe(415)
    expect((await handler()(new Request(mediaUrl(path.join(dir, 'missing.png'))))).status).toBe(404)
    expect((await handler()(new Request('https://example.com/a.png'))).status).toBe(404)
  })
})
