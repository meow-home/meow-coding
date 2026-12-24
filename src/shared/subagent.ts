/**
 * The sub-agent transcript model, shared by main and the renderer.
 *
 * Main folds every `subagent-event` into one record per task (and persists it,
 * so a sub-agent's feed survives a pane switch or an app restart); the renderer
 * folds the same events live and renders the record as a chat feed. Keeping the
 * fold here — pure, no i18n, no Node — is what lets both sides agree on the
 * stored shape.
 */

import type { ChatEvent, QueuedMessage, ToolCallData } from './types'

export type SubagentState = 'running' | 'completed' | 'cancelled' | 'error'

/** One tool call of a sub-agent, as reported by its `tool` / `tool-end` events. */
export interface SubagentStep {
  id: string
  name: string
  /** One-line summary of the call's input (the command, path, pattern, …). */
  detail?: string
  startedAt: number
  endedAt?: number
}

/**
 * One ordered piece of the sub-agent transcript. The events arrive in order,
 * so the parts list preserves what the flattened `text` + `steps` fields lose:
 * prose, reasoning, tool calls and user steers in the order they landed.
 */
export type SubagentPart =
  | { kind: 'user'; id: string; text: string }
  | { kind: 'reasoning'; id: string; text: string }
  | { kind: 'text'; id: string; text: string }
  | { kind: 'tool'; id: string; call: ToolCallData; startedAt: number; endedAt?: number }

export interface SubagentOverlayItem {
  taskId: string
  // The session that spawned the sub-agent; the overlay is per project, so the tab
  // is filed under that session's project.
  agentId?: string
  projectPath?: string
  subagentType?: string
  // Model the sub-agent was asked to run on; absent when it follows the session.
  model?: string
  background?: boolean
  /** Task description the parent asked for — the sub-agent's title. */
  description?: string
  /** Full task prompt, shown as the first user message of the sub-agent pane. */
  prompt?: string
  state: SubagentState
  startedAt?: number
  endedAt?: number
  tools: string[]
  steps?: SubagentStep[]
  text?: string
  reasoning?: string
  result?: string
  /** Ordered transcript parts, built from the `subagent-event`s. */
  parts?: SubagentPart[]
  /** Messages steered from the pane, waiting for the sub-agent's next step boundary. */
  queue?: QueuedMessage[]
}

/** The metadata of one stored sub-agent: everything but the transcript itself. */
export type SubagentMeta = Omit<SubagentOverlayItem, 'parts' | 'steps' | 'queue' | 'text' | 'reasoning'>

export type SubagentEvent = Extract<ChatEvent, { type: 'subagent-event' }>

/**
 * Folds one `subagent-event` into a copy of `base` (pure; callers replace
 * records, never mutate them). Keeps the flattened `text` / `reasoning` /
 * `steps` fields for the tasks list and older callers, and appends to the
 * ordered `parts` list the pane renders as a chat transcript:
 * - `start` / `user` open a user message (the task prompt, a steered message
 *   or a follow-up resume);
 * - `delta` appends to the tail part of its kind (text or reasoning);
 * - `tool` / `tool-end` upsert one tool part by its `toolId`;
 * - `queue` replaces the pending steer list;
 * - `done` settles the state and clears the queue.
 */
