import { test, expect, _electron as electron } from '@playwright/test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

test('OpenCode Go limits and balance show in the chat footer and in Settings', async ({}, testInfo) => {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  const project = mkdtempSync(path.join(tmpdir(), 'meow-e2e-'))
  writeFileSync(path.join(userData, 'workspaces.json'), JSON.stringify([{
    projectPath: project,
    name: 'E2E Project',
    agents: [{ id: 'e2e-meow', name: 'meow', templateId: 'meow', cwd: project, kind: 'native' }]
  }]))
  writeFileSync(path.join(userData, 'meow.json'), JSON.stringify({
    provider: { 'opencode-go': { apiKey: 'test-key', baseUrl: 'https://opencode.ai/inference/go/openai/v1', models: ['kimi-k3'] } },
    model: 'opencode-go'
  }))
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env as Record<string, string>, MEOW_USER_DATA: userData }
  })
  try {
    // The endpoints are fixed, so the network is replaced inside the main process.
    await app.evaluate(() => {
      const real = globalThis.fetch
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const authorized = new Headers(init?.headers).get('Authorization') === 'Bearer test-key'
        if (url === 'https://opencode.ai/console/api/billing/status' && authorized) {
          return Response.json({ balanceMicroCents: '4250000000', availableMicroCents: '4250000000' })
        }
        if (url === 'https://opencode.ai/console/api/v2/usage/export?range=30d' && authorized) {
          return new Response('provider,cost_usd\r\nopencode,0.31\r\n')
        }
        if (url !== 'https://opencode.ai/inference/go/v1/usage') return real(input, init)
        const at = (hours: number): string => new Date(Date.now() + hours * 3_600_000).toISOString()
        return authorized
          ? Response.json({ usage: {
              rolling: { status: 'ok', percent: 0, resetsAt: at(2.2) },
              weekly: { status: 'ok', percent: 84, resetsAt: at(70) },
              monthly: { status: 'ok', percent: 42, resetsAt: at(300) }
            } })
          : new Response('{}', { status: 401 })
      }) as typeof fetch
    })
    const window = await app.firstWindow()
    await window.locator('.project-toggle').click()
    await window.locator('.session-list .session-row').first().click()

    const chip = window.locator('.pane-slot:not([hidden]) .usage-chip')
    await expect(chip).toHaveText('Week 84%')
    await expect(chip).toHaveClass(/warn/)
    await chip.click()
    await expect(window.locator('.context-panel [role="progressbar"]')).toHaveCount(3)
    await expect(window.locator('.context-panel')).toContainText('Resets in 2h')
    await expect(window.locator('.context-panel')).toContainText('$42.50')
    await window.screenshot({ path: testInfo.outputPath('chat.png') })
    // The unfilled part of a bar has to show on the panel in every theme.
    const themes = [...readFileSync('src/renderer/src/theme.ts', 'utf8').matchAll(/^    id: '([\w-]+)'/gm)].map(m => m[1])
    const faint = await window.evaluate((names: string[]) => {
      const before = document.documentElement.dataset.theme
      const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
      const panel = document.querySelector('.context-panel')!
      const bar = panel.querySelector('.usage-limit-bar')!
      const paint = (...colors: string[]): number[] => {
        ctx.clearRect(0, 0, 1, 1)
        for (const color of colors) { ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1) }
        return [...ctx.getImageData(0, 0, 1, 1).data]
      }
      const result = names.filter(name => {
        document.documentElement.dataset.theme = name
        const base = getComputedStyle(panel).backgroundColor
        const under = paint(base)
        const track = paint(base, getComputedStyle(bar).backgroundColor)
        return Math.max(...under.map((v, i) => Math.abs(v - track[i]))) < 20
      })
      document.documentElement.dataset.theme = before
      return result
    }, themes)
    expect(themes).toContain('bento-dark')
    expect(faint).toEqual([])
    await window.keyboard.press('Escape')

    await window.getByRole('button', { name: 'Settings', exact: true }).click()
    await window.getByRole('button', { name: 'Providers' }).click()
    const card = window.locator('.settings-card', { hasText: 'Weekly limit' })
    await expect(card.locator('[role="progressbar"]')).toHaveCount(3)
    await expect(card).toContainText('$42.50')
    await card.scrollIntoViewIfNeeded()
    await expect(card).toContainText('$0.31')
    await card.getByRole('link', { name: 'Open OpenCode Console' }).scrollIntoViewIfNeeded()
    await window.screenshot({ path: testInfo.outputPath('settings.png') })
  } finally {
    await app.close()
    for (const dir of [userData, project]) {
      try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch { /* Windows cache locks */ }
    }
  }
})
