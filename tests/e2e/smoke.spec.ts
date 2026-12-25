import { test, expect, _electron as electron } from '@playwright/test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

test('app launches and shows the main window', async () => {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  try {
    const app = await electron.launch({
      args: ['.'],
      env: { ...process.env as Record<string, string>, MEOW_USER_DATA: userData }
    })
    try {
      const window = await app.firstWindow()
      await expect(window).toHaveTitle(/Meow Coding/)
      await expect(window.locator('.sidebar')).toBeVisible()
      // The version lives in Settings → Updates and loads asynchronously via IPC.
      await window.getByRole('button', { name: 'Settings', exact: true }).click()
      await window.locator('.settings-nav-item', { hasText: 'Updates' }).click()
      const version = window.locator('.updates-tab .context-tag')
      await expect(version).toHaveText(/^v\d+\.\d+\.\d+$/)
      expect(await version.textContent()).not.toBe('v0.1.0')
    } finally {
      await app.close()
    }
  } finally {
    rmSync(userData, { recursive: true, force: true })
  }
})

test('settings opens as a centered dialog and returns to the app', async () => {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  try {
    const app = await electron.launch({
      args: ['.'],
      env: { ...process.env as Record<string, string>, MEOW_USER_DATA: userData }
    })
    const window = await app.firstWindow()
    try {
      await window.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = window.locator('.settings-modal-dialog')
      await expect(settings).toBeVisible()
      await expect(settings).toHaveAttribute('aria-modal', 'true')
      const [settingsBox, backdropBox] = await Promise.all([
        settings.boundingBox(),
        window.locator('.dialog-backdrop').boundingBox()
      ])
      // The popup is centered in the window and never spills out of it.
      expect(settingsBox!.x).toBeGreaterThan(backdropBox!.x)
      expect(settingsBox!.y).toBeGreaterThan(backdropBox!.y)
      expect(settingsBox!.x + settingsBox!.width / 2).toBeCloseTo(backdropBox!.x + backdropBox!.width / 2, 0)
      expect(settingsBox!.y + settingsBox!.height / 2).toBeCloseTo(backdropBox!.y + backdropBox!.height / 2, 0)
      const [navBox, contentBox, tabBox] = await Promise.all([
        window.locator('.settings-nav').boundingBox(),
        window.locator('.settings-content').boundingBox(),
        window.locator('.settings-content .settings-tab').first().boundingBox()
      ])
      // Edge to edge inside the dialog's own border (one rem-derived hairline).
      const border = await settings.evaluate(element => parseFloat(getComputedStyle(element).borderLeftWidth))
      expect(navBox!.x).toBeLessThanOrEqual(settingsBox!.x + border + 1)
      expect(contentBox!.x + contentBox!.width).toBeGreaterThanOrEqual(settingsBox!.x + settingsBox!.width - border - 1)
      // Content padding is symmetric: the tab is inset equally from both edges.
      expect((tabBox?.x ?? 0) - (contentBox?.x ?? 0)).toBeCloseTo(
        ((contentBox?.x ?? 0) + (contentBox?.width ?? 0)) - ((tabBox?.x ?? 0) + (tabBox?.width ?? 0)),
        0
      )
      // Both paddings are rem-derived (.settings-nav 0.75rem, .settings-content
      // 0.833333rem) and the base font is user-configurable (8-40px), so a frozen px
      // snapshot is wrong the moment anyone changes their font size. Assert the
      // rem ratio against the live root font-size instead: still catches a
      // spacing regression, no longer breaks on a personalization setting.
      const rootPx = await window.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))
      const paddings = (selector: string): Promise<{ top: number; bottom: number }> =>
        window.locator(selector).evaluate(element => ({
          top: parseFloat(getComputedStyle(element).paddingTop),
          bottom: parseFloat(getComputedStyle(element).paddingBottom)
        }))
      const navPadding = await paddings('.settings-nav')
      expect(navPadding.top).toBeCloseTo(0.75 * rootPx, 1)
      expect(navPadding.bottom).toBeCloseTo(0.75 * rootPx, 1)
      const contentPadding = await paddings('.settings-content')
      expect(contentPadding.top).toBeCloseTo(0.833333 * rootPx, 1)
      expect(contentPadding.bottom).toBeCloseTo(0.833333 * rootPx, 1)

      await window.getByRole('button', { name: 'MCP' }).click()
      await window.getByRole('button', { name: 'Add Server', exact: true }).click()
      const serverPopup = window.locator('.dialog:not(.settings-modal-dialog)')
      await expect(serverPopup).toBeVisible()
      // Both popups share the one modal shell.
      const radius = (element: Element): string => getComputedStyle(element).borderTopLeftRadius
      const settingsRadius = await settings.evaluate(radius)
      expect(parseFloat(settingsRadius)).toBeGreaterThan(0)
      expect(await serverPopup.evaluate(radius)).toBe(settingsRadius)
      // Escape closes only the topmost popup.
      await window.keyboard.press('Escape')
      await expect(serverPopup).toHaveCount(0)
      await expect(settings).toBeVisible()

      await settings.getByRole('button', { name: 'Close', exact: true }).click()
      await expect(settings).toHaveCount(0)
    } finally {
      await app.close()
    }
  } finally {
    rmSync(userData, { recursive: true, force: true })
  }
})

