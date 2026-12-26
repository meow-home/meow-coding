import { nativeImage } from 'electron'
import { fitImage } from './image-fit'
import type { NormalizedImage } from './tool-images'

const JPEG_QUALITY = 80

/** Shrinks to the provider limits. nativeImage reads PNG and JPEG only. */
export function normalizeImage(bytes: Uint8Array, mimeType: string): NormalizedImage | null {
  const source = nativeImage.createFromBuffer(Buffer.from(bytes))
  if (source.isEmpty()) return null
  const size = source.getSize()
  const target = fitImage(size.width, size.height)
  const resized = target.width !== size.width || target.height !== size.height
  const image = resized ? source.resize({ ...target, quality: 'best' }) : source
  const jpeg = mimeType === 'image/jpeg' || mimeType === 'image/jpg'
  return {
    bytes: jpeg ? image.toJPEG(JPEG_QUALITY) : image.toPNG(),
    mimeType: jpeg ? 'image/jpeg' : 'image/png',
    ...target
  }
}

/** A JPEG of at most `maxBytes` for a remote screen: readable text matters more there than the provider limits. */
export function shrinkToJpeg(bytes: Buffer, maxBytes: number): Buffer | null {
  const source = nativeImage.createFromBuffer(bytes)
  if (source.isEmpty()) return null
  const { width, height } = source.getSize()
  for (const edge of [2048, 1600, 1280, 960, 640]) {
    const scale = Math.min(1, edge / Math.max(width, height))
    const image = scale < 1
      ? source.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), quality: 'best' })
      : source
    const jpeg = image.toJPEG(JPEG_QUALITY)
    if (jpeg.length <= maxBytes) return jpeg
  }
  return null
}
