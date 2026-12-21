// Matching and line-ending rules ported from opencode v2 (MIT), packages/core/src/tool/plugin/edit.ts.

export interface TextMatch {
  start: number
  end: number
}

export interface TextEdit {
  matches: TextMatch[]
  /** The replacement for one match, with the line endings of the region it replaces. */
  replacement(match: TextMatch): string
}

const CRLF = '\r\n'
const HINT_LINES = 12
const HINT_LINE_CHARS = 200

// One-to-one on purpose: offsets into the folded text are offsets into the original.
function fold(value: string): string {
  return value
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[‐‑‒–—―−]/g, '-')
    .replace(/[\u00A0\u2002-\u200A\u202F\u205F\u3000]/g, ' ')
}

function occurrences(content: string, search: string): TextMatch[] {
  const out: TextMatch[] = []
  let at = content.indexOf(search)
  while (at !== -1) {
    out.push({ start: at, end: at + search.length })
    at = content.indexOf(search, at + search.length)
  }
  return out
}

// Whole lines, compared without trailing whitespace.
function lineOccurrences(content: string, search: string): TextMatch[] {
  const trailingNewline = search.endsWith('\n')
  const expected = search.split('\n')
  if (trailingNewline) expected.pop()
  const wanted = expected.map(line => fold(line.trimEnd()))
  if (wanted.every(line => line === '')) return []
  const texts = content.split('\n')
  const keys = texts.map(line => fold(line.trimEnd()))
  const starts: number[] = []
  let offset = 0
  for (const text of texts) {
    starts.push(offset)
    offset += text.length + 1
  }
  const out: TextMatch[] = []
  for (let i = 0; i + wanted.length <= keys.length; i++) {
    if (!wanted.every((line, k) => keys[i + k] === line)) continue
    const last = i + wanted.length - 1
    const lastHasNewline = last < texts.length - 1
    if (trailingNewline && !lastHasNewline) continue
    out.push({ start: starts[i], end: starts[last] + texts[last].length + (trailingNewline ? 1 : 0) })
    i = last
  }
  return out
}

function lineEnding(text: string, fallback: string): string {
  if (!text.includes(CRLF)) return text.includes('\n') ? '\n' : fallback
  const crlf = text.split(CRLF).length - 1
  const lf = text.split('\n').length - 1 - crlf
  if (crlf === lf) return fallback
  return crlf > lf ? CRLF : '\n'
}

/**
 * For each line of `after`, the `before` line it keeps (longest common subsequence) or takes the
 * place of; undefined for a line with no counterpart.
 */
function alignLines(before: string[], after: string[]): Array<number | undefined> {
  const width = after.length + 1
  const table = new Uint32Array((before.length + 1) * width)
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      table[i * width + j] = before[i] === after[j]
        ? table[(i + 1) * width + j + 1] + 1
        : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
    }
  }
  const result: Array<number | undefined> = new Array(after.length).fill(undefined)
  let removed: number[] = []
  let added: number[] = []
  const flush = (): void => {
    added.forEach((j, k) => { result[j] = removed[k] })
    removed = []
    added = []
  }
  let i = 0
  let j = 0
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      flush()
      result[j++] = i++
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) removed.push(i++)
    else added.push(j++)
  }
  while (i < before.length) removed.push(i++)
  while (j < after.length) added.push(j++)
  flush()
  return result
}

// Unchanged lines inside a match keep their own ending even in a mixed-ending file.
function withRegionEndings(region: string, replacement: string, fallback: string): string {
  if (!replacement.includes('\n')) return replacement
  const endings = region.match(/\r?\n/g) ?? []
  if (endings.every(e => e === fallback)) return replacement.replaceAll('\n', fallback)
  const key = (line: string): string => fold(line.trimEnd())
  const after = replacement.split('\n')
  const source = alignLines(region.split(/\r?\n/).map(key), after.map(key))
  return after
    .map((line, i) => {
      if (i === after.length - 1) return line
      const from = source[i]
      return line + ((from === undefined ? undefined : endings[from]) ?? fallback)
    })
    .join('')
}

