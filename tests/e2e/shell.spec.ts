import { test, expect, _electron as electron, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

// The shell layout: rooms, the shelf, movable windows, the palette and the quick
// settings. The shell is the default, so a fresh profile (no stored
// `meow.layout`) opens it; each test seeds its own userData.

const LAYOUT_KEY = 'meow.layout'
const ROOM_STORAGE_PREFIX = 'meow.shell.windows.'
const WIDGET_COLUMN_WIDTH = 264

// Windows can hold a temp directory for a moment after app.close() (a shell or
// conhost releasing its cwd handle), longer than the usual 5x200ms retry. A
// cleanup failure must never fail the test — the OS reclaims the temp dir — but
// assertions run before it and are never swallowed.
function cleanupDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
  } catch (error) {
    console.warn(`[e2e] could not remove ${dir}: ${(error as Error).message}`)
  }
}

interface SeedProject {
  path: string
  name: string
  session: string
}

function seedWorkspaces(userData: string, projects: SeedProject[]): void {
  const workspaces = projects.map(project => ({
    projectPath: project.path,
    name: project.name,
    agents: [{
      id: `e2e-${project.name.toLowerCase()}`,
      name: project.session,
      templateId: 'meow',
      cwd: project.path,
      kind: 'native'
    }]
  }))
  writeFileSync(path.join(userData, 'workspaces.json'), JSON.stringify(workspaces, null, 2))
  // Mark the one-time v0.37 "single native session" migration as already done:
  // without this flag main rewrites every seeded workspace to one fresh session
  // with a new random id (src/main/fresh-start.ts), discarding the fixtures.
  writeFileSync(path.join(userData, '.sessions-model-reset'), String(Date.now()))
}

async function launchShell(userData: string): Promise<{ app: ElectronApplication; window: Page }> {
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env as Record<string, string>, MEOW_USER_DATA: userData }
  })
  const window = await app.firstWindow()
  // A fresh profile stores no layout choice and must open in the shell.
  await expect(window.locator('.shell-topbar')).toBeVisible()
  expect(await window.evaluate(key => localStorage.getItem(key), LAYOUT_KEY)).toBeNull()
  // The shell's window geometry is animated (240 ms left/top/width/height). An
  // occluded/backgrounded e2e window can stop compositing frames, freezing a
  // transition halfway, so the spec runs with reduced motion: the app's own
  // media query drops every transition and geometry lands in one step.
  await window.emulateMedia({ reducedMotion: 'reduce' })
  return { app, window }
}

/** The chat window of the room that is currently showing. */
function activeChat(window: Page) {
  return window.locator('.shell-room-layer:not(.workspace-hidden) .shell-window[data-kind="chat"]')
}

async function waitForChat(window: Page): Promise<void> {
  await expect(activeChat(window)).toBeVisible()
}

function boxOf(window: Page, selector: string) {
  return window.locator(selector).first().boundingBox()
}

/**
 * Waits until the element's box is identical in two samples 120 ms apart, then
 * returns it. Playwright's own actionability "stable" check samples animation
 * frames; while the e2e window is backgrounded/occluded those frames can stall,
 * leaving a click waiting forever on an element that has long stopped moving.
 */
async function stableBox(window: Page, locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  let previous = ''
  await expect.poll(async () => {
    const box = await locator.boundingBox()
    if (!box) return 'missing'
    const key = [box.x, box.y, box.width, box.height].map(value => Math.round(value)).join(',')
    const stable = key === previous
    previous = key
    return stable ? 'stable' : 'moving'
  }, { timeout: 20000, intervals: [120] }).toBe('stable')
  const box = await locator.boundingBox()
  if (!box) throw new Error('element has no box')
  return box
}

/** Clicks an element at its settled center. `locator.click()` waits for a stable
 *  box across two animation frames; an occluded/backgrounded e2e window can stop
 *  producing frames, so that wait never ends. This checks visibility/enabled
 *  state, waits for the box with timers, then sends a real mouse click. */
async function clickAt(window: Page, locator: Locator): Promise<void> {
  await expect(locator).toBeVisible()
  await expect(locator).toBeEnabled()
  const box = await stableBox(window, locator)
  await window.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
}

