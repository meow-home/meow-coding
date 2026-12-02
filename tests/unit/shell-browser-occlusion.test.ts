import { describe, expect, it } from 'vitest'
import { browserContentRect, browserCovered } from '../../src/renderer/src/shell/browser-occlusion'
import type { RoomWindows, WindowMode, WindowState } from '../../src/renderer/src/shell/window-manager'

const AREA = { width: 1000, height: 800 }

function win(
  x: number,
  y: number,
  w: number,
  h: number,
  z: number,
  mode: WindowMode = 'normal',
  minimized = false
): WindowState {
  return { geom: { x, y, w, h }, prev: { x, y, w, h }, mode, minimized, z }
}

// Browser on the right half: px (500, 0, 500, 800); its content starts under the
// 40px title bar, at (500, 40, 500, 760).
function room(extra: Partial<Record<'chat' | 'terminal' | 'files' | 'git', WindowState>> = {}, browser = win(0.5, 0, 0.5, 1, 5)): RoomWindows {
  return {
    windows: { browser, ...extra },
    focused: 'browser'
  }
}

describe('browserContentRect', () => {
  it('starts below the 40px title bar', () => {
    expect(browserContentRect(room(), AREA)).toEqual({ x: 500, y: 40, w: 500, h: 760 })
  })

  it('is null when the browser is minimized or missing', () => {
    expect(browserContentRect(room({}, win(0.5, 0, 0.5, 1, 5, 'normal', true)), AREA)).toBeNull()
    expect(browserContentRect({ windows: {}, focused: null }, AREA)).toBeNull()
  })
})

describe('browserCovered', () => {
  it('is false when there is no browser window', () => {
    expect(browserCovered({ windows: {}, focused: null }, AREA)).toBe(false)
  })

  it('detects a window above that overlaps the content', () => {
    expect(browserCovered(room({ files: win(0.4, 0, 0.3, 0.5, 6) }), AREA)).toBe(true)
  })

  it('ignores windows that only touch an edge', () => {
    // Right edge at 500px: the browser content starts exactly there.
    expect(browserCovered(room({ files: win(0.2, 0, 0.3, 1, 6) }), AREA)).toBe(false)
    // Bottom edge at 40px: the browser content starts exactly there.
    expect(browserCovered(room({ files: win(0.5, 0, 0.5, 0.05, 6) }), AREA)).toBe(false)
  })

  it('ignores a minimized window above', () => {
    expect(browserCovered(room({ files: win(0.4, 0, 0.3, 0.5, 6, 'normal', true) }), AREA)).toBe(false)
  })

  it('ignores windows below the browser in z-order', () => {
    expect(browserCovered(room({ files: win(0.4, 0, 0.3, 0.5, 4) }), AREA)).toBe(false)
  })

  it('detects a maximized window above', () => {
    expect(browserCovered(room({ chat: win(0, 0, 1, 1, 7, 'max') }), AREA)).toBe(true)
  })

  it('detects a snapped window above covering the browser half', () => {
    expect(browserCovered(room({ terminal: win(0.5, 0, 0.5, 1, 8, 'snap-right') }), AREA)).toBe(true)
  })

  it('does not count a window above that only overlaps the title bar', () => {
    // 0.05 * 800 = 40px tall: it ends where the browser content begins.
    expect(browserCovered(room({ files: win(0.5, 0, 0.5, 0.05, 9) }), AREA)).toBe(false)
  })

  it('is false when the browser itself is minimized', () => {
    expect(browserCovered(room({ files: win(0.4, 0, 0.3, 0.5, 6) }, win(0.5, 0, 0.5, 1, 5, 'normal', true)), AREA)).toBe(false)
  })

  it('is false when the browser is the top window', () => {
    const state: RoomWindows = {
      windows: { browser: win(0.5, 0, 0.5, 1, 9), files: win(0.4, 0, 0.3, 0.5, 6) },
      focused: 'browser'
    }
    expect(browserCovered(state, AREA)).toBe(false)
  })
})
