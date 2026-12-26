import { open } from 'node:fs/promises'
import type { ChatTranscriptItem } from '../../shared/types'
import { resolveChatMediaSrc } from '../../shared/media'
import { textImages, type RemoteImageData, type RemoteImageRef } from '../../shared/remote-protocol'

/** Small enough that two images on a slow uplink arrive before the server gives up. */
export const MAX_IMAGE_BYTES = 400 * 1024
const MAX_SOURCE_BYTES = 40 * 1024 * 1024

export type ImageSource = { bytes: Buffer } | { file: string }
/** A JPEG of at most `maxBytes`; null when the bytes cannot be decoded. */
export type ShrinkImage = (bytes: Buffer, maxBytes: number) => Buffer | null

/** Opening a network path signs in to that computer, so a reply must not be able to cause it from afar. */
const onNetwork = (file: string): boolean => /^[\\/]{2}/.test(file)

/**
 * Where the image is, when one of `items` shows it. The request names an item or repeats the source from
 * a reply; a path that is not in the session is never looked at.
 */
export function findImage(items: ChatTranscriptItem[], ref: RemoteImageRef, cwd: string): ImageSource | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]
    if ('src' in ref) {
      if (item.kind !== 'message' || item.message.role !== 'assistant') continue
      if (!textImages(item.message.text).some(image => image.src === ref.src)) continue
      const media = resolveChatMediaSrc(ref.src, cwd, 'image')
      return media?.kind === 'image' && media.path && !onNetwork(media.path) ? { file: media.path } : null
    }
    if (item.kind === 'tool' && item.tool.id === ref.itemId) {
      const file = item.tool.images?.[ref.index]?.path
      return file ? { file } : null
    }
    if (item.kind === 'message' && item.message.id === ref.itemId) {
      const image = item.message.images?.[ref.index]
      if (image?.dataUrl) return { bytes: Buffer.from(image.dataUrl.slice(image.dataUrl.indexOf(',') + 1), 'base64') }
      return image?.path && !onNetwork(image.path) ? { file: image.path } : null
    }
  }
  return null
}

/** By content, not by name: a renamed file of another kind is not an image. */
export function imageType(b: Buffer): string | null {
  const ascii = (from: number, to: number): string => b.toString('latin1', from, to)
  if (b.length < 12) return null
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png'
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (/^GIF8[79]a$/.test(ascii(0, 6))) return 'image/gif'
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  // The four reserved bytes are always zero.
  if (ascii(0, 2) === 'BM' && b.readUInt32LE(6) === 0) return 'image/bmp'
  return null
}

async function readSource(file: string): Promise<Buffer | null> {
  try {
    const handle = await open(file, 'r')
    try {
      const info = await handle.stat()
      if (!info.isFile() || info.size > MAX_SOURCE_BYTES) return null
      return await handle.readFile()
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}

export async function loadImage(source: ImageSource, shrink: ShrinkImage): Promise<RemoteImageData | null> {
  const bytes = 'bytes' in source ? source.bytes : await readSource(source.file)
  const mimeType = bytes && imageType(bytes)
  if (!bytes || !mimeType) return null
  if (bytes.length <= MAX_IMAGE_BYTES) return { mimeType, data: bytes.toString('base64') }
  const jpeg = shrink(bytes, MAX_IMAGE_BYTES)
  return jpeg && jpeg.length <= MAX_IMAGE_BYTES ? { mimeType: 'image/jpeg', data: jpeg.toString('base64') } : null
}
