import { describe, expect, it } from 'vitest'
import {
  CASCADE_STEP,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  TITLE_BAR_HEIGHT,
  emptyRoom,
  fromPixels,
  parseRoom,
  reduceRoomWindows,
  roomStorageKey,
  serializeRoom,
  syncRoomWindows,
  toPixels,
  windowLaunch,
  type RoomWindows,
  type WindowKind
} from '../../src/renderer/src/shell/window-manager'

const AREA = { width: 1600, height: 900, widgetWidth: 320 }
const NO_WIDGETS = { width: 1600, height: 900 }

function open(kind: WindowKind, state: RoomWindows = emptyRoom(), area = AREA): RoomWindows {
  return reduceRoomWindows(state, { type: 'open', kind }, area)
}

function px(state: RoomWindows, kind: WindowKind, area = AREA) {
  return toPixels(state.windows[kind]!.geom, area)
}

describe('default placement', () => {
  it('puts the chat window on the left at 64% of the free width', () => {
    const state = open('chat')
    const rect = px(state, 'chat')
    expect(rect.x).toBe(0)
    expect(rect.y).toBe(0)
    expect(rect.w).toBeCloseTo(1280 * 0.64)
    expect(rect.h).toBe(900)
    expect(state.focused).toBe('chat')
  })

  it('puts the browser top right and the terminal bottom right of the free area', () => {
    const state = open('terminal', open('browser'))
    const browser = px(state, 'browser')
    const terminal = px(state, 'terminal')
    expect(browser.x + browser.w).toBeCloseTo(1280)
    expect(browser.y).toBe(0)
    expect(terminal.x + terminal.w).toBeCloseTo(1280)
    expect(terminal.y + terminal.h).toBeCloseTo(900)
    expect(browser.x).toBeCloseTo(terminal.x)
    expect(browser.h + terminal.h).toBeCloseTo(900)
  })

  it('cascades other windows 28px from the most recently opened one', () => {
    const first = open('files')
    const files = px(first, 'files')
    expect(files.x).toBe(0)
    expect(files.y).toBe(0)
    expect(files.w).toBeCloseTo(1280 * 0.5)
    expect(files.h).toBeCloseTo(900 * 0.6)

    const second = open('git', first)
    const git = px(second, 'git')
    expect(git.x).toBeCloseTo(files.x + CASCADE_STEP)
    expect(git.y).toBeCloseTo(files.y + CASCADE_STEP)
    expect(git.w).toBeCloseTo(files.w)
    expect(git.h).toBeCloseTo(files.h)
  })

  it('never places a window smaller than the minimum size', () => {
    const small = { width: 800, height: 500 }
    const state = open('browser', emptyRoom(), small)
    const rect = px(state, 'browser', small)
    expect(rect.w).toBeGreaterThanOrEqual(MIN_WINDOW_WIDTH)
    expect(rect.h).toBeGreaterThanOrEqual(MIN_WINDOW_HEIGHT)
  })

  it('re-opening an existing window restores and focuses it', () => {
    let state = open('terminal')
    state = reduceRoomWindows(state, { type: 'minimize', kind: 'terminal' }, AREA)
    expect(state.windows.terminal!.minimized).toBe(true)
    state = reduceRoomWindows(state, { type: 'open', kind: 'terminal' }, AREA)
    expect(state.windows.terminal!.minimized).toBe(false)
    expect(state.focused).toBe('terminal')
    expect(state.windows.terminal!.z).toBeGreaterThan(state.windows.chat?.z ?? 0)
  })
})

