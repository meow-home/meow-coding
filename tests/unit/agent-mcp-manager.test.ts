import { describe, expect, it, afterEach } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { McpManager } from '../../src/main/agent/mcp/manager'
import { TruncationStore } from '../../src/main/agent/truncation'
import type { ToolContext } from '../../src/main/agent/tools/types'

const ctx: ToolContext = { cwd: '/proj', ask: async () => null }

function makeBigServer(payload: string | ((args: Record<string, unknown>) => string)): Server {
  const server = new Server({ name: 'big', version: '1' }, { capabilities: { tools: {} } })
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [{ name: 'blob', description: 'big', inputSchema: { type: 'object', properties: {} } }]
  }))
  server.setRequestHandler(CallToolRequestSchema, async (req) => ({
    content: [{ type: 'text', text: typeof payload === 'string' ? payload : payload(req.params.arguments ?? {}) }]
  }))
  return server
}

function makeEchoServer(): Server {
  const server = new Server({ name: 'mock', version: '1' }, { capabilities: { tools: {} } })
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: 'echo',
        description: 'Echo text back',
        inputSchema: { type: 'object', properties: { text: { type: 'string' } } }
      }
    ]
  }))
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const args = req.params.arguments as { text?: string }
    return { content: [{ type: 'text', text: 'echo:' + (args?.text ?? '') }] }
  })
  return server
}

