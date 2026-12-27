import type { ChatTranscriptItem } from '@shared/types'
import { isCompactionPair } from '@shared/history'

export interface CompactionFeedItem { kind: 'compaction'; id: string; running?: boolean; failed?: boolean; summary?: string }

/** Maps a transcript page to feed rows; a compaction's marker and summary become one divider row. */
export function foldCompactions<T>(items: ChatTranscriptItem[], toRow: (item: ChatTranscriptItem) => T): Array<T | CompactionFeedItem> {
  const rows: Array<T | CompactionFeedItem> = []
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    const next = items[i + 1]
    if (isCompactionPair(item, next) && item.kind === 'message' && next.kind === 'message') {
      rows.push({ kind: 'compaction', id: item.message.id, summary: next.message.text })
      i++
    } else rows.push(toRow(item))
  }
  return rows
}