describe('focus and z-order', () => {
  it('raises the clicked window above every other window', () => {
    let state = open('terminal', open('browser', open('chat')))
    expect(state.focused).toBe('terminal')
    state = reduceRoomWindows(state, { type: 'focus', kind: 'chat' }, AREA)
    expect(state.focused).toBe('chat')
    const z = state.windows.chat!.z
    expect(z).toBeGreaterThan(state.windows.terminal!.z)
    expect(z).toBeGreaterThan(state.windows.browser!.z)
    expect([state.windows.chat!.z, state.windows.browser!.z, state.windows.terminal!.z].filter(v => v === z)).toHaveLength(1)
  })

  it('does not focus a minimized window', () => {
    let state = open('terminal', open('chat'))
    state = reduceRoomWindows(state, { type: 'minimize', kind: 'terminal' }, AREA)
    state = reduceRoomWindows(state, { type: 'focus', kind: 'terminal' }, AREA)
    expect(state.focused).toBe('chat')
  })

  it('focuses the next highest visible window after minimizing or closing', () => {
    let state = open('terminal', open('browser', open('chat')))
    state = reduceRoomWindows(state, { type: 'minimize', kind: 'terminal' }, AREA)
    expect(state.focused).toBe('browser')
    state = reduceRoomWindows(state, { type: 'close', kind: 'browser' }, AREA)
    expect(state.focused).toBe('chat')
    // Closing the chat window minimizes it, and nothing visible is left.
    state = reduceRoomWindows(state, { type: 'close', kind: 'chat' }, AREA)
    expect(state.windows.chat!.minimized).toBe(true)
    expect(state.focused).toBeNull()
  })

  it('leaves the focus alone when a background window closes', () => {
    let state = open('terminal', open('chat'))
    state = reduceRoomWindows(state, { type: 'close', kind: 'terminal' }, AREA)
    expect(state.focused).toBe('chat')
    expect(state.windows.terminal).toBeUndefined()
  })
})

describe('minimize and restore', () => {
  it('restores a minimized window and focuses it', () => {
    let state = open('browser', open('chat'))
    state = reduceRoomWindows(state, { type: 'minimize', kind: 'browser' }, AREA)
    state = reduceRoomWindows(state, { type: 'restore', kind: 'browser' }, AREA)
    expect(state.windows.browser!.minimized).toBe(false)
    expect(state.focused).toBe('browser')
  })

  it('restores a maximized window to its previous geometry', () => {
    let state = open('chat')
    const before = state.windows.chat!.geom
    state = reduceRoomWindows(state, { type: 'toggleMax', kind: 'chat' }, AREA)
    state = reduceRoomWindows(state, { type: 'restore', kind: 'chat' }, AREA)
    expect(state.windows.chat!.mode).toBe('normal')
    expect(state.windows.chat!.geom).toEqual(before)
  })

  it('ignores unknown windows', () => {
    const state = emptyRoom()
    expect(reduceRoomWindows(state, { type: 'restore', kind: 'git' }, AREA)).toBe(state)
    expect(reduceRoomWindows(state, { type: 'close', kind: 'git' }, AREA)).toBe(state)
    expect(reduceRoomWindows(state, { type: 'minimize', kind: 'git' }, AREA)).toBe(state)
    expect(reduceRoomWindows(state, { type: 'focus', kind: 'git' }, AREA)).toBe(state)
  })
})

describe('maximize and snap', () => {
  it('maximizes over the whole work area and restores the previous size', () => {
    let state = open('terminal')
    const before = state.windows.terminal!.geom
    state = reduceRoomWindows(state, { type: 'toggleMax', kind: 'terminal' }, AREA)
    expect(state.windows.terminal!.mode).toBe('max')
    expect(state.windows.terminal!.prev).toEqual(before)
    expect(state.windows.terminal!.geom).toEqual({ x: 0, y: 0, w: 1, h: 1 })
    state = reduceRoomWindows(state, { type: 'toggleMax', kind: 'terminal' }, AREA)
    expect(state.windows.terminal!.mode).toBe('normal')
    expect(state.windows.terminal!.geom).toEqual(before)
  })

  it('snaps to each half of the free width', () => {
    let state = open('terminal')
    const before = state.windows.terminal!.geom
    state = reduceRoomWindows(state, { type: 'snap', kind: 'terminal', side: 'left' }, AREA)
    expect(state.windows.terminal!.mode).toBe('snap-left')
    expect(px(state, 'terminal')).toEqual({ x: 0, y: 0, w: 640, h: 900 })
    expect(state.windows.terminal!.prev).toEqual(before)

    state = reduceRoomWindows(state, { type: 'snap', kind: 'terminal', side: 'right' }, AREA)
    expect(state.windows.terminal!.mode).toBe('snap-right')
    expect(px(state, 'terminal')).toEqual({ x: 640, y: 0, w: 640, h: 900 })
    // Re-snapping keeps the free-floating geometry to restore.
    expect(state.windows.terminal!.prev).toEqual(before)

    state = reduceRoomWindows(state, { type: 'restore', kind: 'terminal' }, AREA)
    expect(state.windows.terminal!.mode).toBe('normal')
    expect(state.windows.terminal!.geom).toEqual(before)
  })

  it('snaps a maximized window back to its pre-snap size, not the half width', () => {
    let state = open('terminal')
    const before = state.windows.terminal!.geom
    state = reduceRoomWindows(state, { type: 'toggleMax', kind: 'terminal' }, AREA)
    state = reduceRoomWindows(state, { type: 'snap', kind: 'terminal', side: 'left' }, AREA)
    expect(state.windows.terminal!.prev).toEqual(before)
    state = reduceRoomWindows(state, { type: 'snap', kind: 'terminal', side: 'max' }, AREA)
    expect(state.windows.terminal!.mode).toBe('max')
    state = reduceRoomWindows(state, { type: 'restore', kind: 'terminal' }, AREA)
    expect(state.windows.terminal!.geom).toEqual(before)
  })

  it('dragStartFromMax restores the size under the cursor', () => {
    let state = open('chat', emptyRoom(), NO_WIDGETS)
    const before = state.windows.chat!.geom
    expect(px(state, 'chat', NO_WIDGETS).w).toBeCloseTo(1024)
    state = reduceRoomWindows(state, { type: 'toggleMax', kind: 'chat' }, NO_WIDGETS)
    state = reduceRoomWindows(state, { type: 'dragStartFromMax', kind: 'chat', cursorX: 400 }, NO_WIDGETS)
    const win = state.windows.chat!
    expect(win.mode).toBe('normal')
    expect(win.geom.w).toBe(before.w)
    expect(win.geom.h).toBe(before.h)
    expect(win.geom.y).toBe(0)
    // The cursor sits at the same relative x inside the title bar.
    const rect = px(state, 'chat', NO_WIDGETS)
    expect((400 - rect.x) / rect.w).toBeCloseTo(0.25)
  })

  it('dragStartFromMax is a no-op on a normal window', () => {
    const state = open('chat')
    expect(reduceRoomWindows(state, { type: 'dragStartFromMax', kind: 'chat', cursorX: 10 }, AREA)).toBe(state)
  })
})