/** Drags a window's title bar by a pixel delta (no edge snap). */
async function dragTitleBar(window: Page, kind: string, dx: number, dy: number): Promise<void> {
  const bar = window.locator(`.shell-window[data-kind="${kind}"] .shell-window-bar`)
  const box = await stableBox(window, bar)
  await window.mouse.move(box.x + 80, box.y + box.height / 2)
  await window.mouse.down()
  // One move (not a stepped path): each step is a CDP round-trip, and a loaded
  // machine turns a 12-step drag into a minute of input dispatch.
  await window.mouse.move(box.x + 80 + dx, box.y + box.height / 2 + dy)
  await window.mouse.up()
}

function workspace(): { userData: string; projects: SeedProject[]; cleanup: () => void } {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  const alpha = mkdtempSync(path.join(tmpdir(), 'meow-alpha-'))
  const beta = mkdtempSync(path.join(tmpdir(), 'meow-beta-'))
  return {
    userData,
    projects: [
      { path: alpha, name: 'Alpha', session: 'one' },
      { path: beta, name: 'Beta', session: 'two' }
    ],
    cleanup: () => {
      cleanupDir(userData)
      cleanupDir(alpha)
      cleanupDir(beta)
    }
  }
}

test('rooms render and clicking one switches the room', async () => {
  const { userData, projects, cleanup } = workspace()
  try {
    seedWorkspaces(userData, projects)
    const { app, window } = await launchShell(userData)
    try {
      await expect(window.locator('.shell-room')).toHaveCount(2)
      await expect(window.locator('.shell-room-name')).toHaveText(['Alpha', 'Beta'])
      await expect(window.locator('.shell-room.on .shell-room-name')).toHaveText('Alpha')
      await waitForChat(window)
      await expect(window.locator('.shell-room-layer:not(.workspace-hidden) .shell-rail .session-row')).toHaveText(['one'])

      await clickAt(window, window.locator('.shell-room', { hasText: 'Beta' }))
      await expect(window.locator('.shell-room.on .shell-room-name')).toHaveText('Beta')
      await expect(window.locator('.shell-room-layer:not(.workspace-hidden) .shell-rail .session-row')).toHaveText(['two'])
      await expect(window.locator('.shell-room-layer:not(.workspace-hidden) .shell-window[data-kind="chat"] .shell-window-sub')).toHaveText('Beta')
    } finally {
      await app.close()
    }
  } finally {
    cleanup()
  }
})

test('the terminal opens from the shelf as a window', async () => {
  const { userData, projects, cleanup } = workspace()
  try {
    seedWorkspaces(userData, projects)
    const { app, window } = await launchShell(userData)
    try {
      await waitForChat(window)
      // A freshly opened project starts on its draft pane: pick the seeded
      // session so the shelf launcher has a real session to open.
      await clickAt(window, window.locator('.shell-room-layer:not(.workspace-hidden) .shell-rail .session-row').first())
      await clickAt(window, window.locator('.shell-launcher.app-terminal'))
      await expect(window.locator('.shell-window[data-kind="terminal"]')).toBeVisible()
      await expect(window.locator('.shell-window[data-kind="terminal"] .xterm')).toBeVisible({ timeout: 20000 })
      await expect(window.locator('.shell-launcher.app-terminal.running')).toHaveCount(1)
      // Close the window before the app so app.close() kills the tree from a
      // settled panel; the project dir cleanup retries (and never fails the test)
      // while Windows releases the shell's cwd handle.
      await clickAt(window, window.locator('.shell-window[data-kind="terminal"] .shell-window-btn[aria-label="Close window"]'))
      await expect(window.locator('.shell-window[data-kind="terminal"]')).toHaveCount(0)
    } finally {
      await app.close()
    }
  } finally {
    cleanup()
  }
})

