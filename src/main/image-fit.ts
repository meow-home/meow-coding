export const MAX_LONG_EDGE = 1568
export const MAX_PIXELS = 1_150_000

/** Largest size every vision provider accepts without shrinking it again. */
export function fitImage(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, MAX_LONG_EDGE / Math.max(width, height), Math.sqrt(MAX_PIXELS / (width * height)))
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale))
  }
}
