import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import { ListRootsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { ToolContext, ToolDefinition } from '../tools/types'
import type { McpServerConfig, ToolImage } from '../../../shared/types'
import { buildSpawnCommand } from '../../pty-manager'
import type { TruncationStore } from '../truncation'
import { estimateTokens, charsForTokens } from '../token'
import { DEFAULT_MCP_OUTPUT_TOKENS } from '../config'

export type { McpServerConfig }

// Providers validate function names against ^[a-zA-Z0-9_-]+$ (OpenAI, DeepSeek, ...),
// so a server named "pms mcp" or a tool named "docs.search" must be normalized.
// Only the exposed name changes; calls still use the server's original tool name.
export function mcpToolName(serverName: string, toolName: string): string {
  const safe = (s: string): string => s.replace(/[^a-zA-Z0-9_-]/g, '_')
  return `mcp__${safe(serverName)}__${safe(toolName)}`
}

interface McpContent {
  type: string
  text?: string
  data?: string
  mimeType?: string
}

const countImages = (n: number): string => (n === 1 ? '1 image' : `${n} images`)

/**
 * Splits a result into text and stored images. Image bytes never go into the
 * text: base64 there costs a lot of context and the model cannot see it.
 */
async function readContent(
  content: McpContent[],
  saveImage?: ToolContext['saveImage']
): Promise<{ text: string; note: string; images: ToolImage[] }> {
  const texts = content.filter(c => c.type === 'text').map(c => c.text ?? '')
  const pictures = content.filter(c => c.type === 'image')
  const images: ToolImage[] = []
  for (const picture of pictures) {
    try {
      const image = await saveImage?.(Buffer.from(picture.data ?? '', 'base64'), picture.mimeType ?? '')
      if (image) images.push(image)
    } catch (err) {
      console.warn('[meow] mcp: could not store an image:', err)
    }
  }
  let text = texts.join('\n')
  if (!text) {
    const rest = content.filter(c => c.type !== 'text' && c.type !== 'image')
    const shown = saveImage ? images.length : pictures.length
    text = [
      ...(rest.length > 0 || pictures.length === 0 ? [JSON.stringify(pictures.length === 0 ? content : rest)] : []),
      ...(shown > 0 ? [`(${countImages(shown)})`] : [])
    ].join('\n')
  }
  const failed = saveImage ? pictures.length - images.length : 0
  return { text, note: failed > 0 ? `[${countImages(failed)} could not be read.]` : '', images }
}

export interface McpToolInfo {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
}

export interface McpConnection {
  serverName: string
  client: Client
  tools: McpToolInfo[]
}

export interface McpServerStatus {
  name: string
  status: 'connected' | 'error'
  error?: string
  tools: string[]
}

export interface McpManagerDeps {
  createTransport?: (cfg: McpServerConfig) => Transport
  /** Project dir served to servers as workspace root and used as spawn cwd. */
  projectPath?: string
  /** Persists full MCP output when it exceeds the token cap; the model gets a head/tail preview + file path. */
  truncation?: TruncationStore
  /** Returns the current mcpOutput.maxTokens override (undefined = default). */
  getMcpOutputMaxTokens?: () => number | undefined
}

const DEFAULT_CONNECT_TIMEOUT_MS = 10000

const PermissiveListToolsResultSchema = z.object({
  tools: z.array(
    z.object({
      name: z.string(),
      description: z.string().optional(),
      inputSchema: z.record(z.string(), z.any()).optional()
    }).passthrough()
  ),
  nextCursor: z.string().optional()
}).passthrough()

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms)
  })
  try {
    return await Promise.race([promise, timeoutPromise])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

export class McpManager {
  private connections = new Map<string, McpConnection>()
  private statuses = new Map<string, McpServerStatus>()

  constructor(private deps: McpManagerDeps = {}) {}

  async connect(servers: Record<string, McpServerConfig>, projectPath?: string): Promise<void> {
    if (projectPath !== undefined) this.deps = { ...this.deps, projectPath }
    await this.closeAll()
    this.statuses.clear()

    const tasks = Object.entries(servers).map(async ([name, cfg]) => {
      let client: Client | null = null
      try {
        const createClient = () => {
          const c = new Client(
            { name: 'meow-coding', version: '0.1.0' },
            {
              capabilities: {
                roots: {
                  listChanged: false
                }
              }
            }
          )
          // Playwright MCP & co. ask the client for workspace roots and anchor
          // file access/output dir on them — serve the project dir.
          c.setRequestHandler(ListRootsRequestSchema, async () => ({
            roots: this.rootUris()
          }))
          return c
        }

        client = createClient()

        if (cfg.url && (!cfg.transportType || cfg.transportType === 'auto') && !this.deps.createTransport) {
          // Auto mode: try SSEClientTransport first, fallback to StreamableHTTPClientTransport
          try {
            const sseTransport = this.makeTransport(cfg, 'sse')
            await withTimeout(client.connect(sseTransport), 5000, `MCP server "${name}" (SSE)`)
          } catch {
            try {
              await client.close()
            } catch {
              /* ignore */
            }
            client = createClient()
            const httpTransport = this.makeTransport(cfg, 'streamable-http')
            await withTimeout(client.connect(httpTransport), 5000, `MCP server "${name}" (Streamable HTTP)`)
          }
        } else {
          const transport = this.makeTransport(cfg)
          await withTimeout(
            client.connect(transport),
            DEFAULT_CONNECT_TIMEOUT_MS,
            `MCP server "${name}"`
          )
        }

        const listed = await withTimeout(
          client.request({ method: 'tools/list' }, PermissiveListToolsResultSchema),
          DEFAULT_CONNECT_TIMEOUT_MS,
          `MCP server "${name}" tools/list`
        )

        const tools = (listed.tools ?? []).map(t => ({
          name: t.name,
          description: t.description,
          inputSchema: (t.inputSchema as Record<string, unknown> | undefined) ?? { type: 'object', properties: {} }
        }))
        this.connections.set(name, { serverName: name, client, tools })
        this.statuses.set(name, { name, status: 'connected', tools: tools.map(t => t.name) })
      } catch (err) {
        if (client) {
          try {
            await client.close()
          } catch {
            /* ignore */
          }
        }
        const errorMessage = err instanceof Error ? err.message : String(err)
        this.statuses.set(name, { name, status: 'error', error: errorMessage, tools: [] })
      }
    })

    await Promise.allSettled(tasks)
  }

  status(): McpServerStatus[] {
    return [...this.statuses.values()]
  }

  private rootUris(): Array<{ uri: string; name?: string }> {
    const projectPath = this.deps.projectPath
    if (!projectPath) return []
    return existsSync(projectPath) ? [{ uri: pathToFileURL(projectPath).toString(), name: projectPath }] : []
  }

  // Direct call by server + tool name, for callers that address a tool without
  // going through the mcp__server__tool registry — hooks, for one. Resolves the
  // connection at call time for the same reason getTools() does.
  async callTool(
    serverName: string,
    toolName: string,
    input: Record<string, unknown>
  ): Promise<{ output?: string; error?: string }> {
    const conn = this.connections.get(serverName)
    if (!conn) return { error: `MCP server "${serverName}" is not connected` }
    try {
      const res = await conn.client.callTool({ name: toolName, arguments: input })
      const content = (res.content ?? []) as McpContent[]
      const text = content.filter(c => c.type === 'text').map(c => c.text ?? '').join('\n')
      if (res.isError) return { error: text || 'mcp tool error' }
      return { output: (await readContent(content)).text }
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) }
    }
  }

  getTools(): Map<string, ToolDefinition> {
    const out = new Map<string, ToolDefinition>()
    for (const conn of this.connections.values()) {
      const serverName = conn.serverName
      for (const tool of conn.tools) {
        const fullName = mcpToolName(serverName, tool.name)
        out.set(fullName, {
          name: fullName,
          description: tool.description ?? `MCP tool ${tool.name} from server ${serverName}`,
          schema: tool.inputSchema ?? { type: 'object', properties: {} },
          run: async (input, callCtx) => {
            // Resolve the connection at call time, not snapshot time: every
            // syncTools() → connect() closes all previous clients, so a tool
            // definition captured by an older runner would otherwise call a
            // closed client and fail with "Not connected".
            const current = this.connections.get(serverName)
            if (!current) return { error: `MCP server "${serverName}" is not connected` }
            const res = await current.client.callTool({ name: tool.name, arguments: input })
            const content = (res.content ?? []) as McpContent[]
            const text = content.filter(c => c.type === 'text').map(c => c.text ?? '').join('\n')
            if (res.isError) return { error: text || 'mcp tool error' }
            const { text: full, note, images } = await readContent(content, callCtx?.saveImage)
            const result = (output: string) => ({
              output: [output, note].filter(Boolean).join('\n'),
              ...(images.length > 0 ? { images } : {})
            })
            const maxTokens = this.deps.getMcpOutputMaxTokens?.() ?? DEFAULT_MCP_OUTPUT_TOKENS
            if (estimateTokens(full) <= maxTokens) return result(full)
            // Exceeds the cap: persist the full output and return a head preview + file path.
            if (this.deps.truncation && callCtx?.agentId) {
              // Key the file by call, not tool name: a second call to the same
              // tool would otherwise overwrite the file the first preview names.
              const fileKey = callCtx.callId ?? `${fullName}-${Date.now()}`
              const preview = this.deps.truncation.truncate(callCtx.agentId, fileKey, full, { maxBytes: charsForTokens(maxTokens) })
              return result(preview)
            }
            return result(full.slice(0, charsForTokens(maxTokens)) + '\n[truncated]')
          }
        })
      }
    }
    return out
  }

  async closeAll(): Promise<void> {
    for (const conn of this.connections.values()) {
      try {
        await conn.client.close()
      } catch {
        /* already closed */
      }
    }
    this.connections.clear()
  }

  private makeTransport(cfg: McpServerConfig, transportKind?: 'sse' | 'streamable-http'): Transport {
    if (this.deps.createTransport) return this.deps.createTransport(cfg)
    if (cfg.url) {
      const headers = cfg.headers && Object.keys(cfg.headers).length > 0 ? cfg.headers : undefined
      const kind = transportKind ?? cfg.transportType ?? 'auto'
      if (kind === 'streamable-http') {
        return new StreamableHTTPClientTransport(new URL(cfg.url), {
          requestInit: headers ? { headers } : undefined
        })
      }
      return new SSEClientTransport(new URL(cfg.url), {
        requestInit: headers ? { headers } : undefined
      })
    }
    if (!cfg.command) throw new Error('MCP server needs either "command" or "url"')
    // Windows shim rule (same as PtyManager): npm-installed CLIs (npx,
    // @playwright/mcp, …) only ship as .cmd shims. cross-spawn resolves
    // them itself, but going through cmd.exe explicitly is more robust
    // (e.g. when PATH in the packaged app lacks the npm dir) and matches
    // how the terminal panes spawn agents.
    const spawn = buildSpawnCommand(cfg.command, cfg.args ?? [])
    return new StdioClientTransport({
      command: spawn.command,
      args: spawn.args,
      env: cfg.env,
      // Spawn the server in the project dir so servers that use process.cwd()
      // as their workspace (Playwright MCP output dir/file guard) operate on
      // the right folder instead of the Electron app dir.
      cwd: this.deps.projectPath
    })
  }
}
