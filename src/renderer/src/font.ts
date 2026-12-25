export const DEFAULT_FONT_SIZE = 13
export const MIN_FONT_SIZE = 8
export const MAX_FONT_SIZE = 40
export const FONT_SIZE_STORAGE_KEY = 'meow.fontSize'
/** Fired on `window` after a font-size change so open settings stay in sync. */
export const FONT_SIZE_EVENT = 'meow:font-size'
/** Accumulated wheel delta that counts as one notch (Chromium reports ~100 per mouse notch). */
const WHEEL_NOTCH_DELTA = 50

/** Round to an integer and clamp to the allowed range (8–40px). */
export function clampFontSize(size: number): number {
  if (Number.isNaN(size)) return DEFAULT_FONT_SIZE
  const rounded = Math.round(size)
  if (rounded < MIN_FONT_SIZE) return MIN_FONT_SIZE
  if (rounded > MAX_FONT_SIZE) return MAX_FONT_SIZE
  return rounded
}

/** Parse a raw localStorage string; fall back to the default when invalid. */
export function parseFontSize(raw: string | null): number {
  if (raw === null || raw.trim() === '') return DEFAULT_FONT_SIZE
  const n = Number(raw)
  if (!Number.isFinite(n)) return DEFAULT_FONT_SIZE
  return clampFontSize(n)
}

/** Read the current size from localStorage (default 13). */
export function getFontSize(): number {
  return parseFontSize(localStorage.getItem(FONT_SIZE_STORAGE_KEY))
}

/**
 * Apply the size to <html> (and force <body> to follow the root). Every
 * surviving consumer reflows off the root font-size, so no change event is
 * needed; `watchFontSize` covers the cross-window case via `storage`.
 */
export function applyFontSize(size?: number): number {
  const resolved = clampFontSize(size ?? getFontSize())
  document.documentElement.style.fontSize = `${resolved}px`
  document.body.style.fontSize = '1rem'
  return resolved
}

/** Persist to localStorage and apply. Returns the resolved (clamped) size. */
export function setFontSize(size: number): number {
  const resolved = clampFontSize(size)
  localStorage.setItem(FONT_SIZE_STORAGE_KEY, String(resolved))
  const applied = applyFontSize(resolved)
  window.dispatchEvent(new CustomEvent<number>(FONT_SIZE_EVENT, { detail: applied }))
  return applied
}

/** Re-apply on `storage` events (another window changed the setting). */
export function watchFontSize(onChange?: (size: number) => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key !== FONT_SIZE_STORAGE_KEY) return
    const size = applyFontSize()
    window.dispatchEvent(new CustomEvent<number>(FONT_SIZE_EVENT, { detail: size }))
    onChange?.(size)
  }
  window.addEventListener('storage', onStorage)
  return () => window.removeEventListener('storage', onStorage)
}

/**
 * Ctrl/Cmd + mouse wheel zooms the whole app like the Settings font-size picker:
 * each wheel notch steps the base size by 1px (8–40, persisted by `setFontSize`).
 * Capture-phase so the page does not scroll and the chat feed does not treat the
 * gesture as a manual scroll; the image lightbox keeps Ctrl+wheel for its own zoom.
 */
export function watchWheelZoom(): () => void {
  let accumulated = 0
  const onWheel = (e: WheelEvent): void => {
    if (!(e.ctrlKey || e.metaKey) || e.deltaY === 0) return
    if (e.target instanceof Element && e.target.closest('.chat-lightbox')) return
    e.preventDefault()
    e.stopPropagation()
    const scale = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 330 : 1
    const delta = e.deltaY * scale
    if (accumulated !== 0 && Math.sign(delta) !== Math.sign(accumulated)) accumulated = 0
    accumulated += delta
    if (Math.abs(accumulated) < WHEEL_NOTCH_DELTA) return
    accumulated = 0
    setFontSize(getFontSize() + (delta < 0 ? 1 : -1))
  }
  window.addEventListener('wheel', onWheel, { passive: false, capture: true })
  return () => window.removeEventListener('wheel', onWheel, true)
}
