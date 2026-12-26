import { test, expect, _electron as electron, type Page } from '@playwright/test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'

// MEOW_E2E_FAKE_DESKTOP replaces the helper, so nothing here touches a real app.
test.skip(process.platform !== 'win32', 'computer use exists on Windows only')

type Turn = { tool: string; args: unknown } | { text: string } | 'hang'

function startLlm(turns: Turn[]): Promise<{ server: http.Server; port: number; bodies: string[] }> {
  const bodies: string[] = []
  const server = http.createServer((req, res) => {
    if (!req.url?.endsWith('/chat/completions')) {
      res.writeHead(404).end()
      return
    }
    let body = ''
    req.on('data', chunk => { body += chunk })
    req.on('end', () => {
      const turn = turns[Math.min(bodies.length, turns.length - 1)]
      bodies.push(body)
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      if (turn === 'hang') {
        res.flushHeaders()
        return
      }
      const send = (delta: unknown, finish_reason?: string): void => {
        res.write(`data: ${JSON.stringify({ id: 'm', choices: [{ index: 0, delta, finish_reason }] })}\n\n`)
      }
      if ('tool' in turn) {
        send({ role: 'assistant', tool_calls: [{ index: 0, id: `call_${bodies.length}`, type: 'function', function: { name: turn.tool, arguments: JSON.stringify(turn.args) } }] })
        send({}, 'tool_calls')
      } else {
        send({ role: 'assistant', content: turn.text })
        send({}, 'stop')
      }
      res.end('data: [DONE]\n\n')
    })
  })
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as { port: number }).port, bodies }))
  })
}

async function withApp(turns: Turn[], run: (window: Page, bodies: string[], config: () => any) => Promise<void>): Promise<void> {
  const { server, port, bodies } = await startLlm(turns)
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  const project = mkdtempSync(path.join(tmpdir(), 'meow-e2e-'))
  const configFile = path.join(userData, 'meow.json')
  writeFileSync(path.join(userData, 'workspaces.json'), JSON.stringify([{
    projectPath: project, name: 'E2E', agents: [{ id: 'a1', name: 'meow', templateId: 'meow', cwd: project, kind: 'native' }]
  }]))
  writeFileSync(path.join(userData, '.sessions-model-reset'), String(Date.now()))
  writeFileSync(configFile, JSON.stringify({
    provider: { mock: { apiKey: 'test-key', baseUrl: `http://127.0.0.1:${port}`, models: ['mock-model'], imageModels: { 'mock-model': true } } },
    model: 'mock'
  }))
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env as Record<string, string>, MEOW_USER_DATA: userData, MEOW_E2E_FAKE_DESKTOP: '1' }
  })
  try {
    const window = await app.firstWindow()
    await window.locator('.project-toggle').click()
    await window.locator('.session-list .session-row').first().click()
    await expect(window.locator('.chat-panel')).toBeVisible()
    await run(window, bodies, () => JSON.parse(readFileSync(configFile, 'utf8')))
  } finally {
    await app.close()
    server.closeAllConnections()
    server.close()
    for (const dir of [userData, project]) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

async function turnOn(window: Page, config: () => any): Promise<void> {
  await window.getByRole('button', { name: 'Settings', exact: true }).click()
  const dialog = window.locator('.settings-modal-dialog')
  await dialog.locator('.settings-nav-item', { hasText: 'Computer use' }).click()
  await dialog.locator('.computer-tab input[role="switch"]').click()
  expect(config().computer?.enabled ?? false).toBe(false)
  await window.getByRole('alertdialog').getByRole('button', { name: 'Turn on' }).click()
  await expect(dialog.getByText('The helper works.')).toBeVisible()
  await expect.poll(() => config().computer?.enabled).toBe(true)
  await window.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
}

async function send(window: Page, text: string): Promise<void> {
  await window.locator('.chat-input-field').fill(text)
  await window.locator('.chat-input-field').press('Enter')
}

const request: Turn = { tool: 'computer_request_access', args: { apps: ['Notepad'], reason: 'Save your note' } }

test('turn it on, deny the first request, allow the second, act and stop', async () => {
  await withApp([
    request,
    { text: 'denied, understood' },
    request,
    {
      tool: 'computer_app_act',
      args: { app: 'Notepad', summary: 'Save the note', actions: [{ type: 'click', element: 2 }, { type: 'screenshot' }] }
    },
    'hang'
  ], async (window, bodies, config) => {
    const drawings = () => window.context().pages().filter(page => page.url().startsWith('data:'))
    await turnOn(window, config)
    const card = window.locator('.computer-access')

    await send(window, 'save my note')
    await expect(card).toContainText('Save your note')
    await expect(card).toContainText('Notepad')
    await expect(card.locator('button.deny')).toBeFocused()
    expect(bodies[0]).toContain('computer_app_act')
    await card.locator('button.deny').click()
    await expect(window.locator('.chat-msg.assistant').last()).toContainText('denied, understood')
    expect(bodies[1]).toContain('the user denied access')

    await send(window, 'try again')
    await card.locator('button.allow').click()
    const bar = window.locator('.computer-bar')
    await expect(bar).toContainText('Meow is using Notepad')
    await expect.poll(() => bodies.length).toBe(5)
    await expect.poll(() => drawings().length).toBe(1)
    await expect(drawings()[0].locator('#label')).toHaveText('Meow is using Notepad · Save the note')
    expect(bodies[4]).toContain('image_url')

    await window.locator('.tool-cluster-header').last().click()
    const act = window.locator('.tool-call', { hasText: 'Save the note' })
    await act.locator('summary').click()
    await expect(act.locator('.tool-call-steps li')).toHaveText(['click [2]done', 'screenshotdone'])
    await expect.poll(() => act.locator('.tool-call-image').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(400)

    await bar.getByRole('button', { name: 'Stop' }).click()
    await expect(bar).toHaveCount(0)
    await expect.poll(() => drawings().length).toBe(0)
    await expect(window.locator('.chat-running')).toHaveCount(0)
  })
})

test('full control: one card, work on the screen, stop', async () => {
  await withApp([
    { tool: 'computer_request_access', args: { apps: ['Notepad'], reason: 'Save your note', fullControl: true } },
    { tool: 'computer_use', args: { action: 'screenshot' } },
    { tool: 'computer_screen_act', args: { summary: 'Press Save', actions: [{ type: 'click', x: 340, y: 265 }] } },
    'hang'
  ], async (window, bodies, config) => {
    await turnOn(window, config)
    await send(window, 'save my note')
    const card = window.locator('.computer-access')
    await expect(card).toContainText('Let Meow control your computer?')
    await card.locator('button.allow').click()
    await expect.poll(() => bodies.length).toBe(4)
    expect(bodies[1]).toContain('full control: granted')
    expect(bodies[2]).toContain('[340, 265]')
    expect(bodies[3]).toContain('1. click: done')
    const bar = window.locator('.computer-bar')
    await expect(bar).toContainText('controlling your computer')
    await window.evaluate(() => window.api.stopComputer('a1'))
    await expect(bar).toHaveCount(0)
    await expect(window.locator('.chat-running')).toHaveCount(0)
  })
})

test('the model gets no computer tools while it is off', async () => {
  await withApp([{ text: 'hello' }], async (window, bodies) => {
    await send(window, 'hi')
    await expect(window.locator('.chat-msg.assistant').last()).toContainText('hello')
    expect(bodies[0]).toContain('"browser_navigate"')
    expect(bodies[0]).not.toContain('computer_')
  })
})
