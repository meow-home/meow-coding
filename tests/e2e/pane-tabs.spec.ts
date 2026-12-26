import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

// The right side of a session is one pane with one tab strip. These specs drive the strip, the
// title-bar toggle, the per-session state and the maximize flag through the real app.

function cleanupDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

function seedWorkspaces(userData: string, alpha: string, beta: string): void {
  const workspaces = [
    {
      projectPath: alpha,
      name: 'Alpha',
      agents: [
        { id: 'alpha-1', name: 'first', templateId: 'meow', cwd: alpha, kind: 'native' },
        { id: 'alpha-2', name: 'second', templateId: 'meow', cwd: alpha, kind: 'native' }
      ]
    },
    {
      projectPath: beta,
      name: 'Beta',
      agents: [{ id: 'beta-1', name: 'only', templateId: 'meow', cwd: beta, kind: 'native' }]
    }
  ]
  writeFileSync(path.join(userData, 'workspaces.json'), JSON.stringify(workspaces, null, 2))
  writeFileSync(path.join(userData, '.sessions-model-reset'), String(Date.now()))
}

async function launch(userData: string): Promise<{ app: ElectronApplication; window: Page }> {
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env as Record<string, string>, MEOW_USER_DATA: userData }
  })
  const window = await app.firstWindow()
  await expect(window.locator('.project-row')).toHaveCount(2)
  return { app, window }
}

async function openSession(window: Page, project: string, index: number): Promise<void> {
  const block = window.locator('.project-row', { hasText: project }).locator('..')
  const toggle = block.locator('.project-toggle')
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
  await block.locator('.session-list .session-row').nth(index).click()
  await expect(window.locator('.session-row.active')).toHaveCount(1)
}

const tabs = (window: Page) => window.locator('.title-bar-pane .pane-tab')
const paneToggle = (window: Page) => window.getByRole('button', { name: 'Toggle pane', exact: true })

function rectOf(window: Page, selector: string) {
  return window.evaluate(sel => {
    const el = document.querySelector(sel)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, w: r.width, h: r.height }
  }, selector)
}

test('one strip hosts a terminal, a browser page and a file; the toggle and sessions keep them apart', async () => {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  const alpha = mkdtempSync(path.join(tmpdir(), 'meow-alpha-'))
  const beta = mkdtempSync(path.join(tmpdir(), 'meow-beta-'))
  writeFileSync(path.join(alpha, 'README.md'), '# Alpha\n')
  seedWorkspaces(userData, alpha, beta)
  const { app, window } = await launch(userData)
  try {
    await openSession(window, 'Alpha', 0)
    await expect(window.locator('.workspace-pane')).toHaveCount(0)

    // A terminal from the shortcut, a browser page from the + menu, a file from the sidebar.
    await window.keyboard.press(process.platform === 'darwin' ? 'Meta+Backquote' : 'Control+Backquote')
    await expect(tabs(window)).toHaveCount(1, { timeout: 20_000 })
    await expect(window.locator('.pane-tab[data-tab-key^="terminal:"]')).toHaveCount(1)

    await window.getByRole('button', { name: 'New tab', exact: true }).click()
    await window.getByRole('button', { name: 'New browser tab', exact: true }).click()
    await expect(window.locator('.pane-tab[data-tab-key^="browser:"]')).toHaveCount(1, { timeout: 20_000 })

    await window.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+F' : 'Control+Shift+F')
    await expect(window.locator('.files-filter-input')).toBeFocused()
    await window.locator('.files-tree-row', { hasText: 'README.md' }).dblclick()
    await expect(window.locator('.pane-tab[data-tab-key^="file:"]')).toHaveCount(1)

    // One strip, three tabs.
    await expect(window.locator('.title-bar-pane .pane-head')).toHaveCount(1)
    await expect(tabs(window)).toHaveCount(3)

    // The title-bar toggle hides the whole pane and brings the same tabs back.
    await paneToggle(window).click()
    await expect(window.locator('.workspace-pane')).toHaveCount(0)
    await paneToggle(window).click()
    await expect(tabs(window)).toHaveCount(3)

    // The second session has its own, empty pane; the first one is restored on return.
    await openSession(window, 'Alpha', 1)
    await expect(window.locator('.workspace-pane')).toHaveCount(0)
    await paneToggle(window).click()
    await expect(tabs(window)).toHaveCount(0)
    await expect(window.locator('.workspace-pane .pane-empty')).toBeVisible()
    await openSession(window, 'Alpha', 0)
    await expect(tabs(window)).toHaveCount(3)

    // Ctrl/Cmd+W closes the active tab (the file tab, opened last).
    await window.locator('.pane-tab.active').click()
    await window.keyboard.press(process.platform === 'darwin' ? 'Meta+w' : 'Control+w')
    await expect(tabs(window)).toHaveCount(2)
    await expect(window.locator('.pane-tab[data-tab-key^="file:"]')).toHaveCount(0)
  } finally {
    await app.close()
    cleanupDir(userData)
    cleanupDir(alpha)
    cleanupDir(beta)
  }
})

