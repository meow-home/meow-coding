import { useSyncExternalStore } from 'react'
import type { SubagentOverlayItem } from './subagent-model'

/**
 * Live sub-agent registry of the window. Chat events are the only source (a
 * sub-agent is never persisted in the transcript), so this module is the one
 * place the feed card, the tasks list and the sub-agent pane read from — the
 * pane used to be a snapshot taken when it was opened and never updated.
 *
 * Writes replace the item object (never mutate it), which keeps the snapshot
 * returned to `useSyncExternalStore` referentially stable between changes.
 */

const byTask = new Map<string, SubagentOverlayItem>()
const listeners = new Set<() => void>()
const perAgent = new Map<string, SubagentOverlayItem[]>()

function notify(): void {
  perAgent.clear()
  for (const listener of listeners) listener()
}

// A streaming sub-agent reports a text delta per token; notifying every
// subscriber (feed card, tab strip, Tasks list, pane) per token would bypass
// the chat's rAF batching and re-render the whole pane at token rate. The map
// is updated immediately — only the notification is coalesced to one frame.
let pending: number | null = null
function scheduleNotify(): void {
  if (pending !== null) return
  if (typeof requestAnimationFrame === 'function') {
    pending = requestAnimationFrame(() => { pending = null; notify() })
    return
  }
  pending = setTimeout(() => { pending = null; notify() }, 0) as unknown as number
}

export function upsertSubagent(item: SubagentOverlayItem): void {
  byTask.set(item.taskId, item)
  scheduleNotify()
}

export function getSubagent(taskId: string): SubagentOverlayItem | undefined {
  return byTask.get(taskId)
}

export function listSubagents(agentId: string): SubagentOverlayItem[] {
  const cached = perAgent.get(agentId)
  if (cached) return cached
  const list: SubagentOverlayItem[] = []
  for (const item of byTask.values()) if (item.agentId === agentId) list.push(item)
  list.sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0))
  perAgent.set(agentId, list)
  return list
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useSubagent(taskId: string): SubagentOverlayItem | undefined {
  return useSyncExternalStore(subscribe, () => byTask.get(taskId))
}

const EMPTY: SubagentOverlayItem[] = []

export function useSubagents(agentId: string | null): SubagentOverlayItem[] {
  return useSyncExternalStore(
    subscribe,
    () => (agentId ? listSubagents(agentId) : EMPTY)
  )
}

/** Drops every sub-agent of one session (its feed was reset to another session). */
export function clearSubagents(agentId: string): void {
  let changed = false
  for (const [taskId, item] of byTask) {
    if (item.agentId !== agentId) continue
    byTask.delete(taskId)
    changed = true
  }
  if (changed) notify()
}

/** Test hook: drop every record (the window registry lives as long as the app). */
export function resetSubagents(): void {
  byTask.clear()
  notify()
}
