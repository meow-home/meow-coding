import { DEFAULT_MEOW_CONFIG } from './config'
import type { PermissionRule } from './config'
import type { AgentMode } from '../../shared/types'

export type PermissionDecision = 'allow' | 'ask' | 'deny'

// Plan mode mirrors opencode: read-only. Deny every write tool, ask for bash.
export const PLAN_RULES: Record<string, PermissionRule> = {
  read: 'allow',
  glob: 'allow',
  grep: 'allow',
  webfetch: 'allow',
  websearch: 'allow',
  skill: 'allow',
  question: 'allow',
  bash: 'ask',
  write: 'deny',
  edit: 'deny',
  'apply-patch': 'deny',
  revert: 'deny',
  git: 'deny',
  todowrite: 'deny',
  // The task tool itself is read-only; task.ts decides which roles may run in
  // plan mode, and the subagent inherits plan mode so its own writes stay denied.
  task: 'allow',
  'delegate_session': 'ask',
  'delegate_cli': 'ask',
  'browser_*': 'ask',
  'computer_*': 'ask',
  computer_app_act: 'deny',
  computer_screen_act: 'deny',
  computer_use: 'deny'
}

// Bash is the leak: an LLM denied write/edit will rewrite files via sed -i,
// echo > file, or node -e with fs.writeFileSync. In plan mode these must
// be denied outright, not merely asked about.
const WRITE_REDIRECT = /(^|[\s;&|]*)\d*(?<!=)>{1,2}(?!\s*&)(?!\s*\/dev\/)/m
const WRITE_TOKENS = /\b(?:sed\s+-i|perl\s+-i|tee|dd|mv|rm|cp|mkdir|touch|chmod|chown|install|truncate|mkfifo|unlink|rmdir|apply-patch)\b/
const WRITE_APIS = /\b(?:fs\.(?:writeFile|writeFileSync|appendFile|appendFileSync|unlink|unlinkSync|rm|rmSync|rename|renameSync|mkdir|mkdirSync|copyFile|copyFileSync|createWriteStream)\s*\(|open\(\s*['"][^'"]+['"]\s*,\s*['"]w)/

export function isWriteBashCommand(command: string): boolean {
  return WRITE_REDIRECT.test(command) || WRITE_TOKENS.test(command) || WRITE_APIS.test(command)
}

export function rulesForMode(mode: AgentMode): Record<string, PermissionRule> {
  return mode === 'plan' ? PLAN_RULES : {}
}

export function matchPattern(pattern: string, toolName: string): boolean {
  if (pattern === '*') return true
  if (pattern.endsWith('*')) return toolName.startsWith(pattern.slice(0, -1))
  return pattern === toolName
}

function anyRule(rules: Record<string, PermissionRule>, toolName: string, effect: PermissionRule): boolean {
  return Object.keys(rules).some(p => matchPattern(p, toolName) && rules[p] === effect)
}

export interface ToolPermissionContext {
  mode: AgentMode
  rules: Record<string, PermissionRule>
  isSavedAllow: (toolName: string) => boolean
  canPrompt: boolean
}

function decideRaw(
  ctx: ToolPermissionContext,
  toolName: string,
  input?: Record<string, unknown>
): PermissionDecision {
  // Plan mode is read-only: a write-style bash command is denied, not asked.
  if (ctx.mode === 'plan' && toolName === 'bash') {
    const command = typeof input?.command === 'string' ? input.command : ''
    if (command && isWriteBashCommand(command)) return 'deny'
  }
  const combined = { ...ctx.rules, ...rulesForMode(ctx.mode) }
  if (anyRule(combined, toolName, 'deny')) return 'deny'
  // Plan mode is read-only: a saved always-allow (e.g. bash from build mode)
  // must not silently bypass the plan-mode ask guard.
  if (ctx.mode !== 'plan' && ctx.isSavedAllow(toolName)) return 'allow'
  if (anyRule(combined, toolName, 'allow')) return 'allow'
  return 'ask'
}

export function decide(
  ctx: ToolPermissionContext,
  toolName: string,
  input?: Record<string, unknown>
): PermissionDecision {
  const decision = decideRaw(ctx, toolName, input)
  // No channel to ask through is not the same as permission to proceed.
  if (decision === 'ask' && !ctx.canPrompt) return 'deny'
  return decision
}

/**
 * Whether an `allow` comes from a choice of the user's, so a tool with its own
 * in-page gate may skip it. A rule equal to a built-in default does not count:
 * defaults are merged into the config and written back on every settings save,
 * so `browser_*: allow` cannot be told apart from never having chosen anything.
 */
export function isPreapproved(ctx: ToolPermissionContext, toolName: string): boolean {
  if (decide(ctx, toolName) !== 'allow') return false
  if (ctx.mode !== 'plan' && ctx.isSavedAllow(toolName)) return true
  const chosen = Object.entries(ctx.rules).filter(
    ([pattern, rule]) => DEFAULT_MEOW_CONFIG.permission[pattern] !== rule
  )
  return anyRule(Object.fromEntries(chosen), toolName, 'allow')
}

export interface SubagentRole {
  name: string
  description: string
  system: string
  // Built-in roles only: the role may use every tool the parent session has,
  // so `tools` stays empty. A role file's `tools` list is always a whitelist.
  allTools?: boolean
  tools: string[]
  rules: Record<string, PermissionRule>
  model?: { provider: string; model: string }
}

const STRICTNESS: Record<PermissionRule, number> = { allow: 0, ask: 1, deny: 2 }

export function deriveSubagentContext(
  parent: ToolPermissionContext,
  role: SubagentRole,
  opts: { background: boolean }
): ToolPermissionContext {
  const rules: Record<string, PermissionRule> = { ...parent.rules }
  for (const [tool, rule] of Object.entries(role.rules)) {
    const current = rules[tool]
    // A role may only tighten: whichever side is stricter wins.
    if (current === undefined || STRICTNESS[rule] > STRICTNESS[current]) rules[tool] = rule
  }
  return {
    mode: parent.mode,
    rules,
    isSavedAllow: parent.isSavedAllow,
    canPrompt: parent.canPrompt && !opts.background
  }
}

export function decidePermission(
  mode: AgentMode,
  configRules: Record<string, PermissionRule>,
  isSavedAllow: (toolName: string) => boolean,
  toolName: string,
  input?: Record<string, unknown>
): PermissionDecision {
  return decide({ mode, rules: configRules, isSavedAllow, canPrompt: true }, toolName, input)
}
