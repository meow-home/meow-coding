import { useSyncExternalStore } from 'react'
import type { SubagentMeta, SubagentOverlayItem } from './subagent-model'

/**
 * Live sub-agent registry of the window. Chat events feed it live and the
 * persisted rows of a session (main stores every sub-agent feed) seed it on
 * mount, so the feed card, the tasks list and the sub-agent pane all read one
 * place — the pane used to be a snapshot taken when it was opened, and a
 * remount used to lose the transcript.
 *
 * Writes replace the item object (never mutate it), which keeps the snapshot
 * returned to `useSyncExternalStore` referentially stable between changes.
 */

const byTask = new Map<string, SubagentOverlayItem>()
const listeners = new Set<() => void>()
const perAgent = new Map<string, SubagentOverlayItem[]>()
// Tasks whose full feed has been read from main (or is being read); a pane
// opened on a history row fetches it once instead of on every render.
const loadedTranscripts = new Set<string>()
const loadingTranscripts = new Set<string>()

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

/** Records that a task's feed came from main, so the pane stops fetching it. */
export function markSubagentLoaded(taskId: string): void {
  loadedTranscripts.add(taskId)
  loadingTranscripts.delete(taskId)
}

/** True once per task: the pane owns the one fetch of its stored feed. */
export function claimSubagentLoad(taskId: string): boolean {
  if (loadedTranscripts.has(taskId) || loadingTranscripts.has(taskId)) return false
  loadingTranscripts.add(taskId)
  return true
}

/** A failed read lets a later mount try again. */
export function releaseSubagentLoad(taskId: string): void {
  loadingTranscripts.delete(taskId)
}

export function isSubagentLoaded(taskId: string): boolean {
  return loadedTranscripts.has(taskId)
}

/**
 * Seeds the registry with the stored rows of one session (its title, state and
 * times), so a sub-agent's card and tab still read as themselves after a
 * restart. Live items always win; a history row carries no transcript until
 * its pane asks main for it.
 */
export function hydrateSubagents(agentId: string, rows: SubagentMeta[]): void {
  let changed = false
  for (const row of rows) {
    if (byTask.has(row.taskId)) continue
    byTask.set(row.taskId, { ...row, agentId, tools: row.tools ?? [], parts: [] })
    changed = true
  }
  if (changed) notify()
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
    loadedTranscripts.delete(taskId)
    loadingTranscripts.delete(taskId)
    changed = true
  }
  if (changed) notify()
}

/** Test hook: drop every record (the window registry lives as long as the app). */
export function resetSubagents(): void {
  byTask.clear()
  loadedTranscripts.clear()
  loadingTranscripts.clear()
  notify()
}
