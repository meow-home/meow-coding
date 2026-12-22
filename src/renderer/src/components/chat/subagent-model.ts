/**
 * The sub-agent model shared by the chat feed card, the tasks list and the
 * sub-agent pane. Kept free of React so the store, the pane and the pure
 * label helpers can all depend on it without a cycle.
 */

import type { ChatEvent, QueuedMessage, ToolCallData } from '@shared/types'
import { t, type TranslateFn } from '../../i18n'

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
 * so the parts list preserves what the old flattened `text` + `steps` fields
 * lost: prose, reasoning, tool calls and user steers in the order they landed.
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

export type SubagentEvent = Extract<ChatEvent, { type: 'subagent-event' }>

const DEFAULT_SUBAGENT = 'subagent'

export function subagentRoleLabel(subagentType?: string): string {
  return !subagentType || subagentType === DEFAULT_SUBAGENT ? t('Sub Agent') : subagentType
}

export function subagentChatLabel(item: { subagentType?: string; model?: string }): string {
  const role = subagentRoleLabel(item.subagentType)
  const base = !item.subagentType || item.subagentType === DEFAULT_SUBAGENT
    ? role
    : `${t('Sub Agent')} (${item.subagentType})`
  return item.model ? `${base} · ${item.model}` : base
}

export function subagentTabLabel(item: Pick<SubagentOverlayItem, 'subagentType' | 'taskId'>): string {
  return `${subagentRoleLabel(item.subagentType)} ${item.taskId.slice(0, 6)}`
}

/** The pane header title: the task description when the model gave one. */
export function subagentTitle(item: Pick<SubagentOverlayItem, 'description' | 'subagentType' | 'taskId'>): string {
  const description = item.description?.trim()
  return description && description !== '' ? description : subagentTabLabel(item)
}

/**
 * Folds one `subagent-event` into a copy of `base` (pure; the store replaces
 * items, never mutates them). Keeps the legacy `text` / `reasoning` / `steps`
 * fields for the tasks list and old callers, and appends to the ordered
 * `parts` list the pane renders as a chat transcript:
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

/** One render row of the sub-agent pane: a chat message or a tool cluster. */
export type SubagentRow =
  | { kind: 'message'; id: string; role: 'user' | 'assistant'; text: string; reasoning?: string }
  | { kind: 'cluster'; id: string; steps: SubagentClusterStep[] }

export type SubagentClusterStep =
  | { kind: 'tool'; call: ToolCallData }
  | { kind: 'thought'; id: string; text: string }

/**
 * Folds the ordered parts into the main chat feed's row model: consecutive
 * tool calls (and the reasoning between them) become one cluster with
 * `thought` steps, reasoning directly before prose joins that assistant
 * message (as FeedMessage's Thought note), and reasoning that never meets a
 * tool or prose stays a reasoning-only assistant message — the same rules
 * ChatPanel's `clusterToolRows` applies to the main transcript.
 */
export function subagentRows(parts: SubagentPart[]): SubagentRow[] {
  const rows: SubagentRow[] = []
  let cluster: Extract<SubagentRow, { kind: 'cluster' }> | null = null
  let thoughts: Array<{ id: string; text: string }> = []
  const joinThoughts = () => thoughts.map(t => t.text).join('\n\n')
  const flushCluster = () => {
    if (!cluster) return
    rows.push(cluster)
    cluster = null
  }
  const flushThoughts = () => {
    if (thoughts.length === 0) return
    rows.push({
      kind: 'message',
      id: thoughts[0].id,
      role: 'assistant',
      text: '',
      reasoning: joinThoughts()
    })
    thoughts = []
  }
  for (const part of parts) {
    if (part.kind === 'tool') {
      const steps: SubagentClusterStep[] = [
        ...thoughts.map(t => ({ kind: 'thought' as const, id: t.id, text: t.text })),
        { kind: 'tool' as const, call: part.call }
      ]
      thoughts = []
      if (cluster) cluster.steps.push(...steps)
      else cluster = { kind: 'cluster', id: part.id, steps }
      continue
    }
    if (part.kind === 'reasoning') {
      thoughts.push({ id: part.id, text: part.text })
      continue
    }
    if (part.kind === 'text') {
      flushCluster()
      const reasoning = joinThoughts()
      thoughts = []
      rows.push({
        kind: 'message',
        id: part.id,
        role: 'assistant',
        text: part.text,
        ...(reasoning ? { reasoning } : {})
      })
      continue
    }
    flushCluster()
    flushThoughts()
    rows.push({ kind: 'message', id: part.id, role: 'user', text: part.text })
  }
  flushCluster()
  flushThoughts()
  return rows
}

/** A run time the way the tasks list reads it: `3m 26s` (or `1h 4m`). */
export function formatDuration(ms: number, t: TranslateFn): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return t('{h}h {m}m', { h, m })
  return m > 0 ? t('{m}m {s}s', { m, s }) : t('{s}s', { s })
}

/** Elapsed run time in `m:ss` (or `h:mm:ss` past an hour). */
export function formatSubagentElapsed(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}
