import { imageMimeType } from './image'

export type MediaKind = 'image' | 'video'

/** Custom scheme the renderer loads chat media from (see `src/main/media-protocol.ts`). */
export const MEDIA_SCHEME = 'meow-media'

export const VIDEO_EXTENSIONS = ['mp4', 'm4v', 'webm', 'mov', 'ogv']

const VIDEO_MIME: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  ogv: 'video/ogg'
}

// SVG is an image in the chat feed even though the file viewer keeps it as
// editable text (`src/shared/image.ts` deliberately excludes it).
const CHAT_IMAGE_MIME: Record<string, string> = {
  svg: 'image/svg+xml'
}

export function mediaExt(filePath: string): string {
  const base = filePath.split(/[\\/]/).pop() ?? filePath
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : ''
}

export function mediaKind(filePath: string): MediaKind | null {
  const ext = mediaExt(filePath)
  if (ext === '') return null
  if (VIDEO_EXTENSIONS.includes(ext)) return 'video'
  if (imageMimeType(ext) !== null || ext in CHAT_IMAGE_MIME) return 'image'
  return null
}

export function mediaMimeType(filePath: string): string | null {
  const ext = mediaExt(filePath)
  if (ext === '') return null
  if (ext in VIDEO_MIME) return VIDEO_MIME[ext]
  return imageMimeType(ext) ?? CHAT_IMAGE_MIME[ext] ?? null
}

/** URL the renderer hands to `<img>` / `<video>` / the lightbox for a local file. */
export function mediaUrl(absPath: string): string {
  return `${MEDIA_SCHEME}://media/${encodeURIComponent(absPath)}`
}

/** Absolute path carried by a `meow-media:` URL, or null when it is not one. */
export function parseMediaUrlPath(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== `${MEDIA_SCHEME}:` || parsed.hostname !== 'media') return null
  const raw = parsed.pathname.replace(/^\//, '')
  if (!raw) return null
  try {
    return decodeURIComponent(raw)
  } catch {
    return null
  }
}

export function isAbsoluteLocalPath(p: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\') || p.startsWith('/')
}

function splitRoot(p: string): { prefix: string; rest: string; win: boolean } {
  const drive = /^([A-Za-z]:)[\\/]/.exec(p)
  if (drive) return { prefix: `${drive[1]}\\`, rest: p.slice(3), win: true }
  if (p.startsWith('\\\\')) return { prefix: '\\\\', rest: p.slice(2), win: true }
  if (p.startsWith('/')) return { prefix: '/', rest: p.slice(1), win: false }
  return { prefix: '', rest: p, win: p.includes('\\') }
}

/** Resolves a relative path against `cwd` with plain string math (no Node imports in shared). */
export function resolveLocalPath(src: string, cwd: string): string {
  const raw = src.trim()
  if (!raw) return ''
  const win = /^[A-Za-z]:/.test(cwd) || cwd.includes('\\')
  const slashed = win ? raw.replace(/\//g, '\\') : raw
  const base = isAbsoluteLocalPath(slashed)
    ? slashed
    : `${cwd.replace(/[\\/]+$/, '')}${win ? '\\' : '/'}${slashed.replace(/^[\\/]+/, '')}`
  const { prefix, rest, win: pathWin } = splitRoot(base)
  const sep = pathWin || win ? '\\' : '/'
  const parts: string[] = []
  for (const seg of rest.split(/[\\/]+/)) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') {
      if (parts.length > 0) parts.pop()
      continue
    }
    parts.push(seg)
  }
  return prefix + parts.join(sep)
}

function remoteLooksLikeVideo(src: string): boolean {
  try {
    const pathname = new URL(src).pathname
    return mediaKind(pathname) === 'video'
  } catch {
    return false
  }
}

export interface ResolvedChatMedia {
  kind: MediaKind
  url: string
  /** Absolute local path when the source is a file; absent for remote/data URLs. */
  path?: string
}

/**
 * Turns a markdown/HTML media source into something the renderer can display:
 * remote URLs and data URLs pass through, local paths (relative to `cwd`,
 * absolute, or `file://`) become a `meow-media:` URL. Returns null when the
 * source is a local file that is not an image or video.
 */
export function resolveChatMediaSrc(rawSrc: string, cwd: string, hint?: MediaKind): ResolvedChatMedia | null {
  let src = rawSrc.trim()
  if (src === '') return null
  if (src.startsWith('<') && src.endsWith('>')) src = src.slice(1, -1).trim()
  if (src === '') return null

  if (/^data:/i.test(src)) {
    const isVideo = /^data:video\//i.test(src)
    const isImage = /^data:image\//i.test(src)
    if (hint === 'video') return isVideo ? { kind: 'video', url: src } : null
    if (!isVideo && !isImage) return null
    return { kind: isVideo ? 'video' : 'image', url: src }
  }
  if (/^(https?:|blob:)/i.test(src)) {
    const kind: MediaKind = hint === 'video' || remoteLooksLikeVideo(src) ? 'video' : 'image'
    return { kind, url: src }
  }

  let local = src
  if (/^file:/i.test(local)) {
    local = local.replace(/^file:\/\//i, '')
    try {
      local = decodeURIComponent(local)
    } catch {
      // keep the raw path when the percent-encoding is malformed
    }
    if (/^\/[A-Za-z]:/.test(local)) local = local.slice(1)
  } else if (/%[0-9A-Fa-f]{2}/.test(local)) {
    try {
      local = decodeURIComponent(local)
    } catch {
      // keep the raw path when the percent-encoding is malformed
    }
  }
  local = local.replace(/[?#].*$/, '')
  const abs = resolveLocalPath(local, cwd)
  if (!abs) return null
  const kind = mediaKind(abs)
  if (!kind) return null
  if (hint === 'video' && kind !== 'video') return null
  return { kind, url: mediaUrl(abs), path: abs }
}