describe('McpManager', () => {
  const servers: Server[] = []
  const managers: McpManager[] = []

  afterEach(async () => {
    for (const m of managers) await m.closeAll()
    managers.length = 0
    for (const s of servers) {
      try { await s.close() } catch { /* ignore */ }
    }
    servers.length = 0
  })

  it('exposes MCP tools as mcp__<server>__<tool> and runs them', async () => {
    const server = makeEchoServer()
    servers.push(server)
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair()
    await server.connect(serverSide)

    const mcp = new McpManager({ createTransport: () => clientSide })
    managers.push(mcp)
    await mcp.connect({ mock: { command: 'node' } })

    const tools = mcp.getTools()
    expect(tools.has('mcp__mock__echo')).toBe(true)
    const echo = tools.get('mcp__mock__echo')!
    expect(echo.description).toContain('Echo text')
    const r = await echo.run({ text: 'hi' }, ctx)
    expect(r.output).toBe('echo:hi')

    const status = mcp.status()
    expect(status).toHaveLength(1)
    expect(status[0].name).toBe('mock')
    expect(status[0].status).toBe('connected')
    expect(status[0].tools).toEqual(['echo'])
  })

  it('normalizes server/tool names to the provider-safe charset and calls the original tool', async () => {
    const server = makeEchoServer()
    servers.push(server)
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair()
    await server.connect(serverSide)

    const mcp = new McpManager({ createTransport: () => clientSide })
    managers.push(mcp)
    await mcp.connect({ 'pms mcp': { command: 'node' } })

    const tools = mcp.getTools()
    expect([...tools.keys()]).toEqual(['mcp__pms_mcp__echo'])
    for (const name of tools.keys()) expect(name).toMatch(/^[a-zA-Z0-9_-]+$/)
    const r = await tools.get('mcp__pms_mcp__echo')!.run({ text: 'hi' }, ctx)
    expect(r.output).toBe('echo:hi')
  })

  it('declares roots capability and serves the project dir as workspace root', async () => {
    const server = makeEchoServer()
    servers.push(server)
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair()
    await server.connect(serverSide)

    const projectDir = mkdtempSync(path.join(tmpdir(), 'meow-mcp-root-'))
    try {
      const mcp = new McpManager({ createTransport: () => clientSide })
      managers.push(mcp)
      await mcp.connect({ mock: { command: 'node' } }, projectDir)

      // The client advertises roots, so the server can ask for the workspace.
      const roots = await server.listRoots()
      expect(roots.roots).toHaveLength(1)
      expect(roots.roots[0].name).toBe(projectDir)
      expect(roots.roots[0].uri.startsWith('file://')).toBe(true)
    } finally {
      rmSync(projectDir, { recursive: true, force: true })
    }
  })

  it('skips servers that fail to connect without throwing', async () => {
    const mcp = new McpManager({ createTransport: () => {
      throw new Error('no transport')
    } })
    managers.push(mcp)
    await mcp.connect({ broken: { command: 'node' } })
    expect(mcp.getTools().size).toBe(0)
    const status = mcp.status()
    expect(status).toHaveLength(1)
    expect(status[0].name).toBe('broken')
    expect(status[0].status).toBe('error')
    expect(status[0].error).toMatch(/no transport/)
  })

  describe('images in results', () => {
    const image = (data: string) => ({ type: 'image' as const, data: Buffer.from(data).toString('base64'), mimeType: 'image/png' })
    // Bytes starting with "bad" stand for a file that is not a readable image.
    const saveImage: ToolContext['saveImage'] = async (bytes, mimeType) => {
      const text = Buffer.from(bytes).toString()
      return text.startsWith('bad') ? null : { path: `${text}.png`, mimeType, width: 1, height: 1 }
    }
    const stored = (name: string) => ({ path: `${name}.png`, mimeType: 'image/png', width: 1, height: 1 })
    const connect = async (content: unknown[], maxTokens?: number): Promise<McpManager> => {
      const server = new Server({ name: 'mock', version: '1' }, { capabilities: { tools: {} } })
      servers.push(server)
      server.setRequestHandler(ListToolsRequestSchema, async () => ({
        tools: [{ name: 'shot', description: 'shot', inputSchema: { type: 'object', properties: {} } }]
      }))
      server.setRequestHandler(CallToolRequestSchema, async () => ({ content: content as never }))
      const [serverSide, clientSide] = InMemoryTransport.createLinkedPair()
      await server.connect(serverSide)
      const mcp = new McpManager({ createTransport: () => clientSide, getMcpOutputMaxTokens: () => maxTokens })
      managers.push(mcp)
      await mcp.connect({ mock: { command: 'node' } })
      return mcp
    }
    const run = async (content: unknown[], maxTokens?: number) =>
      (await connect(content, maxTokens)).getTools().get('mcp__mock__shot')!.run({}, { ...ctx, saveImage })

    it('returns the text and the stored images', async () => {
      expect(await run([{ type: 'text', text: 'page' }, image('a')])).toEqual({ output: 'page', images: [stored('a')] })
    })

    it('names the images when there is no text, without base64', async () => {
      expect(await run([image('a')])).toEqual({ output: '(1 image)', images: [stored('a')] })
      expect(await run([image('a'), image('b')])).toEqual({ output: '(2 images)', images: [stored('a'), stored('b')] })
    })

    it('says when an image could not be read', async () => {
      expect(await run([{ type: 'text', text: 'page' }, image('bad')])).toEqual({ output: 'page\n[1 image could not be read.]' })
      expect(await run([image('a'), image('bad')])).toEqual({
        output: '(1 image)\n[1 image could not be read.]', images: [stored('a')]
      })
    })

    it('applies the token limit to the text only', async () => {
      const big = await run([{ type: 'text', text: 'word '.repeat(2000) }, image('a')], 50)
      expect(big.output).toContain('[truncated]')
      expect(big.images).toEqual([stored('a')])
      expect((await run([{ type: 'text', text: 'ok' }, image('a'.repeat(100_000))], 50)).output).toBe('ok')
    })

    it('keeps base64 out of a direct call too', async () => {
      expect(await (await connect([image('a')])).callTool('mock', 'shot', {})).toEqual({ output: '(1 image)' })
    })
  })

  it('reports tool errors via result.error', async () => {
    const server = new Server({ name: 'mock', version: '1' }, { capabilities: { tools: {} } })
    servers.push(server)
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [{ name: 'fail', description: 'fails', inputSchema: { type: 'object', properties: {} } }]
    }))
    server.setRequestHandler(CallToolRequestSchema, async () => ({
      isError: true,
      content: [{ type: 'text', text: 'boom' }]
    }))
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair()
    await server.connect(serverSide)

    const mcp = new McpManager({ createTransport: () => clientSide })
    managers.push(mcp)
    await mcp.connect({ mock: { command: 'node' } })
    const r = await mcp.getTools().get('mcp__mock__fail')!.run({}, ctx)
    expect(r.error).toBe('boom')
  })

  it('routes calls through the current connection, so stale tool snapshots survive a reconnect', async () => {
    const mcp = new McpManager({
      // Fresh echo server + transport per connect (a real reconnect spawns a
      // new server process; the closed transport cannot be reused).
      createTransport: () => {
        const server = makeEchoServer()
        servers.push(server)
        const [serverSide, clientSide] = InMemoryTransport.createLinkedPair()
        void server.connect(serverSide)
        return clientSide
      }
    })
    managers.push(mcp)

    // First sync: snapshot the tools like an agent runner would.
    await mcp.connect({ mock: { command: 'node' } })
    const staleTools = mcp.getTools()
    const echo = staleTools.get('mcp__mock__echo')!
    expect(await echo.run({ text: 'hi' }, ctx)).toEqual({ output: 'echo:hi' })

    // Second sync (new workspace / config reload) closes all previous clients.
    await mcp.connect({ mock: { command: 'node' } })

    // The old snapshot must not blow up with "Not connected": calls resolve
    // against the live connection by server name at call time.
    const r = await echo.run({ text: 'again' }, ctx)
    expect(r.output).toBe('echo:again')
  })

  it('truncates MCP output exceeding maxTokens and writes the full output to disk', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'mcp-trunc-'))
    const truncation = new TruncationStore(dir)
    // ~68k tokens of text — well over the 25000 default
    const payload = 'x'.repeat(60 * 4000)
    const server = makeBigServer(payload)
    servers.push(server)
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair()
    await server.connect(serverSide)

    const mcp = new McpManager({ createTransport: () => clientSide, truncation, getMcpOutputMaxTokens: () => 25000 })
    managers.push(mcp)
    await mcp.connect({ big: { command: 'node' } })

    const tools = mcp.getTools()
    const r = await tools.get('mcp__big__blob')!.run({}, { ...ctx, agentId: 'agent-1', callId: 'call-0' })
    expect(r.output).toContain('truncated')
    expect(truncation.exists('agent-1', 'call-0')).toBe(true)
  })

  it('keeps one full-output file per call when the same MCP tool is called twice', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'mcp-trunc-two-'))
    const truncation = new TruncationStore(dir)
    const server = makeBigServer((args) => String(args.label).repeat(60 * 4000))
    servers.push(server)
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair()
    await server.connect(serverSide)

    const mcp = new McpManager({ createTransport: () => clientSide, truncation, getMcpOutputMaxTokens: () => 25000 })
    managers.push(mcp)
    await mcp.connect({ big: { command: 'node' } })

    const blob = mcp.getTools().get('mcp__big__blob')!
    const first = await blob.run({ label: 'a' }, { ...ctx, agentId: 'agent-1', callId: 'call-1' })
    await blob.run({ label: 'b' }, { ...ctx, agentId: 'agent-1', callId: 'call-2' })

    // The path in the first preview must still hold the first call's output,
    // not the second call's (same tool name used to share one file).
    const firstPath = /full output at (.+?)\]/.exec(first.output!)![1]
    expect(readFileSync(firstPath, 'utf-8').startsWith('aaaa')).toBe(true)
    expect(truncation.exists('agent-1', 'call-1')).toBe(true)
    expect(truncation.exists('agent-1', 'call-2')).toBe(true)
  })

  it('parses tools with non-standard outputSchema (e.g. allOf) permissively', async () => {
    const server = new Server({ name: 'custom-schema', version: '1' }, { capabilities: { tools: {} } })
    servers.push(server)
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: 'complex_tool',
          description: 'A tool with allOf in outputSchema',
          inputSchema: { type: 'object', properties: {} },
          outputSchema: {
            allOf: [{ type: 'object', properties: { ok: { type: 'boolean' } } }]
          }
        } as unknown as { name: string; description: string; inputSchema: { type: string; properties: Record<string, unknown> } }
      ]
    }))
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair()
    await server.connect(serverSide)

    const mcp = new McpManager({ createTransport: () => clientSide })
    managers.push(mcp)
    await mcp.connect({ custom: { command: 'node' } })

    const tools = mcp.getTools()
    expect(tools.has('mcp__custom__complex_tool')).toBe(true)
    const status = mcp.status()
    expect(status[0].status).toBe('connected')
    expect(status[0].tools).toEqual(['complex_tool'])
  })

  it('passes small MCP output through unchanged', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'mcp-trunc-small-'))
    const truncation = new TruncationStore(dir)
    const server = makeBigServer('small payload')
    servers.push(server)
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair()
    await server.connect(serverSide)
    const mcp = new McpManager({ createTransport: () => clientSide, truncation, getMcpOutputMaxTokens: () => 25000 })
    managers.push(mcp)
    await mcp.connect({ big: { command: 'node' } })
    const r = await mcp.getTools().get('mcp__big__blob')!.run({}, { ...ctx, agentId: 'agent-1' })
    expect(r.output).toBe('small payload')
  })
})
