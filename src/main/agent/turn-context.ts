import type { ChatMessage, ChatTranscriptItem } from '../../shared/types'

const SECTION_ORDER = ['environment', 'git', 'memory', 'browser']

function orderedKeys(...states: Record<string, string>[]): string[] {
  const present = new Set(states.flatMap(state => Object.keys(state)))
  const known = SECTION_ORDER.filter(key => present.has(key))
  const extra = [...present].filter(key => !SECTION_ORDER.includes(key))
  return [...known, ...extra]
}

// Full baseline for a turn, in one <system-reminder> block. Sections are
// separated by a blank line: the memory index and browser block are multi-line.
export function renderContext(state: Record<string, string>): string {
  const sections = orderedKeys(state)
    .map(key => state[key])
    .filter((text): text is string => Boolean(text))
  if (sections.length === 0) return ''
  return `<system-reminder>\n${sections.join('\n\n')}\n</system-reminder>`
}

// Only what changed since `prev`: changed or added sections in full, removed
// sections as a one-line notice. Null when the two states are equal.
export function renderContextUpdate(prev: Record<string, string>, next: Record<string, string>): string | null {
  const lines: string[] = []
  for (const key of orderedKeys(prev, next)) {
    const before = prev[key] ?? ''
    const after = next[key] ?? ''
    if (before === after) continue
    lines.push(after || `No longer applies: ${key}`)
  }
  if (lines.length === 0) return null
  return `<system-reminder>\nContext update (replaces the earlier values):\n${lines.join('\n\n')}\n</system-reminder>`
}

export function lastContextState(items: ChatTranscriptItem[]): Record<string, string> | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]
    if (item.kind !== 'message') continue
    if (item.message.context) return item.message.context.state
  }
  return undefined
}

// After compaction or truncation rewrites the transcript, the stored contexts
// no longer line up with it: strip them all and re-attach the full baseline for
// the newest known state to the first user message (the compaction marker, or
// the first kept request). Pass `state` when the items no longer hold it (the
// newest state may have lived in a message the replacement dropped).
export function rebaseContext(
  items: ChatTranscriptItem[],
  state: Record<string, string> | undefined = lastContextState(items)
): ChatTranscriptItem[] {
  if (!state) return items
  const target = items.findIndex(item => item.kind === 'message' && item.message.role === 'user')
  if (target < 0) return items
  const note = renderContext(state)
  return items.map((item, index) => {
    if (item.kind !== 'message') return item
    if (index === target) {
      return { ...item, message: { ...item.message, context: { note, state: { ...state } } } }
    }
    if (!item.message.context) return item
    const message: ChatMessage = { ...item.message }
    delete message.context
    return { ...item, message }
  })
}