describe('move and resize', () => {
  it('moves by a pixel delta and keeps the title bar inside the work area', () => {
    let state = open('chat')
    state = reduceRoomWindows(state, { type: 'move', kind: 'chat', dx: 200, dy: 100 }, AREA)
    expect(px(state, 'chat')).toEqual({ x: 200, y: 100, w: 819.2, h: 900 })

    state = reduceRoomWindows(state, { type: 'move', kind: 'chat', dx: -5000, dy: -5000 }, AREA)
    expect(px(state, 'chat')).toEqual({ x: 0, y: 0, w: 819.2, h: 900 })

    state = reduceRoomWindows(state, { type: 'move', kind: 'chat', dx: 5000, dy: 5000 }, AREA)
    const rect = px(state, 'chat')
    expect(rect.x).toBeCloseTo(1600 - 819.2)
    expect(rect.y).toBeCloseTo(900 - TITLE_BAR_HEIGHT)
  })

  it('does not move or resize maximized and snapped windows', () => {
    let state = open('terminal')
    state = reduceRoomWindows(state, { type: 'toggleMax', kind: 'terminal' }, AREA)
    expect(reduceRoomWindows(state, { type: 'move', kind: 'terminal', dx: 10, dy: 10 }, AREA)).toBe(state)
    expect(reduceRoomWindows(state, { type: 'resize', kind: 'terminal', dw: 10, dh: 10 }, AREA)).toBe(state)
  })

  it('resizes from the bottom-right corner with a minimum size', () => {
    let state = open('terminal')
    state = reduceRoomWindows(state, { type: 'resize', kind: 'terminal', dw: -1000, dh: -1000 }, AREA)
    const rect = px(state, 'terminal')
    expect(rect.w).toBe(MIN_WINDOW_WIDTH)
    expect(rect.h).toBe(MIN_WINDOW_HEIGHT)

    state = reduceRoomWindows(state, { type: 'resize', kind: 'terminal', dw: 10000, dh: 10000 }, AREA)
    const grown = px(state, 'terminal')
    expect(grown.x + grown.w).toBeCloseTo(1600)
    expect(grown.y + grown.h).toBeCloseTo(900)
  })
})

