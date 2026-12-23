/**
 * The sub-agent labels, row model and formatting the chat feed card, the tasks
 * list and the sub-agent pane share. The record itself and its event fold live
 * in `@shared/subagent` (main folds the same events to persist them); this
 * module keeps the parts that need the i18n dictionary and React-free helpers
 * specific to the renderer.
 */

import type { QueuedMessage, ToolCallData } from '@shared/types'
import { t, type TranslateFn } from '../../i18n'

export type {
  SubagentEvent, SubagentMeta, SubagentOverlayItem, SubagentPart, SubagentState, SubagentStep
} from '@shared/subagent'
export {
  foldSubagentEvent, inputFromDetail, subagentMeta, subagentParts
} from '@shared/subagent'

import type { SubagentOverlayItem, SubagentPart } from '@shared/subagent'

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
