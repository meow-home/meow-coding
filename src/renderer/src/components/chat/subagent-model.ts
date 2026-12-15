/**
 * The sub-agent model shared by the chat feed card, the tasks list and the
 * sub-agent pane. Kept free of React so the store, the pane and the pure
 * label helpers can all depend on it without a cycle.
 */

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
  /** Full task prompt, shown as the first card of the sub-agent pane. */
  prompt?: string
  state: SubagentState
  startedAt?: number
  endedAt?: number
  tools: string[]
  steps?: SubagentStep[]
  text?: string
  reasoning?: string
  result?: string
}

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