export function foldSubagentEvent<T extends SubagentOverlayItem>(base: T, e: SubagentEvent, at: number): T {
  const next: SubagentOverlayItem = { ...base, parts: base.parts ? [...base.parts] : [] }
  const parts = next.parts as SubagentPart[]
  const append = (kind: 'text' | 'reasoning', delta: string) => {
    const last = parts[parts.length - 1]
    if (last && last.kind === kind) parts[parts.length - 1] = { ...last, text: last.text + delta }
    else parts.push({ kind, id: `${kind}:${parts.length}`, text: delta })
  }
  if (e.sub === 'user' && e.text) {
    parts.push({ kind: 'user', id: `user:${parts.length}`, text: e.text })
  }
  if (e.sub === 'delta' && e.text) {
    next.text = (next.text ?? '') + e.text
    append('text', e.text)
  }
  if (e.sub === 'delta' && e.reasoning) {
    next.reasoning = (next.reasoning ?? '') + e.reasoning
    append('reasoning', e.reasoning)
  }
  if (e.sub === 'start') {
    if (e.subagentType) next.subagentType = e.subagentType
    if (e.model) next.model = e.model
    if (e.background) next.background = true
    if (e.description) next.description = e.description
    if (e.prompt) {
      if (!next.prompt) next.prompt = e.prompt
      // Each run opens with its prompt: the first one, or the follow-up that
      // resumed a finished session.
      parts.push({ kind: 'user', id: `user:${parts.length}`, text: e.prompt })
    }
    next.state = 'running'
    next.endedAt = undefined
  }
  if (e.sub === 'tool' && e.tool) {
    if (!next.tools.includes(e.tool)) next.tools = [...next.tools, e.tool]
    const stepId = e.toolId ?? `${e.tool}:${at}`
    const steps = next.steps ?? []
    if (!steps.some(step => step.id === stepId)) {
      next.steps = [...steps, { id: stepId, name: e.tool, detail: e.toolDetail, startedAt: at }]
      const call: ToolCallData = {
        id: stepId,
        tool: e.tool,
        input: e.toolInput ?? inputFromDetail(e.tool, e.toolDetail),
        permission: e.toolPermission ?? 'pending',
        ...(e.toolError !== undefined ? { error: e.toolError } : {})
      }
      parts.push({ kind: 'tool', id: stepId, call, startedAt: at })
    }
  }
  if (e.sub === 'tool-end' && e.toolId) {
    next.steps = (next.steps ?? []).map(step =>
      step.id === e.toolId && step.endedAt === undefined ? { ...step, endedAt: at } : step)
    const idx = parts.findIndex(part => part.kind === 'tool' && part.id === e.toolId)
    const part = idx >= 0 ? parts[idx] : undefined
    if (part && part.kind === 'tool' && part.endedAt === undefined) {
      parts[idx] = {
        ...part,
        endedAt: at,
        call: {
          ...part.call,
          permission: e.toolPermission ?? 'allowed',
          ...(e.toolOutput !== undefined ? { output: e.toolOutput } : {}),
          ...(e.toolImages !== undefined ? { images: e.toolImages } : {}),
          ...(e.toolError !== undefined ? { error: e.toolError } : {})
        }
      }
    }
  }
  if (e.sub === 'queue') {
    next.queue = e.queue ?? []
  }
  if (e.sub === 'done') {
    next.state = e.state ?? 'completed'
    next.endedAt = at
    next.queue = []
    if (e.result) next.result = e.result
    // A failed sub-agent carries the real reason on the done event; surface it
    // at the end of the transcript instead of a bare "error".
    if (e.state === 'error' && e.text) {
      next.text = e.text
      parts.push({ kind: 'text', id: `text:${parts.length}`, text: e.text })
    }
  }
  return next as T
}

/**
 * The pane's transcript parts. Items recorded before `parts` existed (and
 * hand-built test items) fall back to the legacy fields so the pane still
 * renders prompt, reasoning, steps and the final text in a sensible order.
 */
export function subagentParts(item: SubagentOverlayItem): SubagentPart[] {
  if (item.parts && item.parts.length > 0) return item.parts
  const parts: SubagentPart[] = []
  if (item.prompt) parts.push({ kind: 'user', id: 'user:0', text: item.prompt })
  if (item.reasoning) parts.push({ kind: 'reasoning', id: 'reasoning:1', text: item.reasoning })
  for (const step of item.steps ?? []) {
    parts.push({
      kind: 'tool',
      id: step.id,
      startedAt: step.startedAt,
      endedAt: step.endedAt,
      call: {
        id: step.id,
        tool: step.name,
        input: inputFromDetail(step.name, step.detail),
        permission: step.endedAt === undefined ? 'pending' : 'allowed'
      }
    })
  }
  const text = item.text || item.result
  if (text) parts.push({ kind: 'text', id: 'text:last', text })
  return parts
}

/**
 * Rebuilds the call input from the one-line detail when an event carries no
 * `toolInput` (older events, legacy items, hand-built tests). The key is the
 * one the tool itself reads, so the chat's own summaries and running labels
 * still name the file, command or pattern.
 */
export function inputFromDetail(name: string, detail?: string): Record<string, unknown> {
  const value = detail?.trim()
  if (!value) return {}
  switch (name) {
    case 'bash': case 'bash_output': case 'kill_shell': case 'terminal': case 'cmd': case 'sh':
      return { command: value }
    case 'read': case 'write': case 'edit':
      return { file_path: value }
    case 'glob': case 'grep': case 'lsp': case 'ls': case 'dir':
      return { pattern: value }
    case 'websearch': return { query: value }
    case 'webfetch': return { url: value }
    case 'task': case 'delegate_session': case 'delegate_cli': return { description: value }
    default: return { path: value }
  }
}

/** Metadata of a stored record, for lists that do not need the transcript. */
export function subagentMeta(item: SubagentOverlayItem): SubagentMeta {
  return {
    taskId: item.taskId,
    ...(item.agentId !== undefined ? { agentId: item.agentId } : {}),
    ...(item.projectPath !== undefined ? { projectPath: item.projectPath } : {}),
    ...(item.subagentType !== undefined ? { subagentType: item.subagentType } : {}),
    ...(item.model !== undefined ? { model: item.model } : {}),
    ...(item.background !== undefined ? { background: item.background } : {}),
    ...(item.description !== undefined ? { description: item.description } : {}),
    ...(item.prompt !== undefined ? { prompt: item.prompt } : {}),
    state: item.state,
    ...(item.startedAt !== undefined ? { startedAt: item.startedAt } : {}),
    ...(item.endedAt !== undefined ? { endedAt: item.endedAt } : {}),
    tools: [...item.tools],
    ...(item.result !== undefined ? { result: item.result } : {})
  }
}
