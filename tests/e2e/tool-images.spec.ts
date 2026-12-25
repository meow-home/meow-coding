import { test, expect, _electron as electron } from '@playwright/test'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { pathToFileURL } from 'node:url'

interface ChatBody {
  messages: Array<{ role: string; content: string | Array<{ type: string; text?: string; image_url?: { url: string } }> }>
}

// Answers the first request with a call to the MCP tool and every later one
// with text, and keeps the request bodies.
function startMockLlm(): Promise<{ server: http.Server; port: number; bodies: ChatBody[] }> {
  const bodies: ChatBody[] = []
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || !req.url?.endsWith('/chat/completions')) {
      res.writeHead(404).end()
      return
    }
    let raw = ''
    req.on('data', chunk => { raw += chunk })
    req.on('end', () => {
      bodies.push(JSON.parse(raw) as ChatBody)
      const first = bodies.length === 1
      const delta = first
        ? { role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'mcp__shot__take', arguments: '{}' } }] }
        : { role: 'assistant', content: 'I can see it' }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      for (const choice of [{ index: 0, delta }, { index: 0, delta: {}, finish_reason: first ? 'tool_calls' : 'stop' }]) {
        res.write(`data: ${JSON.stringify({ id: 'mock', choices: [choice] })}\n\n`)
      }
      res.end('data: [DONE]\n\n')
    })
  })
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      resolve({ server, port: typeof addr === 'object' && addr ? addr.port : 0, bodies })
    })
  })
}

// A stdio MCP server whose only tool returns text and a 1920x1080 PNG.
function mcpServerSource(): string {
  const sdk = (file: string): string =>
    JSON.stringify(pathToFileURL(path.resolve('node_modules/@modelcontextprotocol/sdk/dist/esm', file)).href)
  return `
import { deflateSync, crc32 } from 'node:zlib'
import { Server } from ${sdk('server/index.js')}
import { StdioServerTransport } from ${sdk('server/stdio.js')}
import { CallToolRequestSchema, ListToolsRequestSchema } from ${sdk('types.js')}

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}
const [w, h] = [1920, 1080]
const header = Buffer.alloc(13)
header.writeUInt32BE(w, 0)
header.writeUInt32BE(h, 4)
header.set([8, 2, 0, 0, 0], 8)
const rows = Buffer.alloc((w * 3 + 1) * h, 0x60)
for (let y = 0; y < h; y++) rows[y * (w * 3 + 1)] = 0
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))
])

const server = new Server({ name: 'shot', version: '1' }, { capabilities: { tools: {} } })
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [{ name: 'take', description: 'Take a picture', inputSchema: { type: 'object', properties: {} } }]
}))
server.setRequestHandler(CallToolRequestSchema, async () => ({
  content: [{ type: 'text', text: 'picture taken' }, { type: 'image', data: png.toString('base64'), mimeType: 'image/png' }]
}))
await server.connect(new StdioServerTransport())
`
}

function cleanupDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  } catch (err) {
    console.warn(`[e2e] could not remove ${dir}: ${String(err)}`)
  }
}

test('an image from an MCP tool reaches the model shrunk and shows in the chat', async () => {
  const { server: llm, port, bodies } = await startMockLlm()
  const userData = mkdtempSync(path.join(tmpdir(), 'meow-ud-'))
  const project = mkdtempSync(path.join(tmpdir(), 'meow-e2e-'))
  try {
    const script = path.join(project, 'shot-server.mjs')
    writeFileSync(script, mcpServerSource())
    writeFileSync(path.join(userData, 'workspaces.json'), JSON.stringify([{
      projectPath: project,
      name: 'E2E Project',
      agents: [{ id: 'e2e-meow', name: 'meow', templateId: 'meow', cwd: project, kind: 'native' }]
    }]))
    writeFileSync(path.join(userData, 'meow.json'), JSON.stringify({
      provider: {
        mock: { apiKey: 'test-key', baseUrl: `http://127.0.0.1:${port}`, models: ['mock-model'], imageModels: { 'mock-model': true } }
      },
      model: 'mock',
      mcp: { shot: { command: 'node', args: [script] } },
      permission: { mcp__shot__take: 'allow' }
    }))

    const app = await electron.launch({
      args: ['.'],
      env: { ...process.env as Record<string, string>, MEOW_USER_DATA: userData }
    })
    try {
      const window = await app.firstWindow()
      await expect(window.locator('.project-row')).toBeVisible()
      const row = window.locator('.session-list .session-row').first()
      try {
        await row.waitFor({ state: 'visible', timeout: 2000 })
      } catch {
        await window.locator('.project-toggle').click()
      }
      await row.click()
      await window.locator('.chat-input-field').fill('take a picture')
      await window.locator('.chat-input-field').press('Enter')
      await expect(window.locator('.chat-msg.assistant').last()).toContainText('I can see it', { timeout: 30_000 })

      const messages = bodies[1].messages
      const result = messages.findIndex(m => m.role === 'tool')
      expect(JSON.stringify(messages[result].content)).toContain('picture taken')
      expect(JSON.stringify(messages[result].content).length).toBeLessThan(1000)
      const parts = messages[result + 1].content
      const url = Array.isArray(parts) ? parts.find(p => p.type === 'image_url')?.image_url?.url ?? '' : ''
      expect(url).toMatch(/^data:image\/png;base64,/)
      const sent = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')
      expect([sent.readUInt32BE(16), sent.readUInt32BE(20)]).toEqual([1429, 804])
      expect(readdirSync(path.join(userData, 'tool-images'))).toHaveLength(1)

      // Hovering the corner thumbnails previews the touched images in place.
      await expect(window.locator('.tool-cluster-thumbs')).toBeVisible()
      await window.locator('.tool-cluster-thumbs').hover()
      const preview = window.locator('.cluster-thumbs-menu')
      await expect(preview).toBeVisible()
      await expect(preview.locator('.cluster-thumb-preview-shot')).toHaveCount(1)
      await expect(preview.locator('.cluster-thumbs-count')).toHaveText('1 of 1')
      await expect.poll(() => preview.locator('.cluster-thumb-preview-shot img').evaluate(el => (el as HTMLImageElement).naturalWidth)).toBe(1429)
      await preview.locator('.cluster-thumb-preview-shot').click()
      await expect(window.locator('.chat-lightbox-img')).toBeVisible()
      await window.keyboard.press('Escape')
      await expect(window.locator('.chat-lightbox')).toHaveCount(0)

      await window.locator('.tool-cluster-header').click()
      await window.locator('.tool-call-header').click()
      const image = window.locator('.tool-call-image')
      await expect(image).toBeVisible()
      await expect.poll(() => image.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBe(1429)
      await image.click()
      await expect(window.locator('.chat-lightbox-img')).toBeVisible()
    } finally {
      await app.close()
    }
  } finally {
    cleanupDir(userData)
    cleanupDir(project)
    llm.close()
  }
})
