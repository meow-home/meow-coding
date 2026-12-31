import { useSyncExternalStore } from 'react'

export type LayoutTier = 'wide' | 'compact' | 'narrow' | 'small'

/** Window-width breakpoints derived from the content: the 468px chat lane, the 320px pane minimum
 *  and the 268px sidebar. Below `wide` the sidebar is hidden; below `compact` the pane is an overlay. */
export const LAYOUT_WIDE_MIN = 1200
export const LAYOUT_COMPACT_MIN = 900
export const LAYOUT_NARROW_MIN = 640

export function layoutTierForWidth(width: number): LayoutTier {
  if (width >= LAYOUT_WIDE_MIN) return 'wide'
  if (width >= LAYOUT_COMPACT_MIN) return 'compact'
  if (width >= LAYOUT_NARROW_MIN) return 'narrow'
  return 'small'
}

function subscribeResize(onChange: () => void): () => void {
  window.addEventListener('resize', onChange)
  return () => window.removeEventListener('resize', onChange)
}

/** The layout tier for the current window width. Also mirrors it onto `<html data-tier>` so
 *  portalled surfaces (dialogs, menus) can follow the same rules. */
export function useLayoutTier(): LayoutTier {
  return useSyncExternalStore(
    subscribeResize,
    () => layoutTierForWidth(window.innerWidth)
  )
}
