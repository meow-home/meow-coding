/**
 * The sub-agent model shared by the chat feed card, the tasks list and the
 * sub-agent pane. Kept free of React so the store, the pane and the pure
 * label helpers can all depend on it without a cycle.
 */

import type { ChatEvent, QueuedMessage } from '@shared/types'
import { t, type TranslateFn } from '../../i18n'
import { baseName } from './toolSummary'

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
  | { kind: 'tool'; id: string; name: string; detail?: string; startedAt: number; endedAt?: number }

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
      parts.push({ kind: 'tool', id: stepId, name: e.tool, detail: e.toolDetail, startedAt: at })
    }
  }
  if (e.sub === 'tool-end' && e.toolId) {
    next.steps = (next.steps ?? []).map(step =>
      step.id === e.toolId && step.endedAt === undefined ? { ...step, endedAt: at } : step)
    const idx = parts.findIndex(part => part.kind === 'tool' && part.id === e.toolId)
    const part = idx >= 0 ? parts[idx] : undefined
    if (part && part.kind === 'tool' && part.endedAt === undefined) parts[idx] = { ...part, endedAt: at }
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
    parts.push({ kind: 'tool', id: step.id, name: step.name, detail: step.detail, startedAt: step.startedAt, endedAt: step.endedAt })
  }
  const text = item.text || item.result
  if (text) parts.push({ kind: 'text', id: 'text:last', text })
  return parts
}

type SubagentToolKind = 'read' | 'edit' | 'command' | 'search' | 'subagent' | 'other'

function toolKind(name: string): SubagentToolKind {
  switch (name) {
    case 'read': return 'read'
    case 'edit': case 'write': case 'apply-patch': return 'edit'
    case 'bash': case 'bash_output': case 'kill_shell': case 'terminal': case 'cmd': case 'sh': return 'command'
    case 'grep': case 'glob': case 'lsp': case 'ls': case 'dir': return 'search'
    case 'task': case 'delegate_session': case 'delegate_cli': return 'subagent'
    default: return 'other'
  }
}

/**
 * One-line, chat-style summary of a finished run of sub-agent steps
 * ("Read 2 files, ran a command"). The sub-agent events carry no tool inputs,
 * so files are counted rather than named like the main chat's summary.
 */
export function summarizeSubagentTools(steps: Array<{ name: string }>): string {
  const order: SubagentToolKind[] = []
  const byKind = new Map<SubagentToolKind, Array<{ name: string }>>()
  for (const step of steps) {
    const kind = toolKind(step.name)
    const list = byKind.get(kind)
    if (list) list.push(step)
    else { byKind.set(kind, [step]); order.push(kind) }
  }
  const parts = order.map(kind => {
    const list = byKind.get(kind) ?? []
    const n = list.length
    switch (kind) {
      case 'read': return t(n === 1 ? 'read {n} file' : 'read {n} files', { n })
      case 'edit': return t(n === 1 ? 'edited {n} file' : 'edited {n} files', { n })
      case 'command': return t(n === 1 ? 'ran a command' : 'ran {n} commands', { n })
      case 'search': return t(n === 1 ? 'searched the code' : 'ran {n} searches', { n })
      case 'subagent': return t(n === 1 ? 'ran a sub-agent' : 'ran {n} sub-agents', { n })
      default: {
        const names = [...new Set(list.map(step => step.name))]
        if (names.length === 1) return t('used {name}', { name: names[0] })
        return t('used {n} other tools', { n: names.length })
      }
    }
  })
  const text = parts.join(', ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** Present-progressive label for the sub-agent step running right now. */
export function describeRunningSubagentStep(step: { name: string; detail?: string }): string {
  const detail = step.detail?.trim()
  switch (toolKind(step.name)) {
    case 'read': return detail ? t('Reading {name}', { name: baseName(detail) }) : t('Reading')
    case 'edit': return detail ? t('Editing {name}', { name: baseName(detail) }) : t('Editing')
    case 'command': return detail ? t('Running {command}', { command: detail }) : t('Running a command')
    case 'search': return detail ? t('Searching for {pattern}', { pattern: detail }) : t('Searching the code')
    case 'subagent': return t('Running a sub-agent')
    default: return t('Running {tool}', { tool: step.name })
  }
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
