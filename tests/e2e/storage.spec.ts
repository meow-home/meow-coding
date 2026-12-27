import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

test('legacy sessions are imported, and new messages survive a killed app', async () => {
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  const project = mkdtempSync(path.join(tmpdir(), 'meow-e2e-'))
  const folder = path.join(userData, 'projects', project.replace(/[:\\/]/g, '-'))
  const legacy = path.join(folder, 'legacy-1.jsonl')
  let app: ElectronApplication | undefined

  async function open(): Promise<Page> {
    app = await electron.launch({
      args: process.env['MEOW_E2E_EXECUTABLE'] ? [] : ['.'],
      ...(process.env['MEOW_E2E_EXECUTABLE'] ? { executablePath: process.env['MEOW_E2E_EXECUTABLE'] } : {}),
      env: { ...process.env as Record<string, string>, MEOW_USER_DATA: userData }
    })
    const window = await app.firstWindow()
    await window.locator('.project-toggle').click()
    await window.locator('.session-list .session-row').first().click()
    await expect(window.locator('.chat-panel')).toBeVisible()
    return window
  }

  try {
    writeFileSync(path.join(userData, 'workspaces.json'), JSON.stringify([{
      projectPath: project,
      name: 'E2E Project',
      agents: [{ id: 'e2e-meow', name: 'meow', templateId: 'meow', cwd: project, kind: 'native' }]
    }]))
    // A profile that already went through the older one-time migrations.
    writeFileSync(path.join(userData, '.sessions-model-reset'), '1')
    writeFileSync(path.join(userData, '.sessions-migrated-v1'), '1')
    mkdirSync(folder, { recursive: true })
    writeFileSync(legacy, [
      { type: 'meta', v: 1, sessionId: 'legacy-1', agentId: 'e2e-meow', projectPath: project, title: 'Old chat', createdAt: 1 },
      { type: 'message', uuid: 'u1', parentUuid: null, ts: 2, message: { id: 'm1', role: 'user', text: 'from the old format', createdAt: 2 } },
      { type: 'message', uuid: 'u2', parentUuid: 'u1', ts: 3, message: { id: 'c1', role: 'user', text: 'What did we do so far?', createdAt: 3 } },
      { type: 'message', uuid: 'u3', parentUuid: 'u2', ts: 3, message: { id: 'c2', role: 'assistant', text: 'the summary of before', createdAt: 3 } }
    ].map(r => JSON.stringify(r)).join('\n') + '\n')
    const before = readFileSync(legacy, 'utf-8')

    const first = await open()
    await expect(first.locator('.chat-msg.user')).toHaveText([/from the old format/])
    // A compaction reads as one divider that opens onto its summary.
    await expect(first.getByText('the summary of before')).toHaveCount(0)
    await first.locator('.chat-compacted-toggle').click()
    await expect(first.locator('.chat-compaction-summary')).toContainText('the summary of before')
    if (process.env['MEOW_E2E_SHOT']) await first.screenshot({ path: process.env['MEOW_E2E_SHOT'] })
    await first.locator('.chat-input-field').fill('written to the database')
    await first.locator('.chat-input-field').press('Enter')
    await expect(first.locator('.chat-msg.user').last()).toContainText('written to the database')
    // The bubble is optimistic: wait until main has stored the message before the kill.
    await expect.poll(() => first.evaluate(async () => JSON.stringify(await (window as unknown as {
      api: { listChatTranscript(agentId: string): Promise<unknown> }
    }).api.listChatTranscript('e2e-meow')))).toContain('written to the database')
    const exited = new Promise(resolve => app!.process().once('exit', resolve))
    // On Windows `process()` is Playwright's launcher: killing it leaves the app alive and holding
    // the single-instance lock, so the relaunch would quit at once.
    process.kill(await app!.evaluate(() => process.pid), 'SIGKILL')
    await exited

    const second = await open()
    await expect(second.locator('.chat-msg.user')).toHaveText([/from the old format/, /written to the database/])
    expect(existsSync(path.join(userData, 'meow.db'))).toBe(true)
    expect(readFileSync(legacy, 'utf-8')).toBe(before)
  } finally {
    await app?.close().catch(() => {})
    rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    rmSync(project, { recursive: true, force: true })
  }
})
