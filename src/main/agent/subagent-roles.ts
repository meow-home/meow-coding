import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import type { PermissionRule } from './config'
import type { SubagentRole } from './permission'
import { parseFrontmatter } from './skill'

export const BUILTIN_ROLES: SubagentRole[] = [
  {
    name: 'subagent',
    description: 'General-purpose agent: researches, implements and reviews',
    system:
      'You are a general-purpose subagent. Do exactly the task you are given — research it, implement ' +
      'it, or review the changes it names — and nothing beyond it. ' +
      'Read the relevant files before editing, make changes with write/edit/apply-patch, and verify the ' +
      'result yourself: run the tests with bash and inspect the diff with git. ' +
      'Return a concise report starting with one status line: DONE, DONE_WITH_CONCERNS, NEEDS_CONTEXT, ' +
      'or BLOCKED, then a summary of changes, test results, and any concerns.',
    allTools: true,
    tools: [],
    rules: {}
  }
]

function list(raw: string | undefined, known: ReadonlySet<string>): string[] {
  return (raw ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(s => s !== '' && known.has(s))
}

function parseModelRef(raw: string | undefined): { provider: string; model: string } | undefined {
  if (!raw) return undefined
  const i = raw.indexOf('/')
  if (i <= 0 || i === raw.length - 1) return undefined
  return { provider: raw.slice(0, i), model: raw.slice(i + 1) }
}

export function roleFromFile(file: string, knownTools: ReadonlySet<string>): SubagentRole | null {
  const { frontmatter, body } = parseFrontmatter(readFileSync(file, 'utf-8'))
  if (!frontmatter.name) return null
  const rules: Record<string, PermissionRule> = {}
  // Order matters: a tool named in both lands on the stricter rule.
  for (const tool of list(frontmatter.ask, knownTools)) rules[tool] = 'ask'
  for (const tool of list(frontmatter.deny, knownTools)) rules[tool] = 'deny'
  const model = parseModelRef(frontmatter.model)
  return {
    name: frontmatter.name,
    description: frontmatter.description ?? '',
    system: body.trim(),
    tools: list(frontmatter.tools, knownTools),
    rules,
    ...(model ? { model } : {})
  }
}

export function collectSubagentRoles(
  cwd: string,
  knownTools: ReadonlySet<string>,
  userAgentsDir?: string
): SubagentRole[] {
  const dirs = [path.join(cwd, '.meow', 'agents')]
  if (userAgentsDir) dirs.push(userAgentsDir)
  const seen = new Set<string>()
  const out: SubagentRole[] = []
  for (const dir of dirs) {
    if (!existsSync(dir)) continue
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue
      const role = roleFromFile(path.join(dir, entry.name), knownTools)
      if (!role || seen.has(role.name)) continue
      seen.add(role.name)
      out.push(role)
    }
  }
  for (const role of BUILTIN_ROLES) {
    if (seen.has(role.name)) continue
    seen.add(role.name)
    out.push(role)
  }
  return out
}
