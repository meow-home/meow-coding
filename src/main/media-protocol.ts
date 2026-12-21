import { protocol } from 'electron'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { MEDIA_SCHEME, mediaMimeType, parseMediaUrlPath } from '../shared/media'

// Must run before the app is ready.
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MEDIA_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true }
    }
  ])
}

function notFound(status = 404, message = 'Not found'): Response {
  return new Response(message, { status })
}

/**
 * Streams local image/video files for the chat feed (`meow-media://media/<encoded path>`).
 * Range requests are answered with 206 so `<video>` can seek without buffering the whole file.
 */
export function registerMediaProtocol(): void {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    const absPath = parseMediaUrlPath(request.url)
    if (!absPath) return notFound()
    const mime = mediaMimeType(absPath)
    if (!mime) return notFound(415, 'Unsupported media')
    let info
    try {
      info = await stat(absPath)
    } catch {
      return notFound()
    }
    if (!info.isFile()) return notFound()

    const size = info.size
    const headers = new Headers({
      'Content-Type': mime,
      'Accept-Ranges': 'bytes',
      // The agent rewrites files in place (same path, new bytes), so a cached
      // response would keep showing the previous frame.
      'Cache-Control': 'no-store'
    })

    const rangeHeader = request.headers.get('range')
    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim())
      if (!match || (match[1] === '' && match[2] === '')) {
        return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
      }
      let start: number
      let end: number
      if (match[1] === '') {
        const suffix = Number(match[2])
        start = Math.max(0, size - suffix)
        end = size - 1
      } else {
        start = Number(match[1])
        end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1)
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
        return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
      }
      headers.set('Content-Range', `bytes ${start}-${end}/${size}`)
      headers.set('Content-Length', String(end - start + 1))
      if (request.method === 'HEAD') return new Response(null, { status: 206, headers })
      const body = Readable.toWeb(createReadStream(absPath, { start, end })) as unknown as ReadableStream
      return new Response(body, { status: 206, headers })
    }

    headers.set('Content-Length', String(size))
    if (request.method === 'HEAD') return new Response(null, { status: 200, headers })
    const body = Readable.toWeb(createReadStream(absPath)) as unknown as ReadableStream
    return new Response(body, { status: 200, headers })
  })
}
