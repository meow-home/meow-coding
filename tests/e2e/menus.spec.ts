import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

// Electron leaves cache file handles open briefly after app.close() on Windows;
// retry so a transient EPERM/EBUSY never masks a real assertion failure.
function cleanupDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

function seedWorkspaces(userData: string, project: string): void {
  const workspaces = [{
    projectPath: project,
    name: 'E2E Project',
    agents: [{ id: 'e2e-0', name: 'Alpha', templateId: 'meow', cwd: project, kind: 'native' }]
  }]
  writeFileSync(path.join(userData, 'workspaces.json'), JSON.stringify(workspaces, null, 2))
  // Mark the one-time v0.37 "single native session" migration as already done:
  // without this flag main rewrites the workspace to one fresh session.
  writeFileSync(path.join(userData, '.sessions-model-reset'), String(Date.now()))
}

async function launch(userData: string): Promise<{ app: ElectronApplication; window: Page }> {
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env as Record<string, string>, MEOW_USER_DATA: userData }
  })
  const window = await app.firstWindow()
  await window.waitForSelector('.sidebar')
  return { app, window }
}

/** Opens the seeded project and expands its session list. */
async function openProject(window: Page): Promise<void> {
  await expect(window.locator('.project-row')).toBeVisible()
  // One click on the name+chevron group expands the session list; selecting a
  // session then opens its panes (the Mode/Model pickers live there).
  await window.locator('.project-toggle').click()
  await expect(window.locator('.session-list')).toBeVisible()
  await window.locator('.session-list .session-row').first().click()
  await expect(window.locator('.chat-panel')).toBeVisible()
}

/** Computed + box metrics of a menu's rows, for geometry assertions. Every metric is
 *  rem-derived (the root font-size is user-configurable), so the numbers come back
 *  unresolved and each assertion scales them by the live root font-size. */
async function rows(window: Page, containerSel: string): Promise<{
  h: number; padX: number; radius: number
}[]> {
  return window.evaluate((sel: string) => {
    const el = document.querySelector(sel)
    if (!el) throw new Error('menu not found: ' + sel)
    return Array.from(el.querySelectorAll('button')).map(b => {
      const r = b.getBoundingClientRect()
      const cs = getComputedStyle(b)
      return { h: Math.round(r.height), padX: parseFloat(cs.paddingLeft), radius: parseFloat(cs.borderRadius) }
    })
  }, containerSel)
}

async function containerStyle(window: Page, sel: string): Promise<{ radius: number; padding: number; gap: number }> {
  return window.evaluate((s: string) => {
    const el = document.querySelector(s)
    if (!el) throw new Error('menu not found: ' + s)
    const cs = getComputedStyle(el)
    return { radius: parseFloat(cs.borderRadius), padding: parseFloat(cs.paddingTop), gap: parseFloat(cs.rowGap) }
  }, sel)
}

/** The live root font-size: `--menu-*` are rem values, so the px numbers move with it. */
async function rootFontSize(window: Page): Promise<number> {
  return window.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))
}