test('dragging the title bar to the left edge snaps to half the work area', async () => {
  const { userData, projects, cleanup } = workspace()
  try {
    seedWorkspaces(userData, projects)
    const { app, window } = await launchShell(userData)
    try {
      await waitForChat(window)
      const main = await boxOf(window, '.shell-main')
      if (!main) throw new Error('no work area')
      const widgets = await window.locator('.shell-widgets').count()
      const free = main.width - (widgets > 0 ? WIDGET_COLUMN_WIDTH : 0)

      const bar = window.locator('.shell-window[data-kind="chat"] .shell-window-bar')
      const barBox = await stableBox(window, bar)
      await window.mouse.move(barBox.x + 80, barBox.y + barBox.height / 2)
      await window.mouse.down()
      await window.mouse.move(main.x + 2, barBox.y + barBox.height / 2)
      await expect(window.locator('.shell-snap-preview.left')).toHaveCount(1)
      await window.mouse.up()

      await expect(window.locator('.shell-window[data-kind="chat"].shell-window-snap-left')).toHaveCount(1)
      // The snap animates into place: poll until the frame settles.
      await expect.poll(async () => {
        const box = await boxOf(window, '.shell-window[data-kind="chat"]')
        return box ? Math.round(Math.abs(box.width - free / 2)) : 999
      }).toBeLessThanOrEqual(2)
      await expect.poll(async () => {
        const box = await boxOf(window, '.shell-window[data-kind="chat"]')
        return box ? Math.round(Math.abs(box.x - main.x)) : 999
      }).toBeLessThanOrEqual(2)
    } finally {
      await app.close()
    }
  } finally {
    cleanup()
  }
})

test('double-clicking the title bar maximizes and restores', async () => {
  const { userData, projects, cleanup } = workspace()
  try {
    seedWorkspaces(userData, projects)
    const { app, window } = await launchShell(userData)
    try {
      await waitForChat(window)
      const main = await boxOf(window, '.shell-main')
      if (!main) throw new Error('no work area')

      const bar = window.locator('.shell-window[data-kind="chat"] .shell-window-bar')
      const barBox = await stableBox(window, bar)
      await window.mouse.dblclick(barBox.x + barBox.width / 2, barBox.y + barBox.height / 2)
      await expect(window.locator('.shell-window[data-kind="chat"].shell-window-max')).toHaveCount(1)
      await expect.poll(async () => {
        const box = await boxOf(window, '.shell-window[data-kind="chat"]')
        return box ? Math.round(Math.abs(box.width - main.width)) : 999
      }).toBeLessThanOrEqual(2)
      await expect.poll(async () => {
        const box = await boxOf(window, '.shell-window[data-kind="chat"]')
        return box ? Math.round(Math.abs(box.height - main.height)) : 999
      }).toBeLessThanOrEqual(2)

      const maximizedBar = await stableBox(window, bar)
      await window.mouse.dblclick(maximizedBar.x + maximizedBar.width / 2, maximizedBar.y + maximizedBar.height / 2)
      await expect(window.locator('.shell-window[data-kind="chat"].shell-window-normal')).toHaveCount(1)
      await expect.poll(async () => {
        const box = await boxOf(window, '.shell-window[data-kind="chat"]')
        return box ? Math.round(box.width) : main.width
      }).toBeLessThan(Math.round(main.width - 100))
    } finally {
      await app.close()
    }
  } finally {
    cleanup()
  }
})

test('Ctrl+K opens the palette, Enter on a room switches, Esc closes', async () => {
  const { userData, projects, cleanup } = workspace()
  try {
    seedWorkspaces(userData, projects)
    const { app, window } = await launchShell(userData)
    try {
      await waitForChat(window)
      await window.keyboard.press('Control+k')
      await expect(window.locator('.command-palette')).toBeVisible()
      await expect(window.locator('.palette-input')).toBeFocused()

      await window.locator('.palette-input').fill('Beta')
      // Sessions first (Beta's session matches by project name), then the room.
      const roomItem = window.locator('.palette-section').filter({ hasText: 'Rooms' }).locator('.palette-item')
      await expect(roomItem).toHaveCount(1)
      await expect(roomItem).toContainText('Beta')
      await window.locator('.palette-input').press('ArrowDown')
      await expect(roomItem).toHaveClass(/selected/)
      await window.locator('.palette-input').press('Enter')

      await expect(window.locator('.command-palette')).toHaveCount(0)
      await expect(window.locator('.shell-room.on .shell-room-name')).toHaveText('Beta')

      await window.keyboard.press('Control+k')
      await expect(window.locator('.command-palette')).toBeVisible()
      await window.keyboard.press('Escape')
      await expect(window.locator('.command-palette')).toHaveCount(0)
    } finally {
      await app.close()
    }
  } finally {
    cleanup()
  }
})

