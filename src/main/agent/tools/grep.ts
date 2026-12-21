import { statSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import type { ToolDefinition, ToolRunResult } from './types'
import { resolveCwd } from './bash'
import { SEARCH_MAX_RESULTS, searchProjectDetailed } from '../../project-search'
import type { ProjectSearchResult } from '../../project-search'

// Without this an early stop reads as "there is nothing else", or worse as "(no matches)".
function incompleteNote(result: ProjectSearchResult): string {
  switch (result.incomplete) {
    case 'results': return `\n(first ${SEARCH_MAX_RESULTS} matches only; narrow the pattern, path or include to see the rest)`
    case 'files':
    case 'time':
      return `\n(search stopped after ${result.scannedFiles} files; not every file was searched, narrow path or include)`
    default: return ''
  }
}

export const grepTool: ToolDefinition = {
  name: 'grep',
  concurrencySafe: true,
  description:
    'Search file contents with a regular expression and return matching file:line entries. Files git ignores are ' +
    'skipped; to search an ignored directory, pass it as path.',
  schema: z.object({
    pattern: z.string().describe('Regular expression to search for.'),
    path: z.string().optional().describe('Directory or file to search (default: project root).'),
    include: z.array(z.string()).optional().describe('Glob patterns for files to include, e.g. ["*.ts"].')
  }),
  async run(input, ctx): Promise<ToolRunResult> {
    const { pattern, path: searchPath, include } = input as unknown as {
      pattern: string
      path?: string
      include?: string[]
    }
    const target = resolveCwd(ctx.cwd, searchPath ?? '.')
    const st = statSync(target, { throwIfNoEntry: false })
    if (!st) return { error: `grep: path not found: ${searchPath ?? ctx.cwd}` }
    let result: ProjectSearchResult
    try {
      result = st.isFile()
        ? await searchProjectDetailed(path.dirname(target), pattern, { files: [path.basename(target)] })
        : await searchProjectDetailed(target, pattern, { include })
    } catch {
      return { error: `grep: invalid regex: ${pattern}` }
    }
    const lines = result.hits.map(h => `${h.path}:${h.line}: ${h.text}`).join('\n')
    return { output: (lines || '(no matches)') + incompleteNote(result) }
  }
}