describe('clampAll', () => {
  it('returns the same state when the work area did not change', () => {
    const state = open('terminal', open('chat'))
    expect(reduceRoomWindows(state, { type: 'clampAll' }, AREA)).toBe(state)
  })

  it('pulls an off-screen window back so its title bar is inside the area', () => {
    const state: RoomWindows = {
      windows: {
        files: {
          geom: { x: 0.9, y: 0.95, w: 0.3, h: 0.2 },
          prev: { x: 0.9, y: 0.95, w: 0.3, h: 0.2 },
          mode: 'normal',
          minimized: false,
          z: 1
        }
      },
      focused: 'files'
    }
    const next = reduceRoomWindows(state, { type: 'clampAll' }, { width: 1000, height: 600 })
    const rect = px(next, 'files', { width: 1000, height: 600 })
    expect(rect.w).toBe(MIN_WINDOW_WIDTH)
    expect(rect.x).toBe(1000 - MIN_WINDOW_WIDTH)
    expect(rect.y).toBe(600 - TITLE_BAR_HEIGHT)
  })

  it('shrinks a window larger than the work area', () => {
    const state: RoomWindows = {
      windows: {
        files: {
          geom: { x: 0, y: 0, w: 1, h: 1 },
          prev: { x: 0, y: 0, w: 1, h: 1 },
          mode: 'normal',
          minimized: false,
          z: 1
        }
      },
      focused: 'files'
    }
    const next = reduceRoomWindows(state, { type: 'clampAll' }, { width: 800, height: 500 })
    expect(next.windows.files!.geom).toEqual({ x: 0, y: 0, w: 1, h: 1 })
    const rect = px(next, 'files', { width: 800, height: 500 })
    expect(rect.w).toBe(800)
    expect(rect.h).toBe(500)
  })

  it('recomputes snapped geometry for the new free width', () => {
    let state = open('terminal')
    state = reduceRoomWindows(state, { type: 'snap', kind: 'terminal', side: 'left' }, AREA)
    expect(state.windows.terminal!.geom.w).toBeCloseTo(0.4)
    const next = reduceRoomWindows(state, { type: 'clampAll' }, NO_WIDGETS)
    expect(next.windows.terminal!.geom.w).toBeCloseTo(0.5)
    expect(next.windows.terminal!.mode).toBe('snap-left')
  })

  it('keeps exactly one visible focus', () => {
    let state = open('terminal', open('chat'))
    state = reduceRoomWindows(state, { type: 'minimize', kind: 'chat' }, AREA)
    expect(state.focused).toBe('terminal')
    state = reduceRoomWindows(state, { type: 'minimize', kind: 'terminal' }, AREA)
    expect(state.focused).toBeNull()
    const next = reduceRoomWindows(state, { type: 'clampAll' }, { width: 1200, height: 800 })
    expect(next.focused).toBeNull()
  })
})

describe('chat window', () => {
  it('cannot be closed: close minimizes it', () => {
    let state = open('chat')
    state = reduceRoomWindows(state, { type: 'close', kind: 'chat' }, AREA)
    expect(state.windows.chat).toBeDefined()
    expect(state.windows.chat!.minimized).toBe(true)
    expect(state.focused).toBeNull()
  })
})

describe('window launch and flag sync', () => {
  it('opens a missing window, restores a minimized one, focuses a background one and minimizes the focused one', () => {
    let state = open('terminal', open('chat'))
    expect(windowLaunch(state, 'files')).toEqual({ type: 'open' })

    state = reduceRoomWindows(state, { type: 'minimize', kind: 'terminal' }, AREA)
    expect(windowLaunch(state, 'terminal')).toEqual({ type: 'dispatch', action: { type: 'restore', kind: 'terminal' } })

    state = reduceRoomWindows(state, { type: 'focus', kind: 'chat' }, AREA)
    expect(windowLaunch(state, 'terminal')).toEqual({ type: 'dispatch', action: { type: 'restore', kind: 'terminal' } })
    expect(windowLaunch(state, 'chat')).toEqual({ type: 'dispatch', action: { type: 'minimize', kind: 'chat' } })
  })

  it('focuses a visible window that is not focused', () => {
    const state = open('terminal', open('chat'))
    expect(windowLaunch(state, 'chat')).toEqual({ type: 'dispatch', action: { type: 'focus', kind: 'chat' } })
  })

  it('syncs the window set to the open flags and always keeps the chat window', () => {
    const synced = syncRoomWindows(emptyRoom(), ['chat', 'terminal', 'git'], AREA)
    expect(Object.keys(synced.windows).sort()).toEqual(['chat', 'git', 'terminal'])
    expect(synced.focused).toBe('git')

    const next = syncRoomWindows(synced, ['chat', 'git'], AREA)
    expect(Object.keys(next.windows).sort()).toEqual(['chat', 'git'])

    const kept = syncRoomWindows(next, ['chat', 'git'], AREA)
    expect(kept).toBe(next)
  })

  it('never closes the chat window even when it is not listed as desired', () => {
    const state = open('chat')
    const next = syncRoomWindows(state, [], AREA)
    expect(next.windows.chat).toBeDefined()
    expect(next).toBe(state)
  })
})