test('quick settings change the theme and the accent', async () => {
  const { userData, projects, cleanup } = workspace()
  try {
    seedWorkspaces(userData, projects)
    const { app, window } = await launchShell(userData)
    try {
      await waitForChat(window)
      const background = () => window.locator('.shell').evaluate(el => getComputedStyle(el).backgroundColor)
      const accent = () => window.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ac').trim())
      const darkBackground = await background()
      expect(await accent()).toBe('#6366F1')

      await clickAt(window, window.locator('.shell-icon-btn[aria-label="Quick settings"]'))
      await clickAt(window, window.locator('.qs-seg button', { hasText: 'Light' }))
      await expect(window.locator('html')).toHaveAttribute('data-theme', 'light')
      await expect.poll(background).not.toBe(darkBackground)

      await clickAt(window, window.locator('.qs-swatch[aria-label="Rose"]'))
      await expect.poll(accent).toBe('#F43F5E')
      await expect(window.locator('.qs-swatch[aria-label="Rose"]')).toHaveAttribute('aria-pressed', 'true')
      expect(await window.evaluate(() => localStorage.getItem('meow.accent'))).toBe('rose')
    } finally {
      await app.close()
    }
  } finally {
    cleanup()
  }
})

test('the layout and the window geometry survive a reload', async () => {
  const { userData, projects, cleanup } = workspace()
  try {
    seedWorkspaces(userData, projects)
    const { app, window } = await launchShell(userData)
    try {
      await waitForChat(window)
      const main = await boxOf(window, '.shell-main')
      const chat = window.locator('.shell-window[data-kind="chat"]')
      const before = await boxOf(window, '.shell-window[data-kind="chat"]')
      if (!before || !main) throw new Error('no chat window')
      await dragTitleBar(window, 'chat', 120, 60)
      await expect.poll(async () => (await boxOf(window, '.shell-window[data-kind="chat"]'))?.x ?? 0)
        .toBeGreaterThan(before.x + 100)
      await stableBox(window, chat)
      const moved = await boxOf(window, '.shell-window[data-kind="chat"]')
      if (!moved) throw new Error('no moved chat window')

      // The room state is persisted with a 250 ms debounce, so a drag can leave
      // an intermediate write behind: wait until the stored fraction converts
      // back to the final on-screen x (a mid-drag write is at least a step away).
      const key = `${ROOM_STORAGE_PREFIX}${projects[0].path}`
      const expectedX = moved.x - main.x
      await expect.poll(async () => window.evaluate(({ storageKey, width, px }) => {
        const raw = localStorage.getItem(storageKey)
        if (!raw) return 9999
        try {
          const room = JSON.parse(raw) as { windows?: { chat?: { geom?: { x?: number } } } }
          const x = room.windows?.chat?.geom?.x
          return x === undefined ? 9999 : Math.round(Math.abs(x * width - px))
        } catch {
          return 9999
        }
      }, { storageKey: key, width: main.width, px: expectedX })).toBeLessThanOrEqual(1)

      await window.reload()
      await expect(window.locator('.shell-topbar')).toBeVisible()
      await expect(window.locator('.sidebar')).toHaveCount(0)
      await waitForChat(window)
      const after = await boxOf(window, '.shell-window[data-kind="chat"]')
      expect(Math.abs((after?.x ?? 0) - moved.x)).toBeLessThanOrEqual(2)
      expect(Math.abs((after?.y ?? 0) - moved.y)).toBeLessThanOrEqual(2)
    } finally {
      await app.close()
    }
  } finally {
    cleanup()
  }
})
