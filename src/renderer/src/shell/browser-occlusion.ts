// Whether a shell window paints over the native browser view. The view is a
// WebContentsView above all renderer HTML, so the shell freezes it to an image
// while another window overlaps it (`WindowLayer` owns the occlusion reason);
// this module only answers the geometry question.

import {
  TITLE_BAR_HEIGHT,
  WINDOW_KINDS,
  toPixels,
  type PixelRect,
  type RoomWindows,
  type WorkArea
} from './window-manager'

/** The browser window's content rect: the window minus its 40px title bar. */
export function browserContentRect(state: RoomWindows, area: WorkArea): PixelRect | null {
  const browser = state.windows.browser
  if (!browser || browser.minimized) return null
  const rect = toPixels(browser.geom, area)
  const height = rect.h - TITLE_BAR_HEIGHT
  if (rect.w <= 0 || height <= 0) return null
  return { x: rect.x, y: rect.y + TITLE_BAR_HEIGHT, w: rect.w, h: height }
}

// Strict on every side: windows that only touch edges do not cover.
function overlaps(a: PixelRect, b: PixelRect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}

/**
 * True when a visible window above the browser intersects its content rect.
 * A minimized (or absent) browser is never "covered": `WindowLayer` hides it
 * with a `cover` reason instead, and a room that is not current has no mounted
 * browser view at all.
 */
export function browserCovered(state: RoomWindows, area: WorkArea): boolean {
  const browser = state.windows.browser
  const content = browserContentRect(state, area)
  if (!browser || !content) return false
  for (const kind of WINDOW_KINDS) {
    if (kind === 'browser') continue
    const win = state.windows[kind]
    if (!win || win.minimized || win.z <= browser.z) continue
    if (overlaps(toPixels(win.geom, area), content)) return true
  }
  return false
}