test('native meow agent renders a chat panel and sends a message', async () => {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  const project = mkdtempSync(path.join(tmpdir(), 'meow-e2e-'))
  try {
    const workspaces = [{
      projectPath: project,
      name: 'E2E Project',
      agents: [
        { id: 'e2e-meow', name: 'meow', templateId: 'meow', cwd: project, kind: 'native' }
      ]
    }]
    writeFileSync(path.join(userData, 'workspaces.json'), JSON.stringify(workspaces, null, 2))

    const app = await electron.launch({
      args: ['.'],
      env: { ...process.env as Record<string, string>, MEOW_USER_DATA: userData }
    })
    const window = await app.firstWindow()
    try {
      await expect(window.locator('.project-row')).toBeVisible()
      await window.locator('.project-toggle').click()
      await window.locator('.session-list .session-row').first().click()
      await expect(window.locator('.chat-panel')).toBeVisible()

      await window.getByRole('button', { name: 'menu E2E Project' }).click()
      await expect(window.getByRole('button', { name: 'Open in VS Code' })).toBeVisible()
      await expect(window.getByRole('button', { name: 'Remove' })).toBeVisible()
      await window.keyboard.press('Escape')

      await window.locator('.chat-input-field').fill('hello meow')
      await window.locator('.chat-input-field').press('Enter')
      await expect(window.locator('.chat-msg.user').last()).toContainText('hello meow')

      // The read-only hint is the tooltip of the Plan option and of the trigger.
      const mode = window.getByRole('combobox', { name: 'Mode', exact: true })
      await mode.click()
      const plan = window.getByRole('option', { name: 'Plan', exact: true })
      await expect(plan).toHaveAttribute('title', /read-only/)
      await plan.click()
      await expect(mode).toHaveText('Plan')
      await expect(mode).toHaveAttribute('title', /read-only/)
      await mode.click()
      await window.getByRole('option', { name: 'Build', exact: true }).click()
      await expect(mode).toHaveText('Build')
      await expect(mode).not.toHaveAttribute('title', /read-only/)

      // Tab only moves focus: it must not switch the mode (removed in 0.46.1).
      await window.locator('.chat-input-field').focus()
      await window.keyboard.press('Tab')
      await expect(window.locator('.chat-input-field')).not.toBeFocused()
      await expect(mode).toHaveText('Build')
    } finally {
      await app.close()
    }
  } finally {
    rmSync(userData, { recursive: true, force: true })
    rmSync(project, { recursive: true, force: true })
  }
})