/**
 * Finds `oldText` in `source` and prepares the replacement. Matching runs on an LF view, exact
 * first, then with typographic characters folded, then by lines without trailing whitespace.
 */
export function planTextEdit(source: string, oldText: string, newText: string): TextEdit {
  const view = source.replaceAll(CRLF, '\n')
  const search = oldText.replaceAll(CRLF, '\n')
  const replacement = newText.replaceAll(CRLF, '\n')
  if (!search) return { matches: [], replacement: () => replacement }
  let found = occurrences(view, search)
  if (found.length === 0) found = occurrences(fold(view), fold(search))
  if (found.length === 0) found = lineOccurrences(view, search)
  if (view.length === source.length) return { matches: found, replacement: () => replacement }

  // Offsets of the removed `\r`s in the view: a view offset maps back by the ones before it.
  const removed: number[] = []
  for (const m of source.matchAll(/\r\n/g)) removed.push(m.index - removed.length)
  const toSource = (offset: number): number => {
    let low = 0
    let high = removed.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (removed[middle] < offset) low = middle + 1
      else high = middle
    }
    return offset + low
  }
  const fileEnding = lineEnding(source, '\n')
  return {
    matches: found.map(m => ({ start: toSource(m.start), end: toSource(m.end) })),
    replacement: match => {
      const region = source.slice(match.start, match.end)
      return withRegionEndings(region, replacement, lineEnding(region, fileEnding))
    }
  }
}

export function applyTextEdit(source: string, edit: TextEdit): string {
  let out = ''
  let at = 0
  for (const match of edit.matches) {
    out += source.slice(at, match.start) + edit.replacement(match)
    at = match.end
  }
  return out + source.slice(at)
}

/**
 * What to tell the model about a miss so the next attempt can succeed without re-reading: the new
 * text is already there, or the lines closest to the old text. Lines vote for where the old text
 * starts; at least half of them must agree.
 */
export function missHint(source: string, oldText: string, newText: string): string {
  const view = source.replaceAll(CRLF, '\n')
  const replacement = newText.replaceAll(CRLF, '\n')
  if (replacement.trim().length >= 20 && fold(view).includes(fold(replacement))) {
    return 'new_string is already in the file, so this edit may already be applied.'
  }
  const key = (line: string): string => fold(line).replace(/\s+/g, ' ').trim()
  const distinct = (value: string): boolean => /[\p{L}\p{N}]/u.test(value)
  const lines = view.split('\n')
  const lineKeys = lines.map(key)
  const search = oldText.replaceAll(CRLF, '\n').split('\n').map(key)
  const positions = new Map<string, number[]>()
  lineKeys.forEach((value, i) => {
    if (!distinct(value)) return
    const at = positions.get(value)
    if (at) at.push(i)
    else positions.set(value, [i])
  })
  const votes = new Map<number, number>()
  let wanted = 0
  search.forEach((value, offset) => {
    if (!distinct(value)) return
    wanted++
    for (const i of positions.get(value) ?? []) votes.set(i - offset, (votes.get(i - offset) ?? 0) + 1)
  })
  let start = 0
  let count = 0
  for (const [at, n] of votes) if (n > count) { start = at; count = n }
  if (count === 0 || count * 2 < wanted) return ''
  const matched = search.flatMap((value, offset) =>
    value !== '' && lineKeys[start + offset] === value ? [start + offset] : [])
  const from = matched[0]
  const to = Math.min(matched[matched.length - 1] + 1, from + HINT_LINES)
  const shown = lines.slice(from, to).map((line, i) =>
    `${from + i + 1}: ${line.length > HINT_LINE_CHARS ? `${line.slice(0, HINT_LINE_CHARS)}…` : line}`)
  return ['The closest lines in the file (line numbers are not part of the text):', ...shown].join('\n')
}
