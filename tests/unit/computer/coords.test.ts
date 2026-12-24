import { describe, expect, it } from 'vitest'
import { toImageRect, toWindowPoint, type CaptureFrame } from '../../../src/main/computer/coords'
import { fitImage } from '../../../src/main/image-fit'

const image = fitImage(1920, 1080)
const frame: CaptureFrame = {
  windowId: '1',
  window: { width: 1920, height: 1080 },
  region: { x: 0, y: 0, width: 1920, height: 1080 },
  image
}
const same = { x: 0, y: 0, width: 1920, height: 1080 }

describe('toWindowPoint', () => {
  it('maps the four corners back within a pixel', () => {
    expect(image).toEqual({ width: 1429, height: 804 })
    const right = image.width - 1
    const bottom = image.height - 1
    for (const [x, y, ex, ey] of [[0, 0, 0, 0], [right, 0, 1919, 0], [0, bottom, 0, 1079], [right, bottom, 1919, 1079]]) {
      const p = toWindowPoint(frame, { x, y }, same)
      if (!p.ok) throw new Error(p.reason)
      expect(Math.abs(p.x - ex)).toBeLessThanOrEqual(1)
      expect(Math.abs(p.y - ey)).toBeLessThanOrEqual(1)
    }
  })

  it('stays valid when the window moved, including to a monitor on the left', () => {
    const here = toWindowPoint(frame, { x: 700, y: 400 }, same)
    expect(toWindowPoint(frame, { x: 700, y: 400 }, { ...same, x: -1920, y: -200 })).toEqual(here)
  })

  it('adds the offset of a zoomed region', () => {
    const zoom: CaptureFrame = { ...frame, region: { x: 500, y: 300, width: 200, height: 100 }, image: { width: 200, height: 100 } }
    expect(toWindowPoint(zoom, { x: 10, y: 20 }, same)).toEqual({ ok: true, x: 510, y: 320 })
  })

  it('is stale after a resize or without a screenshot', () => {
    expect(toWindowPoint(frame, { x: 1, y: 1 }, { ...same, width: 1900 })).toEqual({ ok: false, reason: 'stale' })
    expect(toWindowPoint(undefined, { x: 1, y: 1 }, same)).toEqual({ ok: false, reason: 'stale' })
  })

  it('refuses a point outside the image', () => {
    for (const p of [{ x: -1, y: 0 }, { x: image.width, y: 0 }, { x: 0, y: image.height }, { x: NaN, y: 0 }]) {
      expect(toWindowPoint(frame, p, same)).toEqual({ ok: false, reason: 'outside' })
    }
  })
})

describe('toImageRect', () => {
  it('expresses an element in screenshot pixels', () => {
    expect(toImageRect(frame, { x: 960, y: 540, width: 192, height: 108 })).toEqual({ x: 715, y: 402, width: 142, height: 80 })
  })

  it('returns null for an element outside the captured region', () => {
    const zoom: CaptureFrame = { ...frame, region: { x: 0, y: 0, width: 100, height: 100 }, image: { width: 100, height: 100 } }
    expect(toImageRect(zoom, { x: 200, y: 10, width: 20, height: 20 })).toBeNull()
  })
})
