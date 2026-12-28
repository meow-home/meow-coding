import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { LlmClient } from '../llm'
import { SessionRunner } from '../loop'
import type { TranscriptItem } from '../message'
import type { AgentMode, ChatEvent, ChatMessage, MessageTokens, PendingPromptInfo, PromptResponse, QueuedMessage, ToolCallData } from '../../../shared/types'
import type { CompactionSettings } from '../compact'
import type { TruncationStore } from '../truncation'
import { withImagesDropped } from '../image-pruning'
import type { SnapshotStore } from '../snapshot'
import type { ToolContext, ToolDefinition, ToolRunResult } from './types'
import { collectSubagentRoles } from '../subagent-roles'
import { decide, deriveSubagentContext, isPreapproved, PLAN_RULES } from '../permission'
import type { SubagentRole, ToolPermissionContext } from '../permission'
import type { HooksRunner } from '../hooks'
import { DEFAULT_OUTPUT_WIRE_CAP } from '../config'
import { PARALLEL_TOOLS_NOTE } from '../prompt'

const DEFAULT_MAX_SESSIONS = 20

export const DEFAULT_SUBAGENT = 'subagent'

// A subagent runner has no todos sink, cannot reach the user, and has no
// monitor stores, so handing these tools over would only fail silently or park
// a prompt on the parent.
const EXCLUDED_TOOLS = new Set(['todowrite', 'question', 'monitor'])

// Nothing is permitted until a parent context says otherwise: a caller that
// forgets to wire permission gets a subagent that can do nothing, not one that
// can do everything.
const NO_PERMISSION: ToolPermissionContext = {
  mode: 'build',
  rules: {},
  isSavedAllow: () => false,
  canPrompt: false
}

export interface ResolvedSubagentModel {
  provider: string
  model: string
  llm: LlmClient
  acceptsImages?: () => boolean
}

interface SubagentModel {
  llm: LlmClient
  model: string
  acceptsImages?: () => boolean
  // Set only when the subagent runs on a resolved model instead of the parent's.
  used?: { provider: string; model: string }
}

function renderOutput(input: { id: string; description: string; text: string; incomplete?: string }): string {
  const state = input.incomplete
    ? `state="incomplete" reason="${input.incomplete}"`
    : 'state="completed"'
  return [`<task id="${input.id}" ${state}>`, input.text, `</task>`].join('\n')
}

// One line for the sub-agent's step rows (tasks list, pane): the most telling
// string of the call's input, collapsed to a single line and capped so a long
// heredoc or prompt cannot flood the list.
const DETAIL_KEYS = ['command', 'cmd', 'path', 'file_path', 'pattern', 'query', 'url', 'name', 'description', 'prompt']
function toolCallDetail(call: ToolCallData): string | undefined {
  for (const key of DETAIL_KEYS) {
    const value = call.input?.[key]
    if (typeof value !== 'string') continue
    const line = value.replace(/\s+/g, ' ').trim()
    if (line) return line.length > 160 ? `${line.slice(0, 159)}…` : line
  }
  return undefined
}

interface SubagentResult {
  text: string
  error?: string
  incomplete?: string
}

/** What a remembered task ran with; a follow-up from the pane resumes it the same way. */
export interface SubagentTaskMeta {
  description?: string
  subagentType: string
  background?: boolean
}

/**
 * The `task` tool plus the handle the manager uses to talk to a sub-agent from
 * the UI: queue a steered message into a running run (the sub-agent runner
 * takes it at its next step boundary), or resume a finished session with a
 * follow-up prompt through the same `task_id` path the parent model uses.
 */
export interface TaskTool extends ToolDefinition {
  isRunning(taskId: string): boolean
  /** Queues a message for the running sub-agent; returns the new queue. */
  enqueueSteer(taskId: string, text: string): QueuedMessage[]
  /** Drops a queued steer; returns the remaining queue. */
  removeSteer(taskId: string, id: string): QueuedMessage[]
  taskMeta(taskId: string): SubagentTaskMeta | undefined
  resume(taskId: string, text: string, ctx: ToolContext): Promise<ToolRunResult>
}

