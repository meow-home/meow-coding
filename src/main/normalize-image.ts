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
