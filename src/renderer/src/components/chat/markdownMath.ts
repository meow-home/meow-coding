/**
 * `marked-katex-extension` (non-standard mode) turns ANY `$…$` pair into math — so a
 * sentence that quotes two prices ("$10 … $10") renders as an italic KaTeX formula
 * with the words jammed together. Chat prose is mostly money, not LaTeX, so a lone
 * `$` is escaped here and only `$$…$$` still reaches KaTeX. Code (fenced blocks and
 * inline spans) is copied through untouched, and an already escaped `\$` is left alone.
 */
export function escapeSingleDollars(markdown: string): string {
  const lines = markdown.split('\n')
  let fence: string | null = null
  const out: string[] = []
  for (const line of lines) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)
    if (fence) {
      // Any fence line closes the block: the marker length is not worth tracking,
      // and a mis-detected close only costs one escaped line of prose.
      if (marker) fence = null
      out.push(line)
      continue
    }
    if (marker) {
      fence = marker[1]
      out.push(line)
      continue
    }
    out.push(escapeInline(line))
  }
  return out.join('\n')
}

function escapeInline(line: string): string {
  let out = ''
  let i = 0
  while (i < line.length) {
    const ch = line[i]
    if (ch === '\\') {
      out += line.slice(i, i + 2)
      i += 2
      continue
    }
    if (ch === '`') {
      const run = /^`+/.exec(line.slice(i))![0]
      const close = line.indexOf(run, i + run.length)
      if (close === -1) {
        out += run
        i += run.length
        continue
      }
      out += line.slice(i, close + run.length)
      i = close + run.length
      continue
    }
    if (ch === '$') {
      const run = /^\$+/.exec(line.slice(i))![0]
      out += run.length === 1 ? '\\$' : run
      i += run.length
      continue
    }
    out += ch
    i += 1
  }
  return out
}
