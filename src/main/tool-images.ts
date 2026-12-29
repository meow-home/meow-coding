import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { ToolImage } from '../shared/types'

export const IMAGE_RETENTION_MS = 30 * 86_400_000

const CACHE_ENTRIES = 24

export interface NormalizedImage {
  bytes: Uint8Array
  mimeType: 'image/png' | 'image/jpeg'
  width: number
  height: number
}

/** Decodes, shrinks and re-encodes an image; null when the bytes are not one. */
export type NormalizeImage = (bytes: Uint8Array, mimeType: string) => NormalizedImage | null

/**
 * Images returned by tools, one folder per session. The transcript stores only
 * the reference (`ToolImage`): base64 in the database would be read and
 * rewritten with the session.
 */
export class ToolImageStore {
  // A file's content never changes, so an entry cannot go stale. Every request
  // re-reads all live images, hence the cache.
  private cache = new Map<string, string>()

  constructor(private root: string, private normalize: NormalizeImage) {}

  private dirFor(sessionId: string): string {
    const name = /^[a-zA-Z0-9_-]+$/.test(sessionId)
      ? sessionId
      : createHash('sha256').update(sessionId).digest('hex')
    return path.join(this.root, name)
  }

  async save(sessionId: string, bytes: Uint8Array, mimeType: string): Promise<ToolImage | null> {
    const image = this.normalize(bytes, mimeType)
    if (!image) return null
    const dir = this.dirFor(sessionId)
    await mkdir(dir, { recursive: true })
    // Named by content, so an unchanged screenshot keeps its path and the
    // tool-loop detector can tell a repeat from a new picture.
    const hash = createHash('sha256').update(image.bytes).digest('hex').slice(0, 32)
    const file = path.join(dir, `${hash}.${image.mimeType === 'image/png' ? 'png' : 'jpg'}`)
    await writeFile(file, image.bytes)
    return { path: file, mimeType: image.mimeType, width: image.width, height: image.height }
  }

  /** Copies a stored image into another session's folder, which is deleted with that session. */
  copyTo(sessionId: string, image: ToolImage): ToolImage {
    const dir = this.dirFor(sessionId)
    const file = path.join(dir, path.basename(image.path))
    try {
      mkdirSync(dir, { recursive: true })
      copyFileSync(image.path, file)
      return { ...image, path: file }
    } catch {
      return image
    }
  }

  /** Base64 content, or null when the file is gone. */
  load(file: string): string | null {
    const cached = this.cache.get(file)
    if (cached !== undefined) {
      this.cache.delete(file)
      this.cache.set(file, cached)
      return cached
    }
    let data: string
    try {
      data = readFileSync(file).toString('base64')
    } catch {
      return null
    }
    this.cache.set(file, data)
    if (this.cache.size > CACHE_ENTRIES) this.cache.delete(this.cache.keys().next().value!)
    return data
  }

  removeSession(sessionId: string): void {
    const dir = this.dirFor(sessionId)
    for (const file of [...this.cache.keys()]) {
      if (path.dirname(file) === dir) this.cache.delete(file)
    }
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch (err) {
      console.warn(`[meow] tool images: could not remove ${dir}:`, err)
    }
  }

  purgeOlderThan(cutoff: number): void {
    if (!existsSync(this.root)) return
    for (const entry of readdirSync(this.root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const dir = path.join(this.root, entry.name)
      try {
        let kept = 0
        for (const name of readdirSync(dir)) {
          const file = path.join(dir, name)
          if (statSync(file).mtimeMs < cutoff) rmSync(file, { force: true })
          else kept++
        }
        if (kept === 0) rmSync(dir, { recursive: true, force: true })
      } catch (err) {
        console.warn(`[meow] tool images: could not purge ${dir}:`, err)
      }
    }
  }
}