test('maximize covers the chat and resets when the project changes', async () => {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  const alpha = mkdtempSync(path.join(tmpdir(), 'meow-alpha-'))
  const beta = mkdtempSync(path.join(tmpdir(), 'meow-beta-'))
  seedWorkspaces(userData, alpha, beta)
  const { app, window } = await launch(userData)
  try {
    await openSession(window, 'Alpha', 0)
    await paneToggle(window).click()
    await expect(window.locator('.workspace-pane')).toBeVisible()
    // An empty pane shows the launcher and no toolbar: open a tab to reach Maximize.
    await window.locator('.pane-launcher-item', { hasText: 'Terminal' }).click()
    await expect(window.locator('.pane-tab[data-tab-key^="terminal:"]')).toHaveCount(1, { timeout: 20_000 })

    const docked = await rectOf(window, '.workspace-pane')
    const chat = await rectOf(window, '.chat-panel')
    // Docked too: the strip starts where the pane does, not after the session title's padding.
    const dockedSlot = await rectOf(window, '.title-bar-pane')
    expect(dockedSlot!.x).toBeCloseTo(docked!.x, 0)
    await window.getByRole('button', { name: 'Maximize pane', exact: true }).click()
    await expect(window.locator('.workspace-pane.maximized')).toBeVisible()

    // The strip still starts at the pane's left edge and the title-bar buttons stay clear of the
    // OS caption strip. The slot is measured from the pane, so a slot that kept the session
    // title's padding pushed the buttons right — a maximized pane overflowed the row and slid
    // them under the OS-painted caption buttons (invisible until a session switch re-measured).
    const strip = await window.evaluate(() => {
      const rect = (sel: string) => document.querySelector(sel)!.getBoundingClientRect()
      const right = document.querySelector('.title-bar-right')!
      return {
        slotLeft: rect('.title-bar-pane').left,
        paneLeft: rect('.workspace-pane.maximized').left,
        toolsRight: rect('.title-bar-tools').right,
        barRight: rect('.title-bar').right,
        caption: parseFloat(getComputedStyle(right).marginRight)
      }
    })
    expect(strip.slotLeft).toBeCloseTo(strip.paneLeft, 0)
    expect(strip.toolsRight).toBeLessThanOrEqual(strip.barRight - strip.caption + 0.5)

    // The maximized pane fills the pane area edge to edge, chat included.
    const main = await rectOf(window, '.main')
    const full = await rectOf(window, '.workspace-pane.maximized')
    expect(full!.x).toBeCloseTo(main!.x, 0)
    expect(full!.y).toBeCloseTo(main!.y, 0)
    expect(full!.w).toBeCloseTo(main!.w, 0)
    expect(full!.h).toBeCloseTo(main!.h, 0)
    expect(full!.w).toBeGreaterThan(docked!.w + 200)
    expect(full!.w).toBeGreaterThan(chat!.w)

    // Restoring docks it again at its own width.
    await window.getByRole('button', { name: 'Restore size', exact: true }).click()
    await expect(window.locator('.workspace-pane.maximized')).toHaveCount(0)
    const restored = await rectOf(window, '.workspace-pane')
    expect(restored!.w).toBeCloseTo(docked!.w, 0)

    // A maximized pane does not follow the user into another project.
    await window.getByRole('button', { name: 'Maximize pane', exact: true }).click()
    await expect(window.locator('.workspace-pane.maximized')).toBeVisible()
    await openSession(window, 'Beta', 0)
    await paneToggle(window).click()
    await expect(window.locator('.workspace-pane')).toBeVisible()
    await expect(window.locator('.workspace-pane.maximized')).toHaveCount(0)
    await openSession(window, 'Alpha', 0)
    await expect(window.locator('.workspace-pane')).toBeVisible()
    await expect(window.locator('.workspace-pane.maximized')).toHaveCount(0)
  } finally {
    await app.close()
    cleanupDir(userData)
    cleanupDir(alpha)
    cleanupDir(beta)
  }
})