export function createTaskTool(opts: {
  llm: LlmClient
  model: string
  tools: Map<string, ToolDefinition>
  // Resolves a model the user asked for (or a custom agent's `model`) against
  // the configured models. Throws a `[meow]` message when nothing matches.
  resolveModel?: (query: string) => Promise<ResolvedSubagentModel>
  // Whether the parent's model reads images; a resolved model brings its own answer.
  acceptsImages?: () => boolean
  loadImage?: (path: string) => string | null
  // Called when a background subagent finishes so the manager can append the
  // result into the main transcript.
  onBackgroundResult?: (id: string, text: string, error?: string) => void
  // Context budget for the subagent's own loop. Without these a subagent never
  // compacts and its tool output is never capped, so a few large greps push it
  // past the model limit and the provider rejects the whole task.
  maxContextTokens?: number
  maxOutputTokens?: number
  // Sent as max_tokens for the parent's model. A subagent on a resolved model
  // gets the default cap instead; a lower real limit is learned on rejection.
  maxOutputTokensWire?: number
  compaction?: CompactionSettings
  toolOutput?: { maxBytes: number; maxLines: number }
  truncation?: TruncationStore
  // Subagent spend is real spend; report it so session cost is not understated.
  // `used` names the subagent's actual model when it differs from the parent's.
  onUsage?: (tokens: MessageTokens, used?: { provider: string; model: string }) => void
  maxSessions?: number
  // The parent's permission context, re-resolved on every call so a mode switch
  // or a newly saved always-allow reaches a subagent already running. Absent,
  // the subagent falls back to NO_PERMISSION and can do nothing.
  permission?: () => ToolPermissionContext
  userAgentsDir?: string
  // Custom agents shown in the schema description so the parent can pick one.
  customAgents?: Array<{ name: string; description: string }>
  // Bubbles a subagent's permission prompt up to the parent's UI.
  ask?: (promptId: string, tool: string | undefined, info: PendingPromptInfo) => Promise<PromptResponse | null>
  // Saves a project-level always-allow chosen on a subagent's in-page gate.
  saveAlwaysAllow?: (tool: string) => void
  onPromptRequest?: (e: Extract<ChatEvent, { type: 'prompt-request' }>, meta: { taskId: string; subagentType: string }) => void
  // Subagent edits snapshot under the parent's agent id so undo/revert reach them.
  snapshots?: SnapshotStore
  parentAgentId?: string
  maxSteps?: number
  // Hands the caller a handle to cancel a background subagent after the turn
  // that spawned it has ended (the turn's own controller is gone by then).
  onBackgroundStart?: (taskId: string, cancel: () => void) => void
  // Hooks apply inside subagents too: same cwd, so the same merged config. A
  // subagent that could skip PreToolUse would be a hole in the policy.
  hooks?: () => HooksRunner
  // Parent session's cache routing id, resolved when the subagent starts so a
  // later session switch does not change it.
  affinity?: () => string | undefined
}): TaskTool {
  // Resumable subagent sessions, keyed by task id (SDD fix loop reuses them).
  // Bounded so a long-lived agent does not accumulate transcripts forever.
  const maxSessions = opts.maxSessions ?? DEFAULT_MAX_SESSIONS
  const knownTools = new Set(opts.tools.keys())
  const customAgentsText = opts.customAgents?.length
    ? opts.customAgents.map(a => `${a.name} — ${a.description}`).join('; ')
    : 'none'
  const resolveRole = (cwd: string, name: string): SubagentRole | { error: string } => {
    const roles = collectSubagentRoles(cwd, knownTools, opts.userAgentsDir)
    const role = roles.find(r => r.name === name)
    if (!role) {
      return { error: `task: unknown subagent_type "${name}". Available: ${roles.map(r => r.name).join(', ')}` }
    }
    return role
  }
  const toolNamesFor = (role: SubagentRole, mode: AgentMode): string[] => {
    const names = role.allTools ? [...opts.tools.keys()] : role.tools
    return names.filter(name => {
      if (EXCLUDED_TOOLS.has(name)) return false
      if (mode !== 'plan') return true
      const rule = PLAN_RULES[name]
      return rule === 'allow' || rule === 'ask'
    })
  }
  // Resolved before the prompt is stored, so a model that does not resolve
  // fails the call with nothing run or remembered.
  const resolveSubagentModel = async (
    role: SubagentRole,
    requested: string | undefined
  ): Promise<SubagentModel | { error: string }> => {
    const query = requested?.trim() || (role.model ? `${role.model.provider}/${role.model.model}` : '')
    if (!query) return { llm: opts.llm, model: opts.model, acceptsImages: opts.acceptsImages }
    if (!opts.resolveModel) return { error: `task: no model resolver is configured for "${query}"` }
    try {
      const resolved = await opts.resolveModel(query)
      return {
        llm: resolved.llm,
        model: resolved.model,
        acceptsImages: resolved.acceptsImages,
        used: { provider: resolved.provider, model: resolved.model }
      }
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) }
    }
  }
  const sessions = new Map<string, TranscriptItem[]>()
  const metas = new Map<string, SubagentTaskMeta>()
  const remember = (id: string, items: TranscriptItem[], meta: SubagentTaskMeta) => {
    sessions.delete(id)
    sessions.set(id, items)
    metas.delete(id)
    metas.set(id, meta)
    while (sessions.size > maxSessions) {
      const oldest = sessions.keys().next()
      if (oldest.done) break
      sessions.delete(oldest.value)
      metas.delete(oldest.value)
    }
  }
  // Steered messages from the pane's composer, read by the sub-agent runner at
  // its next step boundary (the same takeSteers hook the main chat uses).
  const steers = new Map<string, QueuedMessage[]>()
  const activeRuns = new Map<string, number>()
  const markActive = (id: string) => activeRuns.set(id, (activeRuns.get(id) ?? 0) + 1)
  const markIdle = (id: string) => {
    const next = (activeRuns.get(id) ?? 0) - 1
    if (next > 0) activeRuns.set(id, next)
    else activeRuns.delete(id)
  }

  const runSubagent = async (
    input: { description?: string; prompt: string; role: SubagentRole; model: SubagentModel },
    ctx: ToolContext,
    id: string,
    items: TranscriptItem[],
    background: boolean,
    signal?: AbortSignal
  ): Promise<SubagentResult> => {
    const role = input.role
    const sub = input.model
    const mode = (opts.permission?.() ?? NO_PERMISSION).mode
    const safeTools = new Map<string, ToolDefinition>()
    for (const name of toolNamesFor(role, mode)) {
      const def = opts.tools.get(name)
      if (def) safeTools.set(name, def)
    }
    let stopReason: string | undefined
    // The subagent loop's own error (provider rejection, etc.). It used to be
    // swallowed: the panel got state:'error' with no message and the parent got
    // a generic "produced no answer". Thread it through so failures are real.
    let loopError: string | undefined
    const affinity = opts.affinity?.()
    const runner = new SessionRunner({
      agentId: `sub-${role.name}-${id}`,
      taskId: id,
      model: sub.model,
      system: role.system ? `${role.system}\n\n${PARALLEL_TOOLS_NOTE}` : PARALLEL_TOOLS_NOTE,
      affinity: () => affinity,
      cwd: ctx.cwd,
      llm: sub.llm,
      acceptsImages: sub.acceptsImages,
      loadImage: opts.loadImage,
      imageSaver: () => ctx.saveImage,
      tools: safeTools,
      turn: ctx.turn,
      // Derived fresh on every call so a mode switch or a newly saved
      // always-allow reaches a subagent already running.
      decidePermission: (tool, toolInput) => decide(
        deriveSubagentContext(opts.permission?.() ?? NO_PERMISSION, role, { background }),
        tool,
        toolInput
      ),
      isPreapproved: (tool) => isPreapproved(
        deriveSubagentContext(opts.permission?.() ?? NO_PERMISSION, role, { background }),
        tool
      ),
      // A background subagent has nobody watching its prompts: asking would park a
      // pending prompt on the parent forever. Deny instead (canPrompt only gates
      // permission decisions, not ctx.ask).
      ask: async (promptId, tool, info) => background || !opts.ask
        ? null
        : opts.ask(promptId, tool, { ...info, taskId: id, subagentType: role.name }),
      unattended: background || !opts.ask,
      saveAlwaysAllow: opts.saveAlwaysAllow,
      hooks: opts.hooks,
      maxSteps: opts.maxSteps ?? 0,
      maxContextTokens: opts.maxContextTokens,
      maxOutputTokens: opts.maxOutputTokens,
      maxOutputTokensWire: sub.used && sub.model !== opts.model ? DEFAULT_OUTPUT_WIRE_CAP : opts.maxOutputTokensWire,
      compaction: opts.compaction,
      toolOutput: opts.toolOutput,
      truncation: opts.truncation,
      replaceItems: (next) => { items.length = 0; items.push(...next) },
      dropImages: (toolIds) => items.forEach((item, i) => {
        if (item.kind === 'tool' && toolIds.includes(item.tool.id)) items[i] = { ...item, tool: withImagesDropped(item.tool) }
      }),
      snapshots: opts.snapshots,
      snapshotAgentId: opts.parentAgentId,
      // Report the subagent's own model so the parent bills it at the right
      // price instead of charging the parent's model rate for subagent tokens.
      onUsage: (tokens) => opts.onUsage?.(tokens, sub.used),
      onEvent: (e) => {
        if (e.type === 'user-message') {
          // A steered message the runner just injected — the pane renders it as
          // a user bubble in transcript order.
          ctx.emitSubagent?.(id, { sub: 'user', text: e.message.text, parentTaskId: ctx.taskId })
        } else if (e.type === 'text-delta') {
          ctx.emitSubagent?.(id, { sub: 'delta', text: e.delta, parentTaskId: ctx.taskId })
        } else if (e.type === 'reasoning-delta') {
          ctx.emitSubagent?.(id, { sub: 'delta', reasoning: e.delta, parentTaskId: ctx.taskId })
        } else if (e.type === 'tool-start') {
          ctx.emitSubagent?.(id, {
            sub: 'tool',
            tool: e.call.tool,
            toolId: e.call.id,
            toolDetail: toolCallDetail(e.call),
            toolInput: e.call.input,
            toolPermission: e.call.permission,
            ...(e.call.error !== undefined ? { toolError: e.call.error } : {}),
            parentTaskId: ctx.taskId
          })
        } else if (e.type === 'tool-result') {
          ctx.emitSubagent?.(id, {
            sub: 'tool-end',
            toolId: e.call.id,
            toolPermission: e.call.permission,
            ...(e.call.output !== undefined ? { toolOutput: e.call.output } : {}),
            ...(e.call.images ? { toolImages: e.call.images } : {}),
            ...(e.call.error !== undefined ? { toolError: e.call.error } : {}),
            parentTaskId: ctx.taskId
          })
        } else if (e.type === 'step-discarded' && e.reason === 'interrupted') {
          for (const toolId of e.toolCallIds ?? []) {
            ctx.emitSubagent?.(id, {
              sub: 'tool-end', toolId, toolPermission: 'denied',
              toolError: 'not run: the model stream was interrupted', parentTaskId: ctx.taskId
            })
          }
        } else if (e.type === 'done') {
          stopReason = e.reason
          ctx.emitSubagent?.(id, {
            sub: 'done',
            state: e.reason === 'stopped' ? 'cancelled' : 'completed',
            parentTaskId: ctx.taskId
          })
        } else if (e.type === 'error') {
          // Surface the real reason on the panel instead of a bare "error".
          loopError = e.message
          ctx.emitSubagent?.(id, { sub: 'done', state: 'error', text: e.message, parentTaskId: ctx.taskId })
        } else if (e.type === 'prompt-request') {
          opts.onPromptRequest?.(e, { taskId: id, subagentType: role.name })
        }
      },
      getItems: () => items,
      appendMessage: (m: ChatMessage) => items.push({ kind: 'message', message: m }),
      appendTool: (t: ToolCallData) => items.push({ kind: 'tool', tool: t }),
      takeSteers: () => {
        const pending = steers.get(id)
        if (!pending || pending.length === 0) return []
        steers.delete(id)
        ctx.emitSubagent?.(id, { sub: 'queue', queue: [], parentTaskId: ctx.taskId })
        return pending
      }
    })

    await runner.run(signal)

    // SubagentStop hooks fire when the subagent finishes; a block resumes it,
    // bounded so a misbehaving hook cannot loop forever.
    const lastText = (): string => {
      for (let i = items.length - 1; i >= 0; i--) {
        const item = items[i]
        if (item.kind === 'message' && item.message.role === 'assistant' && item.message.text.trim() !== '') return item.message.text
      }
      return ''
    }
    const hooks = opts.hooks?.()
    if (hooks) {
      const MAX_SUBAGENT_STOP_BLOCKS = 3
      for (let blocks = 0; blocks < MAX_SUBAGENT_STOP_BLOCKS && !signal?.aborted; blocks++) {
        const stop = await hooks.runSubagentStop(lastText(), blocks > 0, input.role.name)
        if (!stop.block) break
        items.push({ kind: 'message', message: { id: randomUUID(), role: 'user', text: stop.reason ?? 'Please continue.', createdAt: Date.now() } })
        await runner.run(signal)
      }
    }
    // A steer that arrived as the run was ending (abort, error, stuck) is never
    // taken by the loop; drop it so a later resume does not replay it out of order.
    if (steers.delete(id)) ctx.emitSubagent?.(id, { sub: 'queue', queue: [], parentTaskId: ctx.taskId })

    let text = ''
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i]
      if (item.kind === 'message' && item.message.role === 'assistant' && item.message.text.trim() !== '') {
        text = item.message.text
        break
      }
    }
    // Name the real cause when the loop errored, so the parent can react to it
    // instead of guessing; the generic message stays for a silent no-answer.
    if (!text) {
      return {
        text: '',
        error: loopError ? `task: subagent error: ${loopError}` : 'task: subagent produced no answer'
      }
    }
    const incomplete = stopReason === 'max-steps' || stopReason === 'length' ? stopReason : undefined
    return { text, ...(incomplete ? { incomplete } : {}) }
  }

  const tool: TaskTool = {
    name: 'task',
    concurrencySafe: true,
    description:
      'Dispatch a focused task to a subagent (an isolated agent with its own context and tools). ' +
      'Launch multiple task calls in a single message to run them in parallel. ' +
      'Pass task_id to resume a previous subagent session instead of starting fresh. ' +
      'background=true runs the subagent asynchronously and returns immediately; ' +
      'you will see the result in the feed when it finishes.',
    schema: z.object({
      description: z.string().describe('A short (3-5 words) description of the task'),
      prompt: z.string().describe('The task for the subagent to perform'),
      model: z.string().optional()
        .describe(
          'Only set this when the user explicitly asked for a specific model for this task. ' +
          'Omit it otherwise: the subagent runs on this session\'s model.'
        ),
      subagent_type: z.string().default(DEFAULT_SUBAGENT)
        .describe(`Omit for the general subagent. Custom agents: ${customAgentsText}`),
      task_id: z.string().optional()
        .describe('Resume a previous subagent session (pass the task id from a prior result)'),
      background: z.boolean().optional()
        .describe('Run the subagent in the background and return immediately; result appears in the feed when done')
    }),
    async run(input, ctx: ToolContext): Promise<ToolRunResult> {
      const { description, prompt, model, subagent_type = DEFAULT_SUBAGENT, task_id, background } =
        input as unknown as {
          description?: string; prompt: string; model?: string; subagent_type?: string; task_id?: string; background?: boolean
        }
      const resolved = resolveRole(ctx.cwd, subagent_type)
      if ('error' in resolved) return { error: resolved.error }
      const role = resolved
      const sub = await resolveSubagentModel(role, model)
      if ('error' in sub) return { error: sub.error }
      const id = task_id ?? randomUUID()
      const items = sessions.get(id) ?? []
      items.push({
        kind: 'message',
        message: { id: randomUUID(), role: 'user', text: prompt, createdAt: Date.now() }
      })
      remember(id, items, {
        ...(description ? { description } : {}),
        subagentType: role.name,
        ...(background ? { background: true } : {})
      })
      const modelEvent = sub.used && sub.model !== opts.model ? { model: sub.model } : {}

      if (background) {
        // The turn's controller is dropped when the turn ends, so a background
        // subagent needs its own handle or nothing can stop it afterwards.
        const controller = new AbortController()
        const onParentAbort = () => controller.abort()
        ctx.signal?.addEventListener('abort', onParentAbort, { once: true })
        opts.onBackgroundStart?.(id, () => controller.abort())
        ctx.emitSubagent?.(id, {
          sub: 'start', subagentType: role.name, description, prompt,
          ...modelEvent, background: true, parentTaskId: ctx.taskId
        })
        markActive(id)
        void runSubagent({ description, prompt, role, model: sub }, ctx, id, items, true, controller.signal)
          .then(
            (result) => {
              if (result.text) {
                ctx.emitSubagent?.(id, { sub: 'done', state: 'completed', result: result.text, parentTaskId: ctx.taskId })
                opts.onBackgroundResult?.(id, result.text)
              } else {
                ctx.emitSubagent?.(id, { sub: 'done', state: 'error', text: result.error, parentTaskId: ctx.taskId })
                opts.onBackgroundResult?.(id, '', result.error)
              }
            },
            (err) => {
              ctx.emitSubagent?.(id, { sub: 'done', state: 'error', parentTaskId: ctx.taskId })
              opts.onBackgroundResult?.(id, '', String(err))
            }
          )
          .finally(() => {
            markIdle(id)
            ctx.signal?.removeEventListener('abort', onParentAbort)
          })
        return { output: `Subagent ${id} (${role.name}) running in background.`, background: true }
      }

      ctx.emitSubagent?.(id, { sub: 'start', subagentType: role.name, description, prompt, ...modelEvent })
      markActive(id)
      let result: SubagentResult
      try {
        result = await runSubagent({ description, prompt, role, model: sub }, ctx, id, items, false, ctx.signal)
      } finally {
        markIdle(id)
      }
      if (!result.text) return { error: result.error ?? 'task: subagent produced no answer' }
      return { output: renderOutput({ id, description: description ?? role.name, text: result.text, incomplete: result.incomplete }) }
    },
    isRunning: (taskId) => (activeRuns.get(taskId) ?? 0) > 0,
    enqueueSteer: (taskId, text) => {
      const queue = [...(steers.get(taskId) ?? []), { id: randomUUID(), text }]
      steers.set(taskId, queue)
      return queue
    },
    removeSteer: (taskId, id) => {
      const queue = (steers.get(taskId) ?? []).filter(m => m.id !== id)
      if (queue.length > 0) steers.set(taskId, queue)
      else steers.delete(taskId)
      return queue
    },
    taskMeta: (taskId) => metas.get(taskId),
    resume: (taskId, text, ctx) => {
      const meta = metas.get(taskId)
      return tool.run({
        prompt: text,
        task_id: taskId,
        ...(meta?.description ? { description: meta.description } : {}),
        ...(meta ? { subagent_type: meta.subagentType } : {}),
        ...(meta?.background ? { background: true } : {})
      }, ctx)
    }
  }
  return tool
}
