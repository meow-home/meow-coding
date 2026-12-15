import type { ReactNode } from 'react'
import { t, useT } from './index'

/**
 * Rich-text interpolation: the template is translated as ONE sentence (so word
 * order can change per language) and its `{placeholders}` are replaced by React
 * nodes — `<strong>`, `<code>`, a link — instead of strings.
 *
 * Keeps a sentence from being split into translated fragments around markup,
 * which reads badly in languages whose word order differs from English.
 */
export function richParts(template: string, nodes: Record<string, ReactNode>): ReactNode[] {
  const parts: ReactNode[] = []
  let last = 0
  for (const match of template.matchAll(/\{(\w+)\}/g)) {
    const index = match.index ?? 0
    if (index > last) parts.push(template.slice(last, index))
    const node = nodes[match[1]]
    parts.push(node === undefined ? match[0] : node)
    last = index + match[0].length
  }
  if (last < template.length) parts.push(template.slice(last))
  return parts
}

/**
 * `const rich = useRichT()` then `rich('Click {action} below.', { action: <strong>…</strong> })`.
 * Subscribes to the language store, so the sentence re-renders on a switch.
 */
export function useRichT(): (key: string, nodes: Record<string, ReactNode>) => ReactNode[] {
  useT()
  return (key, nodes) => richParts(t(key), nodes)
}