test('a wide stored pane never squeezes the composer, and comes back when the window grows', async () => {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  const alpha = mkdtempSync(path.join(tmpdir(), 'meow-alpha-'))
  const beta = mkdtempSync(path.join(tmpdir(), 'meow-beta-'))
  seedWorkspaces(userData, alpha, beta)
  const { app, window } = await launch(userData)
  // Retried: Electron can garbage-collect the evaluate promise, and resizing twice is harmless.
  const resize = (width: number) => expect(() => app.evaluate(({ BrowserWindow }, w) => {
    BrowserWindow.getAllWindows()[0].setSize(w, 800)
  }, width)).toPass({ timeout: 10_000 })
  try {
    await window.evaluate(() => localStorage.setItem('meow.pane.width', '900'))
    await openSession(window, 'Alpha', 0)
    await paneToggle(window).click()
    await expect(window.locator('.workspace-pane')).toBeVisible()

    for (const [width, theme] of [[1400, 'dark'], [1150, 'dark'], [1150, 'bento-dark']] as const) {
      await window.evaluate(name => { document.documentElement.dataset.theme = name }, theme)
      await resize(width)
      await expect.poll(() => window.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(width)
      await expect.poll(async () => (await rectOf(window, '.main-panes'))!.w).toBeGreaterThan(445)
      const pane = await rectOf(window, '.workspace-pane')
      expect(pane!.w).toBeGreaterThanOrEqual(320)
      expect(pane!.w).toBeLessThan(900)
      const overflow = await window.evaluate(() => {
        // The longest model name must shorten instead of pushing the buttons out.
        const card = [...document.querySelectorAll('.chat-input')].find(el => el.getBoundingClientRect().width > 0)!
        card.querySelector('.model-label')!.textContent = 'a-very-long-provider/model-name-that-keeps-going-20261226'
        const right = card.getBoundingClientRect().right
        const buttons = [...card.querySelectorAll('.chat-input-bar button')].map(b => b.getBoundingClientRect())
        return { count: buttons.length, cut: buttons.filter(b => b.width === 0 || b.right > right).length }
      })
      expect(overflow.count).toBeGreaterThanOrEqual(4)
      expect(overflow.cut).toBe(0)
      // Bento draws its strip inside the pane, so only the other skins have the title-bar slot.
      if (theme === 'dark') expect((await rectOf(window, '.title-bar-pane'))!.x).toBeCloseTo(pane!.x, 0)
    }
    expect(await window.evaluate(() => localStorage.getItem('meow.pane.width'))).toBe('900')
    await window.evaluate(() => { document.documentElement.dataset.theme = 'dark' })

    // With enough room the preferred width is back (skipped on displays that cannot fit it).
    await resize(1800)
    await window.waitForTimeout(300)
    if (await window.evaluate(() => window.innerWidth) >= 1750) {
      await expect.poll(async () => (await rectOf(window, '.workspace-pane'))!.w).toBeCloseTo(900, 0)
    }
    await resize(1150)
    await expect.poll(async () => (await rectOf(window, '.workspace-pane'))!.w).toBeLessThan(500)

    // Dragging as far as it goes stops at the same limit.
    const grip = (await window.locator('.workspace-pane > .pane-resizer').boundingBox())!
    const before = await rectOf(window, '.workspace-pane')
    await window.mouse.move(grip.x + grip.width / 2, grip.y + 200)
    await window.mouse.down()
    await window.mouse.move(100, grip.y + 200, { steps: 5 })
    await window.mouse.up()
    expect((await rectOf(window, '.workspace-pane'))!.w).toBeCloseTo(before!.w, 0)
    expect(Number(await window.evaluate(() => localStorage.getItem('meow.pane.width')))).toBeCloseTo(before!.w, 0)

    // The minimum gives way too: a 640 px browser page may not squeeze the chat.
    await window.locator('.pane-launcher-item', { hasText: 'Browser' }).click()
    await expect(window.locator('.pane-tab[data-tab-key^="browser:"]')).toHaveCount(1, { timeout: 20_000 })
    expect((await rectOf(window, '.main-panes'))!.w).toBeGreaterThan(445)
  } finally {
    await app.close()
    cleanupDir(userData)
    cleanupDir(alpha)
    cleanupDir(beta)
  }
})
