import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

// A file path in the conversation opens a permanent file tab in the pane: no second
// window, one tab per file, and closing the last tab leaves the pane's empty state.

function cleanupDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

function createFixture(): { userData: string; project: string } {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-preview-'))
  const project = mkdtempSync(path.join(tmpdir(), 'meow-preview-project-'))
  const agentId = 'e2e-preview'
  mkdirSync(path.join(project, 'src'), { recursive: true })
  writeFileSync(path.join(project, 'src', 'index.ts'), 'export const answer = 42\n')
  writeFileSync(path.join(project, 'README.md'), '# Preview project\n')
  // 1x1 transparent PNG: images render in the panel instead of the OS app.
  writeFileSync(path.join(project, 'logo.png'), Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  ))

  writeFileSync(path.join(userData, 'workspaces.json'), JSON.stringify([{
    projectPath: project,
    name: 'Preview Project',
    agents: [{ id: agentId, name: 'meow', templateId: 'meow', cwd: project, kind: 'native' }]
  }], null, 2))
  writeFileSync(path.join(userData, '.sessions-model-reset'), String(Date.now()))

  const now = Date.now()
  writeFileSync(path.join(userData, 'sessions.json'), JSON.stringify([{
    id: 'sess-preview',
    agentId,
    projectPath: project,
    title: 'Preview transcript',
    items: [{
      kind: 'message',
      message: {
        id: 'a-0',
        role: 'assistant',
        text: 'I touched `src/index.ts`, `README.md` and `logo.png` in this turn.',
        createdAt: now
      }
    }],
    todos: [],
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
    createdAt: now,
    updatedAt: now
  }], null, 2))
  return { userData, project }
}

async function openSession(userData: string): Promise<{ app: ElectronApplication; window: Page }> {
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env as Record<string, string>, MEOW_USER_DATA: userData }
  })
  const window = await app.firstWindow()
  await expect(window.locator('.project-row')).toBeVisible()
  await window.locator('.project-toggle').click()
  await window.locator('.session-list .session-row').first().click()
  await expect(window.locator('.chat-panel')).toBeVisible()
  return { app, window }
}

async function windowCount(app: ElectronApplication): Promise<number> {
  return app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
}

test('a chat path opens the pane with one file tab per file', async () => {
  const { userData } = createFixture()
  const { app, window } = await openSession(userData)
  try {
    await window.locator('.chat-file-link', { hasText: 'src/index.ts' }).click()
    await expect(window.locator('.workspace-pane')).toBeVisible()
    await expect(window.locator('.title-bar-pane .pane-tab-label')).toHaveText(['index.ts'])
    await expect(window.locator('.workspace-pane .cm-content')).toContainText('export const answer = 42')
    // The old viewer opened a second BrowserWindow; the pane must not.
    expect(await windowCount(app)).toBe(1)

    await window.locator('.chat-file-link', { hasText: 'README.md' }).click()
    await expect(window.locator('.title-bar-pane .pane-tab-label')).toHaveText(['index.ts', 'README.md'])
    await expect(window.locator('.title-bar-pane .pane-tab.active .pane-tab-label')).toHaveText('README.md')
    await expect(window.locator('.workspace-pane .viewer-md')).toContainText('Preview project')

    await window.locator('.chat-file-link', { hasText: 'logo.png' }).click()
    await expect(window.locator('.title-bar-pane .pane-tab.active .pane-tab-label')).toHaveText('logo.png')
    await expect(window.locator('.workspace-pane .viewer-image')).toBeVisible()
    expect(await windowCount(app)).toBe(1)
  } finally {
    await app.close()
    cleanupDir(userData)
  }
})

test('opening the same path again only activates its tab, and the last close leaves the empty pane', async () => {
  const { userData } = createFixture()
  const { app, window } = await openSession(userData)
  try {
    await window.locator('.chat-file-link', { hasText: 'src/index.ts' }).click()
    await window.locator('.chat-file-link', { hasText: 'README.md' }).click()
    await expect(window.locator('.title-bar-pane .pane-tab')).toHaveCount(2)
    await window.locator('.chat-file-link', { hasText: 'src/index.ts' }).click()
    await expect(window.locator('.title-bar-pane .pane-tab')).toHaveCount(2)
    await expect(window.locator('.title-bar-pane .pane-tab.active .pane-tab-label')).toHaveText('index.ts')

    for (let i = 0; i < 2; i++) {
      await window.locator('.title-bar-pane .pane-tab').first().hover()
      await window.locator('.title-bar-pane .pane-tab .pane-tab-close').first().click({ timeout: 5000 })
    }
    await expect(window.locator('.title-bar-pane .pane-tab')).toHaveCount(0)
    await expect(window.locator('.workspace-pane .pane-empty')).toBeVisible()
  } finally {
    await app.close()
    cleanupDir(userData)
  }
})
