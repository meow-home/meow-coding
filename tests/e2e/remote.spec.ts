import { test, expect, _electron as electron } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { RemoteStatus } from '../../src/shared/remote-types'

// The link itself is covered by tests/integration/remote-relay.test.ts. Here: where the
// controls sit, and what they show for a status main reports.

test('the phone button leads to the settings, and shows a shared session', async () => {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  const project = mkdtempSync(path.join(tmpdir(), 'meow-e2e-'))
  writeFileSync(path.join(userData, 'workspaces.json'), JSON.stringify([{
    projectPath: project, name: 'E2E',
    agents: [{ id: 'a1', name: 'Fix login redirect', templateId: 'meow', cwd: project, kind: 'native' }]
  }]))
  writeFileSync(path.join(userData, '.sessions-model-reset'), String(Date.now()))
  const app = await electron.launch({ args: ['.'], env: { ...process.env as Record<string, string>, MEOW_USER_DATA: userData } })
  try {
    const window = await app.firstWindow()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 760))
    await window.locator('.project-toggle').click()
    await window.locator('.session-list .session-row').first().click()

    await window.getByRole('button', { name: 'Remote control', exact: true }).click()
    await window.getByRole('button', { name: 'Link…' }).click()
    const address = window.getByLabel('Meow ChatUI address')
    await expect(address).toBeVisible()
    // Without the shared input style the browser paints a white box under the theme's light text.
    await window.evaluate(() => document.documentElement.setAttribute('data-theme', 'bento-dark'))
    await expect(address).not.toHaveCSS('background-color', 'rgb(255, 255, 255)')
    if (process.env.REMOTE_SHOTS) {
      await address.fill('https://chat.example.com')
      for (const theme of ['dark', 'light', 'bento-light', 'bento-dark', 'macos', 'macos-dark']) {
        await window.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme)
        await window.waitForTimeout(250)
        await window.locator('.remote-tab').screenshot({ path: path.join(process.env.REMOTE_SHOTS, `link-${theme}.png`) })
      }
      await address.fill('')
    }
    await expect(window.locator('.remote-tab').getByRole('button', { name: 'Link', exact: true })).toBeDisabled()
    await window.keyboard.press('Escape')

    const status: RemoteStatus = {
      state: 'online', host: 'chat.example.com', account: { name: 'Linh', email: 'linh@example.com' },
      sessions: [{ id: 'a1', name: 'Fix login redirect', project: 'E2E' }], watching: { a1: 1 }
    }
    const push = (s: RemoteStatus) => app.evaluate(({ BrowserWindow }, payload) => {
      BrowserWindow.getAllWindows()[0].webContents.send('remote:status', payload)
    }, s)
    await push(status)
    const button = window.getByRole('button', { name: 'Remote control is on', exact: true })
    await expect(button).toHaveText('Remote')
    const [box, tools] = await Promise.all([button.boundingBox(), window.locator('.title-bar-tools').boundingBox()])
    expect(box!.x + box!.width).toBeLessThanOrEqual(tools!.x)
    await button.click()
    await expect(window.getByRole('switch', { name: 'Remote control for this session' })).toBeChecked()
    await expect(window.getByText('screens watching: 1')).toBeVisible()
    if (process.env.REMOTE_SHOTS) {
      for (const theme of ['dark', 'light', 'bento-light', 'bento-dark', 'macos', 'macos-dark']) {
        await window.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme)
        await window.waitForTimeout(250)
        await window.screenshot({ path: path.join(process.env.REMOTE_SHOTS, `menu-${theme}.png`) })
      }
    }
    await push({ ...status, state: 'offline' })
    await expect(window.getByText('Reconnecting…')).toBeVisible()
  } finally {
    await app.close()
    rmSync(userData, { recursive: true, force: true })
    rmSync(project, { recursive: true, force: true })
  }
})
