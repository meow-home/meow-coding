import type { z } from 'zod'
import type { SnapshotStore } from '../snapshot'
import type { BackgroundProcessStore } from '../background-process-store'
import type { MonitorStore } from '../monitor-store'
import type { PollMonitorStore } from '../poll-monitor-store'
import type { AgentRunContext } from '../run-context'
import type { ArtifactEntry, ComputerAccessRequest, QuestionPrompt, QueuedMessage, TodoItem, ToolCallData, ToolImage } from '../../../shared/types'

export type ToolSchema = z.ZodType | Record<string, unknown>

export interface ToolDefinition {
  name: string
  description: string
  schema: ToolSchema
  /**
   * Read-only and safe to run alongside other safe calls. Absent = runs alone,
   * which is the only safe default for MCP and user tools.
   */
  concurrencySafe?: boolean
  /** Not offered to a model that does not accept images. */
  needsImages?: boolean
  /** Replaces parts of the definition for a model that does not accept images. */
  withoutImages?: Partial<Pick<ToolDefinition, 'description' | 'schema'>>
  run(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolRunResult>
}

export interface ToolContext {
  cwd: string
  // The fixed identity of the run that invoked the tool (a delegated turn has
  // its own `AgentRunContext`), snapshot per invocation. Lets the
  // `delegate_session` tool correlate the source run.
  runContext?: AgentRunContext
  ask(question: QuestionPrompt): Promise<string | null>
  // The user chose the tool-level `allow` (a rule that is not a built-in
  // default, a saved always-allow or a PreToolUse hook); not set for a default
  // allow or a prompt answer. Tools that carry their own in-page gate
  // (browser_*) skip that second prompt.
  preapproved?: boolean
  // Saves the same project-level always-allow the permission prompt's Always
  // button saves, so an in-page gate's "Always allow" answer stops asking on
  // the following calls.
  saveAlwaysAllow?(toolName: string): void
  setTodos?(todos: TodoItem[]): void
  getTodos?(): TodoItem[]
  emitSubagent?(taskId: string, e: SubagentToolEvent): void
  signal?: AbortSignal
  agentId?: string
  // The model's id for this tool call; unique per call, unlike the tool name.
  callId?: string
  // Subagents run under their own agentId for tracing, but their file changes
  // belong to the parent's turn so undo/revert can reach them.
  snapshotAgentId?: string
  taskId?: string
  turn?: number
  snapshots?: SnapshotStore
  diagnostics?: (filePath: string, text: string) => Promise<string>
  // Returns instruction-reminder text to append to the read tool output
  // ('' when no nearby instructions or already attached) — opencode-style.
  onFileRead?(filePath: string): string
  // Records a file created/modified by this agent (id/ts/agentName resolved by main).
  onArtifact?(entry: Omit<ArtifactEntry, 'id' | 'ts'>): void
  // Stores an image for `ToolRunResult.images`; null when the bytes are not a
  // readable PNG or JPEG. Absent = tools cannot return images here.
  saveImage?(bytes: Uint8Array, mimeType: string): Promise<ToolImage | null>
  // Whether the model reads the images a tool returns.
  acceptsImages?: boolean
  // Shows the approval card for desktop apps; true = the user allowed them all.
  // No permission rule answers it. Absent = nobody can answer.
  askComputerAccess?(request: ComputerAccessRequest): Promise<boolean>
  // Long-lived background shell processes (bash run_in_background / bash_output / kill_shell).
  backgroundProcs?: BackgroundProcessStore
  // Async watches over background shells (monitor tool).
  monitors?: MonitorStore
  // Interval polling of a command (monitor tool, command mode).
  pollMonitors?: PollMonitorStore
}

/** The definitions as a model with or without image input gets them. */
export function toolsForModel(tools: Iterable<ToolDefinition>, acceptsImages: boolean): ToolDefinition[] {
  if (acceptsImages) return [...tools]
  return [...tools].filter(tool => !tool.needsImages).map(tool => (tool.withoutImages ? { ...tool, ...tool.withoutImages } : tool))
}

export interface SubagentToolEvent {
  sub: 'start' | 'delta' | 'tool' | 'tool-end' | 'done' | 'user' | 'queue'
  parentTaskId?: string
  subagentType?: string
  model?: string
  text?: string
  tool?: string
  /** The task description the parent asked for — the sub-agent's title. */
  description?: string
  /** The full task prompt (first run) or the follow-up that resumed the session. */
  prompt?: string
  /** The tool call a `tool` / `tool-end` event belongs to. */
  toolId?: string
  /** One-line summary of the tool input (command, path, pattern, …). */
  toolDetail?: string
  /** The call's input, so the pane renders the chat's own tool cards/summaries. */
  toolInput?: Record<string, unknown>
  toolOutput?: string
  toolImages?: ToolImage[]
  toolError?: string
  toolPermission?: ToolCallData['permission']
  reasoning?: string
  background?: boolean
  result?: string
  /** Steered messages waiting for the next step boundary (`sub: 'queue'`). */
  queue?: QueuedMessage[]
  state?: 'running' | 'completed' | 'cancelled' | 'error'
}

export interface ToolRunResult {
  output?: string
  error?: string
  background?: boolean
  /** Ad-hoc data attached to the persisted ToolCallData (e.g. delegationId). */
  metadata?: Record<string, unknown>
  /** Stored images, shown to the model and in the chat. */
  images?: ToolImage[]
}