describe('pixel helpers', () => {
  it('round-trips fractions through pixels', () => {
    const geom = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 }
    const rect = toPixels(geom, AREA)
    expect(rect).toEqual({ x: 160, y: 180, w: 480, h: 360 })
    expect(fromPixels(rect, AREA)).toEqual(geom)
  })

  it('handles a zero-sized work area', () => {
    expect(fromPixels({ x: 10, y: 10, w: 100, h: 100 }, { width: 0, height: 0 })).toEqual({ x: 0, y: 0, w: 0, h: 0 })
  })
})

describe('persistence', () => {
  it('builds the per-project storage key', () => {
    expect(roomStorageKey('E:/Git/meow-coding')).toBe('meow.shell.windows.E:/Git/meow-coding')
  })

  it('round-trips a room through serialize and parse', () => {
    let state = open('terminal', open('browser', open('chat')))
    state = reduceRoomWindows(state, { type: 'snap', kind: 'terminal', side: 'right' }, AREA)
    state = reduceRoomWindows(state, { type: 'minimize', kind: 'browser' }, AREA)
    state = reduceRoomWindows(state, { type: 'focus', kind: 'chat' }, AREA)
    const parsed = parseRoom(serializeRoom(state))
    expect(parsed).toEqual(state)
  })

  it('falls back to an empty room on bad JSON or wrong shapes', () => {
    expect(parseRoom(null)).toEqual(emptyRoom())
    expect(parseRoom('')).toEqual(emptyRoom())
    expect(parseRoom('not json')).toEqual(emptyRoom())
    expect(parseRoom('[]')).toEqual(emptyRoom())
    expect(parseRoom('{"windows": 5}')).toEqual(emptyRoom())
    expect(parseRoom('null')).toEqual(emptyRoom())
  })

  it('drops bad entries and keeps the good ones', () => {
    const raw = JSON.stringify({
      windows: {
        chat: { geom: { x: 0, y: 0, w: 0.5, h: 1 }, prev: { x: 0, y: 0, w: 0.5, h: 1 }, mode: 'normal', minimized: false, z: 2 },
        terminal: { geom: { x: 2, y: 0, w: 0.5, h: 1 }, prev: { x: 0, y: 0, w: 0.5, h: 1 }, mode: 'normal', minimized: false, z: 3 },
        git: { geom: 'nope', prev: null, mode: 'max', minimized: false, z: 1 },
        piano: { geom: { x: 0, y: 0, w: 0.2, h: 0.2 }, prev: { x: 0, y: 0, w: 0.2, h: 0.2 }, mode: 'normal', minimized: false, z: 9 }
      },
      focused: 'terminal'
    })
    const parsed = parseRoom(raw)
    expect(Object.keys(parsed.windows)).toEqual(['chat'])
    expect(parsed.focused).toBe('chat')
  })

  it('normalizes unknown modes, flags and z values', () => {
    const raw = JSON.stringify({
      windows: {
        files: { geom: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 }, mode: 'sideways', minimized: 'yes', z: -4 }
      },
      focused: 'files'
    })
    const parsed = parseRoom(raw)
    expect(parsed.windows.files).toEqual({
      geom: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 },
      prev: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 },
      mode: 'normal',
      minimized: false,
      z: 0
    })
    expect(parsed.focused).toBe('files')
  })

  it('falls back to the top visible window when the stored focus is unusable', () => {
    const raw = JSON.stringify({
      windows: {
        chat: { geom: { x: 0, y: 0, w: 0.5, h: 1 }, prev: { x: 0, y: 0, w: 0.5, h: 1 }, mode: 'normal', minimized: false, z: 1 },
        terminal: { geom: { x: 0.5, y: 0, w: 0.3, h: 1 }, prev: { x: 0.5, y: 0, w: 0.3, h: 1 }, mode: 'normal', minimized: true, z: 5 },
        git: { geom: { x: 0.2, y: 0.2, w: 0.3, h: 0.3 }, prev: { x: 0.2, y: 0.2, w: 0.3, h: 0.3 }, mode: 'normal', minimized: false, z: 2 }
      },
      focused: 'terminal'
    })
    expect(parseRoom(raw).focused).toBe('git')
  })
})