test('every menu shares one metric set', async () => {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  const project = mkdtempSync(path.join(tmpdir(), 'meow-e2e-'))
  try {
    seedWorkspaces(userData, project)
    const { app, window } = await launch(userData)
    try {
      await openProject(window)

      const root = await rootFontSize(window)

      // Project menu (a sidebar dropdown)
      await window.getByRole('button', { name: 'menu E2E Project', exact: true }).click()
      await expect(window.locator('.project-menu-dropdown')).toBeVisible()
      const projectItems = await rows(window, '.project-menu-dropdown')
      expect(projectItems.length).toBe(6)
      for (const item of projectItems) {
        expect(item.h).toBeCloseTo(2 * root, 0)          // --menu-item-h
        expect(item.padX).toBeCloseTo(0.666667 * root, 0) // --menu-item-pad-x
        expect(item.radius).toBeCloseTo(0.5 * root, 0)    // --radius
      }
      const projectBox = await containerStyle(window, '.project-menu-dropdown')
      expect(projectBox.radius).toBeCloseTo(0.666667 * root, 0)  // --menu-radius
      expect(projectBox.padding).toBeCloseTo(0.333333 * root, 0) // --menu-pad
      expect(projectBox.gap).toBe(0)

      // Mode picker (a metrics-only surface)
      await window.keyboard.press('Escape')
      await window.getByRole('combobox', { name: 'Mode', exact: true }).click()
      await expect(window.locator('.mode-menu')).toBeVisible()
      const modeItems = await rows(window, '.mode-menu')
      expect(modeItems.length).toBe(2)
      for (const item of modeItems) {
        expect(item.h).toBeCloseTo(2 * root, 0)
        expect(item.radius).toBeCloseTo(0.5 * root, 0)
      }
      const modeBox = await containerStyle(window, '.mode-menu')
      expect(modeBox.radius).toBeCloseTo(0.666667 * root, 0)
      expect(modeBox.padding).toBeCloseTo(0.333333 * root, 0)
      expect(modeBox.gap).toBe(0)
    } finally {
      await app.close()
    }
  } finally {
    cleanupDir(userData)
    cleanupDir(project)
  }
})

test('action menus carry icons, a divider and a path header; pickers do not', async () => {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  const project = mkdtempSync(path.join(tmpdir(), 'meow-e2e-'))
  try {
    seedWorkspaces(userData, project)
    const { app, window } = await launch(userData)
    try {
      await openProject(window)

      await window.getByRole('button', { name: 'menu E2E Project', exact: true }).click()
      await expect(window.locator('.project-menu-dropdown')).toBeVisible()
      const projectMenu = window.locator('.project-menu-dropdown')
      // Every row renders exactly one icon; it is decorative, so the accessible
      // name stays the label the other suites click.
      await expect(projectMenu.locator('.menu-item')).toHaveCount(6)
      await expect(projectMenu.locator('.menu-item svg')).toHaveCount(6)
      await expect(projectMenu.locator('.menu-item svg').first()).toHaveAttribute('aria-hidden', 'true')
      await expect(projectMenu.locator('.menu-sep')).toHaveCount(1)
      await expect(projectMenu.locator('.menu-head')).toHaveCount(1)
      await expect(projectMenu.locator('.menu-head')).toHaveAttribute('title', project)
      // The icon column is a fixed width, so labels line up across rows.
      const iconWidths = await projectMenu.locator('.menu-item svg').evaluateAll(
        els => els.map(e => Math.round(e.getBoundingClientRect().width))
      )
      expect(new Set(iconWidths).size).toBe(1)
      expect(iconWidths[0]).toBe(16)

      // Session menu: icons, no header, and no divider — it is a single group
      // (Rename / Stop / Delete), so a rule between the rows only added noise.
      await window.keyboard.press('Escape')
      const row = window.locator('.session-list .session-row').first()
      await row.hover()
      await row.getByRole('button', { name: 'Session menu', exact: true }).click()
      const sessionMenu = window.locator('.session-menu-dropdown')
      await expect(sessionMenu).toBeVisible()
      await expect(sessionMenu.locator('.menu-item svg')).toHaveCount(2)
      await expect(sessionMenu.locator('.menu-sep')).toHaveCount(0)

      // A picker stays leading-icon-free and separator-free — the scope split is
      // deliberate. A picker row is [label][trailing selection tick], never
      // [icon][label], so the leading-icon check is what this assertion guards.
      await window.keyboard.press('Escape')
      await window.getByRole('combobox', { name: 'Mode', exact: true }).click()
      const modeMenu = window.locator('.mode-menu')
      await expect(modeMenu).toBeVisible()
      const labelFirst = await modeMenu.locator('.mode-item').evaluateAll(
        els => els.every(e => e.firstElementChild?.classList.contains('menu-item-label'))
      )
      expect(labelFirst).toBe(true)
      await expect(modeMenu.locator('.menu-sep')).toHaveCount(0)
    } finally {
      await app.close()
    }
  } finally {
    cleanupDir(userData)
    cleanupDir(project)
  }
})
