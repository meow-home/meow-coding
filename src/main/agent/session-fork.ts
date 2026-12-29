import type { ChatTranscriptItem, TodoItem } from '../../shared/types'
import { COMPACTION_MARKER, isCompactionPair } from '../../shared/history'

export interface ForkedHistory {
  /** Shown in the chat only: what compaction had taken out of the prompt. */
  archived: ChatTranscriptItem[]
  /** What the model reads. */
  live: ChatTranscriptItem[]
  /** The todo list as of the fork point; absent when the whole session was copied. */
  todos?: TodoItem[]
}

/**
 * The part of a session a fork starts with: everything, or up to and including one message.
 * The history the user reads is the archive, then the live items it does not hold.
 * Null when the message is not in it.
 */
export function forkHistory(
  archived: ChatTranscriptItem[],
  live: ChatTranscriptItem[],
  throughMessageId?: string
): ForkedHistory | null {
  if (throughMessageId === undefined) return { archived, live: dropUnfinishedStep(live) }

  const isTarget = (item: ChatTranscriptItem): boolean => item.kind === 'message' && item.message.id === throughMessageId
  const inArchive = archived.findIndex(isTarget)
  if (inArchive >= 0) {
    const shown = archived.slice(0, inArchive + 1)
    return { ...splitAtCompaction(shown), todos: todosIn(shown) }
  }
  const inLive = live.findIndex(isTarget)
  if (inLive < 0) return null
  const kept = live.slice(0, inLive + 1)
  return { archived, live: kept, todos: todosIn([...archived, ...kept]) }
}

/**
 * Rebuilds the prompt as it was at a point that a later compaction archived: the last summary
 * before that point and what followed it, or everything when there was none.
 */
function splitAtCompaction(shown: ChatTranscriptItem[]): { archived: ChatTranscriptItem[]; live: ChatTranscriptItem[] } {
  let pair = shown.length - 2
  while (pair >= 0 && !isCompactionPair(shown[pair], shown[pair + 1])) pair--
  if (pair < 0) return { archived: [], live: shown }
  const before = shown.slice(0, pair)
  const after = shown.slice(pair + 2)
  // A turn compacted halfway keeps its request in the prompt, but the chat shows it before the summary.
  const next = after.find(item => item.kind !== 'error')
  const midTurn = next !== undefined && !(next.kind === 'message' && next.message.role === 'user')
  const request = midTurn ? [...before].reverse().find(isRequest) : undefined
  return { archived: before, live: [...shown.slice(pair, pair + 2), ...(request ? [request] : []), ...after] }
}

function isRequest(item: ChatTranscriptItem): boolean {
  return item.kind === 'message' && item.message.role === 'user' && item.message.text !== COMPACTION_MARKER
}

/**
 * A running step stores its message before its tool results. With no text and no result yet it
 * would be an empty assistant message, which providers reject.
 */
function dropUnfinishedStep(items: ChatTranscriptItem[]): ChatTranscriptItem[] {
  const last = items[items.length - 1]
  const empty = last?.kind === 'message' && last.message.role === 'assistant' && last.message.text.trim() === ''
  return empty ? items.slice(0, -1) : items.slice()
}

function todosIn(items: ChatTranscriptItem[]): TodoItem[] {
  const call = [...items].reverse().find(item => item.kind === 'tool' && item.tool.tool === 'todowrite' && !item.tool.error)
  const todos = call?.kind === 'tool' ? call.tool.input.todos : undefined
  if (!Array.isArray(todos)) return []
  // The tool clears a finished list.
  const list = todos as TodoItem[]
  return list.every(todo => todo.status === 'completed' || todo.status === 'cancelled') ? [] : list
}

const FORK_SUFFIX = / \(fork(?: \d+)?\)$/

/** `Name (fork)`, then `Name (fork 2)`, … — the first one no other session has. */
export function forkName(name: string, taken: readonly string[]): string {
  const base = name.replace(FORK_SUFFIX, '')
  const used = new Set(taken)
  let candidate = `${base} (fork)`
  for (let n = 2; used.has(candidate); n++) candidate = `${base} (fork ${n})`
  return candidate
}