test('pasted/attached image previews render in input, feed, and lightbox', async () => {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  const project = mkdtempSync(path.join(tmpdir(), 'meow-e2e-'))
  // 1x1 transparent PNG (valid image data so naturalWidth reflects a decode)
  const pngPath = path.join(project, 'pixel.png')
  writeFileSync(pngPath, Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64'
  ))
  try {
    const workspaces = [{
      projectPath: project,
      name: 'E2E Project',
      agents: [
        { id: 'e2e-meow', name: 'meow', templateId: 'meow', cwd: project, kind: 'native' }
      ]
    }]
    writeFileSync(path.join(userData, 'workspaces.json'), JSON.stringify(workspaces, null, 2))

    const app = await electron.launch({
      args: ['.'],
      env: { ...process.env as Record<string, string>, MEOW_USER_DATA: userData }
    })
    const window = await app.firstWindow()
    try {
      await expect(window.locator('.project-row')).toBeVisible()
      await window.locator('.project-toggle').click()
      await window.locator('.session-list .session-row').first().click()
      await expect(window.locator('.chat-panel')).toBeVisible()

      const field = window.locator('.chat-input-field')
      await field.click()

      // Ctrl+V path: dispatch a real paste event carrying an image file.
      await field.evaluate((el) => {
        const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
        const bin = atob(b64)
        const bytes = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
        const dt = new DataTransfer()
        dt.items.add(new File([bytes], 'pixel.png', { type: 'image/png' }))
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
      })

      // The input chip thumbnail must actually decode the data: URL (CSP-blocked
      // images keep naturalWidth === 0 and never render).
      const chipThumb = window.locator('.chat-attachment img.chat-attachment-thumb')
      await expect(chipThumb).toBeVisible()
      await expect.poll(() => chipThumb.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)

      // Attach path: hidden file input triggers the same addImageFiles flow.
      await window.locator('.chat-input input[type="file"]').setInputFiles(pngPath)
      await expect(window.locator('.chat-attachment img.chat-attachment-thumb')).toHaveCount(2)
      await expect.poll(() => window.locator('.chat-attachment img.chat-attachment-thumb').last()
        .evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)

      await field.fill('check the image')
      await field.press('Enter')

      // After sending, the user message shows the image thumbnails in the feed.
      const feedThumb = window.locator('.chat-msg.user img.chat-thumb')
      await expect(feedThumb).toHaveCount(2)
      await expect.poll(() => feedThumb.first()
        .evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)

      // Lightbox preview also renders the data: URL.
      await feedThumb.first().click()
      const lightboxImg = window.locator('.chat-lightbox img')
      await expect(lightboxImg).toBeVisible()
      await expect.poll(() => lightboxImg.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
      // The viewer carries its own controls: the round close button ends the preview.
      await expect(window.locator('.chat-lightbox-close')).toBeVisible()
      await expect(window.locator('.chat-lightbox-bar')).toBeVisible()
      await window.locator('.chat-lightbox-close').click()
      await expect(window.locator('.chat-lightbox')).toHaveCount(0)
    } finally {
      await app.close()
    }
  } finally {
    rmSync(userData, { recursive: true, force: true })
    rmSync(project, { recursive: true, force: true })
  }
})

test('providers screen connects a provider and returns to the app', async () => {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  const project = mkdtempSync(path.join(tmpdir(), 'meow-e2e-'))
  try {
    writeFileSync(path.join(userData, 'workspaces.json'), JSON.stringify([]))
    // seed the models.dev cache so the test works offline
    writeFileSync(path.join(userData, 'models.json'), JSON.stringify({
      fetchedAt: Date.now(),
      providers: {
        deepseek: {
          name: 'DeepSeek',
          api: 'https://api.deepseek.com',
          models: ['deepseek-chat', 'deepseek-reasoner']
        }
      }
    }))

    const app = await electron.launch({
      args: ['.'],
      env: { ...process.env as Record<string, string>, MEOW_USER_DATA: userData }
    })
    const window = await app.firstWindow()
    try {
      await window.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = window.locator('.settings-modal-dialog')
      await expect(settings).toBeVisible()
      await settings.getByRole('button', { name: 'Providers', exact: true }).click()

      // Nothing is connected yet, so the add form is already open: pick a service, paste a key.
      await settings.locator('.provider-search').fill('deepseek')
      await expect(settings.locator('.provider-presets .provider-preset')).toHaveCount(1)
      await settings.locator('.provider-preset', { hasText: 'DeepSeek' }).click()
      const connect = settings.getByRole('button', { name: 'Connect', exact: true })
      await expect(connect).toBeDisabled()
      await settings.getByLabel('API Key').fill('sk-test')
      await connect.click()

      const row = (name: string) => settings.locator('.provider-list-item', { hasText: name })
      await expect(row('deepseek')).toHaveCount(1)
      await expect(settings.locator('.settings-status')).toContainText('2 model(s) synced')
      // deepseek is the first provider, so it auto-becomes default.
      await expect(settings.locator('.provider-detail .badge-default')).toBeVisible()
      await expect(settings.getByRole('button', { name: 'Set Default', exact: true })).toHaveCount(0)

      // Add a second provider by hand so 'Set Default' is exercised on it.
      await settings.getByRole('button', { name: 'Add provider', exact: true }).click()
      await settings.locator('.provider-custom').click()
      await settings.getByLabel('Name', { exact: true }).fill('other')
      await settings.getByLabel('API address').fill('http://127.0.0.1:9/v1')
      await settings.getByLabel('API Key').fill('sk-other')
      await connect.click()
      await expect(row('other')).toHaveClass(/active/)
      // Connecting another provider keeps the current default; 'other' offers 'Set Default'.
      await expect(row('deepseek').getByRole('img', { name: 'Default' })).toBeVisible()
      await settings.getByRole('button', { name: 'Set Default', exact: true }).click()
      await expect(row('other').getByRole('img', { name: 'Default' })).toBeVisible()
      const saved = () => JSON.parse(readFileSync(path.join(userData, 'meow.json'), 'utf8'))
      await expect.poll(() => saved().model).toBe('other')

      // Editing happens in place: a changed address offers Save, and saving keeps the key.
      await settings.getByLabel('API address').fill('http://127.0.0.1:10/v1')
      await settings.locator('.settings-banner').getByRole('button', { name: 'Save', exact: true }).click()
      await expect(settings.locator('.settings-banner')).toHaveCount(0)
      expect(saved().provider.other.baseUrl).toBe('http://127.0.0.1:10/v1')
      await expect(settings.locator('.provider-key-saved')).toBeVisible()
      await settings.getByLabel('Model name to add').fill('my-model')
      await settings.getByRole('button', { name: 'Add', exact: true }).click()
      await expect(settings.locator('.provider-model-row', { hasText: 'my-model' })).toBeVisible()
      await expect.poll(() => saved().provider.other.models).toContain('my-model')
      await settings.getByRole('button', { name: 'Close', exact: true }).click()
      await expect(settings).toHaveCount(0)
    } finally {
      await app.close()
    }
  } finally {
    rmSync(userData, { recursive: true, force: true })
    rmSync(project, { recursive: true, force: true })
  }
})

