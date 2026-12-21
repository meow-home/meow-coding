import { describe, expect, it } from 'vitest'
import { createServer, type AddressInfo } from 'node:http'
import { z } from 'zod'
import { createLlm } from '../../src/main/agent/llm'
import type { LlmStreamPart } from '../../src/main/agent/llm'
import type { ToolDefinition } from '../../src/main/agent/tools/types'

interface WireBody {
  cache_control?: unknown
  system?: Array<{ type: string; text: string; cache_control?: unknown }>
  tools?: Array<{ name: string; cache_control?: unknown }>
  messages: Array<{ role: string; content: Array<{ type: string; cache_control?: unknown }> }>
}

function cacheControlPaths(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((v, i) => cacheControlPaths(v, path ? `${path}.${i}` : String(i)))
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, v]) => {
      const next = path ? `${path}.${key}` : key
      return key === 'cache_control' ? [next] : cacheControlPaths(v, next)
    })
  }
  return []
}

function stubTool(name: string): ToolDefinition {
  return {
    name,
    description: name,
    schema: z.object({ path: z.string() }),
    run: async () => ({ output: 'x' })
  }
}

describe('anthropic cache breakpoints on the wire', () => {
  it('sends four cache_control breakpoints and no top-level one', async () => {
    const bodies: WireBody[] = []
    const server = createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', chunk => chunks.push(chunk))
      req.on('end', () => {
        bodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')) as WireBody)
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          type: 'error',
          error: { type: 'invalid_request_error', message: 'expected test failure' }
        }))
      })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    try {
      const llm = createLlm('anthropic', 'sk-test', `http://127.0.0.1:${port}`)
      const parts: LlmStreamPart[] = []
      for await (const part of llm.stream({
        model: 'claude-sonnet-4-5',
        system: 'You are a test agent.',
        messages: [
          { role: 'user', content: 'first question' },
          {
            role: 'assistant',
            content: [
              { type: 'text', text: 'reading' },
              { type: 'tool-call', toolCallId: 'tc1', toolName: 'read', input: { path: 'a.ts' } }
            ]
          },
          {
            role: 'tool',
            content: [{ type: 'tool-result', toolCallId: 'tc1', toolName: 'read', output: { type: 'text', value: 'file contents' } }]
          }
        ],
        tools: [stubTool('read'), stubTool('bash')]
      })) {
        parts.push(part)
      }
      expect(parts.some(p => p.kind === 'error')).toBe(true)
      expect(bodies).toHaveLength(1)
      const body = bodies[0]

      expect(body.cache_control).toBeUndefined()
      expect(cacheControlPaths(body).sort()).toEqual([
        'messages.0.content.0.cache_control',
        'messages.2.content.0.cache_control',
        'system.0.cache_control',
        'tools.1.cache_control'
      ])
      expect(body.tools?.map(t => t.name)).toEqual(['read', 'bash'])
      expect(body.tools?.[0].cache_control).toBeUndefined()
      expect(body.tools?.[1].cache_control).toEqual({ type: 'ephemeral' })
      expect(body.system).toEqual([
        { type: 'text', text: 'You are a test agent.', cache_control: { type: 'ephemeral' } }
      ])
      expect(body.messages[0].content[0]).toMatchObject({
        type: 'text', text: 'first question', cache_control: { type: 'ephemeral' }
      })
      expect(body.messages[2].content[0]).toMatchObject({
        type: 'tool_result', cache_control: { type: 'ephemeral' }
      })
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()))
    }
  })
})
