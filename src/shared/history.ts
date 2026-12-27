import type { ChatTranscriptItem } from './types'

/** Text of the user message the agent core puts in front of a compaction summary. */
export const COMPACTION_MARKER = 'What did we do so far?'

/**
 * True for the pair a compaction writes: the marker and the summary after it. Both carry the same
 * timestamp, which tells them apart from a user who types the marker's text.
 */
export function isCompactionPair(a: ChatTranscriptItem | undefined, b: ChatTranscriptItem | undefined): boolean {
  return a?.kind === 'message' && a.message.role === 'user' && a.message.text === COMPACTION_MARKER &&
    b?.kind === 'message' && b.message.role === 'assistant' && b.message.createdAt === a.message.createdAt
}

/** Stable id of a transcript item, whatever its kind. */
export function itemId(item: ChatTranscriptItem): string {
  if (item.kind === 'message') return item.message.id
  if (item.kind === 'tool') return item.tool.id
  return item.error.id
}

/**
 * The live items to archive when `next` replaces them: everything not archived yet, up to the last
 * item that `next` no longer holds as it was. The history the user reads is the archive, then the
 * live items it does not hold, so the request of a turn compacted halfway keeps its place.
 */
export function itemsToArchive(archived: ReadonlySet<string>, items: ChatTranscriptItem[], next: ChatTranscriptItem[]): ChatTranscriptItem[] {
  const fresh = items.filter(it => !archived.has(itemId(it)))
  const kept = new Map(next.map(it => [itemId(it), it]))
  let end = fresh.length
  while (end > 0) {
    const item = fresh[end - 1]
    const same = kept.get(itemId(item))
    if (!same || (item.kind === 'tool' && same.kind === 'tool' && item.tool.output !== same.tool.output)) break
    end--
  }
  return fresh.slice(0, end)
}