test('codex account models group under the account label in the model picker', async () => {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  const project = mkdtempSync(path.join(tmpdir(), 'meow-e2e-'))
  try {
    writeFileSync(path.join(userData, 'workspaces.json'), JSON.stringify([{
      projectPath: project,
      name: 'E2E Project',
      agents: [
        { id: 'e2e-meow', name: 'meow', templateId: 'meow', cwd: project, kind: 'native' }
      ]
    }]))

    const app = await electron.launch({
      args: ['.'],
      env: {
        ...process.env as Record<string, string>,
        MEOW_USER_DATA: userData,
        MEOW_E2E_MOCK_CONNECTIONS: '1'
      }
    })
    const window = await app.firstWindow()
    try {
      // The Codex OAuth section is hidden from the Providers screen; seed the
      // account via IPC so the picker can group its models under the label.
      await window.evaluate(() => window.api.connectCodex())

      await window.locator('.project-toggle').click()
      await window.locator('.session-list .session-row').first().click()
      await expect(window.locator('.chat-panel')).toBeVisible()
      await window.locator('.model-trigger').click()
      await expect(window.locator('.model-group-head', { hasText: 'E2E Account' })).toBeVisible()
      await window.getByRole('button', { name: /gpt-5\.3-codex/ }).first().click()
      await expect(window.locator('.model-trigger')).toContainText('gpt-5.3-codex')
    } finally {
      await app.close()
    }
  } finally {
    rmSync(userData, { recursive: true, force: true })
    rmSync(project, { recursive: true, force: true })
  }
})

test('Ctrl+wheel zooms the app by 1px per notch and updates Settings', async () => {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  try {
    const app = await electron.launch({
      args: ['.'],
      env: { ...process.env as Record<string, string>, MEOW_USER_DATA: userData }
    })
    try {
      const window = await app.firstWindow()
      await expect(window.locator('.sidebar')).toBeVisible()
      await window.mouse.move(400, 300)
      const rootFont = (): Promise<number> =>
        window.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))
      expect(await rootFont()).toBe(13)

      const zoom = async (deltaY: number) => {
        await window.keyboard.down('Control')
        await window.mouse.wheel(0, deltaY)
        await window.keyboard.up('Control')
      }
      await zoom(-100)
      await expect.poll(rootFont).toBe(14)
      await zoom(-100)
      await expect.poll(rootFont).toBe(15)
      await zoom(100)
      await expect.poll(rootFont).toBe(14)
      expect(await window.evaluate(() => localStorage.getItem('meow.fontSize'))).toBe('14')

      await window.getByRole('button', { name: 'Settings', exact: true }).click()
      await window.locator('.settings-nav-item', { hasText: 'Personalize' }).click()
      const fontCard = window.locator('.personalize-card', { hasText: 'Font Size & Typography' })
      await expect(fontCard.locator('.context-tag')).toHaveText('14px')

      await zoom(-100)
      await expect(fontCard.locator('.context-tag')).toHaveText('15px')
      expect(await rootFont()).toBe(15)
    } finally {
      await app.close()
    }
  } finally {
    rmSync(userData, { recursive: true, force: true })
  }
})
