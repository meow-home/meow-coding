import type { Point, Rect, Size } from './types'

/** What a screenshot shows. `region` is in physical pixels from the window's top-left corner. */
export interface CaptureFrame {
  windowId: string
  window: Size
  region: Rect
  image: Size
}

export type MappedPoint = { ok: true; x: number; y: number } | { ok: false; reason: 'stale' | 'outside' }

/**
 * Screenshot pixel → physical pixel relative to the window, so the result does
 * not depend on where the window is now. A resized window has a new layout,
 * which makes the screenshot useless for clicking.
 */
export function toWindowPoint(frame: CaptureFrame | undefined, point: Point, current: Size): MappedPoint {
  if (!frame || frame.window.width !== current.width || frame.window.height !== current.height) {
    return { ok: false, reason: 'stale' }
  }
  const { region, image } = frame
  const inside = point.x >= 0 && point.y >= 0 && point.x < image.width && point.y < image.height
  if (!inside) return { ok: false, reason: 'outside' }
  // The centre of the screenshot pixel, which can cover more than one real pixel.
  return {
    ok: true,
    x: region.x + Math.floor((point.x + 0.5) * region.width / image.width),
    y: region.y + Math.floor((point.y + 0.5) * region.height / image.height)
  }
}

/** Window-relative rectangle → screenshot pixels, clipped; null when it is not in the picture. */
export function toImageRect(frame: CaptureFrame, rect: Rect): Rect | null {
  const { region, image } = frame
  const sx = image.width / region.width
  const sy = image.height / region.height
  const left = Math.max(0, Math.round((rect.x - region.x) * sx))
  const top = Math.max(0, Math.round((rect.y - region.y) * sy))
  const right = Math.min(image.width, Math.round((rect.x + rect.width - region.x) * sx))
  const bottom = Math.min(image.height, Math.round((rect.y + rect.height - region.y) * sy))
  if (right <= left || bottom <= top) return null
  return { x: left, y: top, width: right - left, height: bottom - top }
}
