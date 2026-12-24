import type { ToolCallData } from '../../shared/types'
import type { TranscriptItem } from './message'

/**
 * Dropping an image changes the prompt from that point on, so the provider's
 * cache is lost once. Pruning many at a time keeps that rare: at 20 live images
 * all but the newest 5 go, and 15 more must arrive before the next prune.
 */
export const MAX_LIVE_IMAGES = 20
export const KEEP_IMAGES = 5

/** Ids of the tool calls whose images should no longer be sent. */
export function imagesToDrop(items: readonly TranscriptItem[]): string[] {
  const live = items.flatMap(item => {
    const count = item.kind === 'tool' ? (item.tool.images ?? []).filter(image => !image.dropped).length : 0
    return item.kind === 'tool' && count > 0 ? [{ id: item.tool.id, count }] : []
  })
  if (live.reduce((sum, call) => sum + call.count, 0) < MAX_LIVE_IMAGES) return []
  let first = live.length
  for (let kept = 0; first > 0 && kept < KEEP_IMAGES;) kept += live[--first].count
  return live.slice(0, first).map(call => call.id)
}

export function withImagesDropped(tool: ToolCallData): ToolCallData {
  return tool.images ? { ...tool, images: tool.images.map(image => ({ ...image, dropped: true })) } : tool
}
