import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import type { ToolDefinition, ToolRunResult } from './types'
import { resolveCwd } from './bash'
import { snapshotFile } from './snapshot-util'
import { recordArtifact } from './artifact'
import { applyTextEdit, missHint, planTextEdit } from './text-match'

export const editTool: ToolDefinition = {
  name: 'edit',
  description:
    'Replace old_string with new_string inside a file. Copy old_string exactly from the file, indentation included; ' +
    'it must match exactly once unless replace_all is true.',
  schema: z.object({
    file_path: z.string().describe('Absolute path or path relative to the project root.'),
    old_string: z.string().describe('The exact text to find and replace.'),
    new_string: z.string().describe('The replacement text.'),
    replace_all: z.boolean().optional().describe('Replace every occurrence of old_string (default false).')
  }),
  async run(input, ctx): Promise<ToolRunResult> {
    const { file_path, old_string, new_string, replace_all } = input as unknown as {
      file_path: string
      old_string: string
      new_string: string
      replace_all?: boolean
    }
    const full = resolveCwd(ctx.cwd, file_path)
    if (!existsSync(full)) return { error: `edit: file not found: ${file_path}` }
    const content = readFileSync(full, 'utf-8')
    if (!old_string) return { error: 'edit: old_string must not be empty; use write to create or overwrite a file' }
    if (old_string === new_string) return { error: 'edit: old_string and new_string are identical; nothing to change' }
    const edit = planTextEdit(content, old_string, new_string)
    const count = edit.matches.length
    if (count === 0) {
      const hint = missHint(content, old_string, new_string)
      return { error: `edit: old_string not found in file; ${hint || 'read the target region and retry'}` }
    }
    if (count > 1 && !replace_all) {
      return { error: `edit: old_string matched ${count} times; make it unique, or set replace_all to change every one` }
    }
    snapshotFile(ctx, full)
    const updated = applyTextEdit(content, edit)
    writeFileSync(full, updated)
    recordArtifact(ctx, full, 'edit')
    const diag = ctx.diagnostics ? await ctx.diagnostics(full, updated) : ''
    return { output: `edited ${file_path}${count > 1 ? ` (${count} replacements)` : ''}${diag ? `\n${diag}` : ''}` }
  }
}
