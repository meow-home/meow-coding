import { test, expect, _electron as electron } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import http from 'node:http'

/** Answers the nth request with `answer n` and keeps every request body. */
function startMockLlm(): Promise<{ server: http.Server; port: number; bodies: string[] }> {
  const bodies: string[] = []
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || !req.url?.endsWith('/chat/completions')) {
      res.writeHead(404)
      res.end()
      return
    }
    let body = ''
    req.on('data', chunk => { body += String(chunk) })
    req.on('end', () => {
      bodies.push(body)
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
      const send = (delta: unknown, finish?: string): void => {
        res.write(`data: ${JSON.stringify({ id: 'mock', choices: [{ index: 0, delta, ...(finish ? { finish_reason: finish } : {}) }] })}\n\n`)
      }
      send({ role: 'assistant', content: `answer ${bodies.length}` })
      send({}, 'stop')
      res.write('data: [DONE]\n\n')
      res.end()
    })
  })
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      resolve({ server, port: typeof addr === 'object' && addr ? addr.port : 0, bodies })
    })
  })
}

function cleanupDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  } catch (err) {
    console.warn(`[e2e] could not remove ${dir}: ${String(err)}`)
  }
}

test('forks a chat from an answer and from the session menu', async () => {
  const { server, port, bodies } = await startMockLlm()
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  const project = mkdtempSync(path.join(tmpdir(), 'meow-e2e-'))
  try {
    writeFileSync(path.join(userData, 'workspaces.json'), JSON.stringify([{
      projectPath: project,
      name: 'E2E Project',
      agents: [{ id: 'e2e-meow', name: 'Session 1', templateId: 'meow', cwd: project, kind: 'native' }]
    }]))
    writeFileSync(path.join(userData, 'meow.json'), JSON.stringify({
      provider: { mock: { apiKey: 'test-key', baseUrl: `http://127.0.0.1:${port}`, models: ['mock-model'] } },
      model: 'mock'
    }))
    const app = await electron.launch({
      args: ['.'],
      env: { ...process.env as Record<string, string>, MEOW_USER_DATA: userData }
    })
    try {
      const window = await app.firstWindow()
      await window.locator('.project-toggle').click()
      await window.locator('.session-row').first().click()
      const pane = window.locator('.pane-slot:not([hidden])')
      const ask = async (text: string, answer: string): Promise<void> => {
        await pane.locator('.chat-input-field').fill(text)
        await pane.locator('.chat-input-field').press('Enter')
        await expect(pane.locator('.chat-msg.assistant').last()).toContainText(answer)
      }
      await ask('question one', 'answer 1')
      await ask('question two', 'answer 2')

      // Straight from the live feed: the first answer was streamed, never reloaded.
      const first = pane.locator('.chat-msg.assistant').first()
      await first.hover()
      await first.getByRole('button', { name: 'Fork chat from here' }).click()

      await expect(window.locator('.title-bar-session-name')).toHaveText('Session 1 (fork)')
      // The fork is a child session, nested under the session it was forked from.
      const forkRow = window.locator('.session-row.sub-session', { hasText: 'Session 1 (fork)' })
      await expect(forkRow).toHaveAttribute('title', 'Sub-session of Session 1')
      await expect(window.locator('.session-row')).toHaveCount(2)
      await expect(pane.locator('.chat-msg')).toHaveText([/question one/, /answer 1/])
      await ask('question three', 'answer 3')
      expect(bodies[2]).toContain('question one')
      expect(bodies[2]).toContain('answer 1')
      expect(bodies[2]).not.toContain('question two')

      await window.locator('.session-row', { hasText: /^Session 1$/ }).click()
      await expect(pane.locator('.chat-msg')).toHaveText([/question one/, /answer 1/, /question two/, /answer 2/])

      await window.locator('.title-bar-session [title="Session menu"]').click()
      await window.locator('.menu-item', { hasText: 'Fork session' }).click()
      await expect(window.locator('.title-bar-session-name')).toHaveText('Session 1 (fork 2)')
      await expect(pane.locator('.chat-msg')).toHaveText([/question one/, /answer 1/, /question two/, /answer 2/])
      await expect(window.locator('.session-row')).toHaveCount(3)
    } finally {
      await app.close()
    }
  } finally {
    cleanupDir(userData)
    cleanupDir(project)
    server.close()
  }
})
