import { useState } from 'react'
import { Check, ShieldCheck, ShieldAlert, ShieldX } from '../icons'
import type { PermissionRule } from '@shared/types'
import BaseSelect from '../common/BaseSelect'
import { useT } from '../../i18n'

interface Props {
  permission: Record<string, PermissionRule>
  onChange: (permission: Record<string, PermissionRule>) => void
}

const DEFAULT_TOOLS = [
  'read',
  'write',
  'edit',
  'glob',
  'grep',
  'apply-patch',
  'todowrite',
  'question',
  'webfetch',
  'websearch',
  'bash',
  'skill',
  'git',
  'task',
  'revert',
  'browser_*',
  'browser_evaluate',
  'browser_click',
  'browser_type',
  'browser_select',
  'computer_*'
]

// Browser tools whose in-page gate (script approval / non-loopback site approval)
// only skips asking when the tool's own rule is an explicit allow: the default
// `browser_*: allow` cannot be told apart from a saved default, so it only allows
// the tool call itself. Picking Allow on `browser_*` writes these explicit rules.
const BROWSER_GATED_TOOLS = ['browser_evaluate', 'browser_click', 'browser_type', 'browser_select']

const TOOL_METADATA: Record<string, { description: string }> = {
  read: { description: 'Read file contents from workspace' },
  write: { description: 'Create new files or overwrite existing files' },
  edit: { description: 'Modify specific content inside files' },
  glob: { description: 'Find files matching pattern paths' },
  grep: { description: 'Search codebase using regular expressions' },
  'apply-patch': { description: 'Apply unified diff patches to files' },
  todowrite: { description: 'Create and update session task checklist' },
  question: { description: 'Ask interactive questions with form options' },
  webfetch: { description: 'Fetch and parse text content from web URLs' },
  websearch: { description: 'Search web for documentation and answers' },
  bash: { description: 'Execute shell commands in terminal' },
  skill: { description: 'Load reusable subagent skill instructions' },
  git: { description: 'Execute git version control commands' },
  task: { description: 'Spawn background subagent execution tasks' },
  revert: { description: 'Undo session file changes' },
  'browser_*': { description: 'All browser tools; script and site prompts follow the per-tool rules below' },
  browser_evaluate: { description: 'Run scripts in the page with your signed-in session' },
  browser_click: { description: 'Click on a non-loopback site in the browser' },
  browser_type: { description: 'Type into a non-loopback site in the browser' },
  browser_select: { description: 'Select an option on a non-loopback site in the browser' },
  'computer_*': { description: 'Desktop apps, when computer use is on; you still approve each app' }
}

const PERMISSION_CONFIG: Record<
  PermissionRule,
  { label: string; hint: string; badgeClass: string; icon: typeof ShieldCheck }
> = {
  allow: { label: 'Allow', hint: 'Always run automatically', badgeClass: 'badge-allow', icon: ShieldCheck },
  ask: { label: 'Ask', hint: 'Prompt for confirmation', badgeClass: 'badge-ask', icon: ShieldAlert },
  deny: { label: 'Deny', hint: 'Block execution completely', badgeClass: 'badge-deny', icon: ShieldX }
}

interface PermissionRuleSelectProps {
  value: PermissionRule
  onChange: (rule: PermissionRule) => void
}

function PermissionRuleSelect({ value, onChange }: PermissionRuleSelectProps) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const currentConfig = PERMISSION_CONFIG[value] ?? PERMISSION_CONFIG.ask

  return (
    <BaseSelect
      open={open}
      onToggle={() => setOpen(v => !v)}
      onClose={() => setOpen(false)}
      align="right"
      className="permission-select-container"
      menuClassName="permission-select-menu"
      trigger={
        <span className={`permission-badge ${currentConfig.badgeClass}`}>
          <currentConfig.icon size={13} aria-hidden="true" />
          <span className="permission-badge-label">{t(currentConfig.label)}</span>
        </span>
      }
    >
      <div role="listbox">
        {(['allow', 'ask', 'deny'] as PermissionRule[]).map(rule => {
          const isSelected = rule === value
          const config = PERMISSION_CONFIG[rule]
          const Icon = config.icon

          return (
            <button
              key={rule}
              type="button"
              className={`menu-item permission-menu-item ${config.badgeClass} ${isSelected ? 'active' : ''}`}
              role="option"
              aria-selected={isSelected}
              onClick={() => {
                onChange(rule)
                setOpen(false)
              }}
            >
              <span className="permission-menu-icon">
                <Icon size={14} aria-hidden="true" />
              </span>
              <div className="permission-menu-content">
                <span className="permission-menu-title">{t(config.label)}</span>
                <span className="permission-menu-hint">{t(config.hint)}</span>
              </div>
              <span className="menu-item-check">
                {isSelected && <Check size={14} aria-hidden="true" />}
              </span>
            </button>
          )
        })}
      </div>
    </BaseSelect>
  )
}

export default function PermissionsTab({ permission, onChange }: Props) {
  const t = useT()
  // A gated browser tool with no rule of its own still asks in its in-page gate,
  // so show Ask (the gate's behavior) instead of the inherited browser_* allow.
  const ruleFor = (tool: string): PermissionRule => {
    const explicit = permission[tool]
    if (explicit) return explicit
    if (BROWSER_GATED_TOOLS.includes(tool)) {
      const inherited = permission['browser_*'] ?? 'allow'
      return inherited === 'allow' ? 'ask' : inherited
    }
    return 'ask'
  }

  const setRule = (tool: string, rule: PermissionRule) => {
    const next = { ...permission, [tool]: rule }
    if (tool === 'browser_*') {
      for (const gated of BROWSER_GATED_TOOLS) {
        if (rule === 'allow') next[gated] = 'allow'
        else delete next[gated]
      }
    }
    onChange(next)
  }

  const allTools = Array.from(new Set([...DEFAULT_TOOLS, ...Object.keys(permission)]))

  const counts = allTools.reduce(
    (acc, tool) => {
      const rule = ruleFor(tool)
      acc[rule] = (acc[rule] || 0) + 1
      return acc
    },
    { allow: 0, ask: 0, deny: 0 } as Record<PermissionRule, number>
  )

  return (
    <div className="settings-tab permissions-tab">
      <div className="permissions-header">
        <p className="settings-hint">
          {t('Configure safety rules for agent tools. Plan mode is strictly read-only; these policies apply during build execution mode.')}
        </p>

        <div className="permissions-summary">
          <div className="summary-pill badge-allow">
            <ShieldCheck size={13} />
            <span>{t('{n} Allowed', { n: counts.allow })}</span>
          </div>
          <div className="summary-pill badge-ask">
            <ShieldAlert size={13} />
            <span>{t('{n} Prompt', { n: counts.ask })}</span>
          </div>
          <div className="summary-pill badge-deny">
            <ShieldX size={13} />
            <span>{t('{n} Denied', { n: counts.deny })}</span>
          </div>
        </div>
      </div>

      <div className="permission-list">
        {allTools.map(tool => {
          const rule = ruleFor(tool)
          const meta = TOOL_METADATA[tool]

          return (
            <div className="permission-row" key={tool}>
              <div className="permission-info">
                <span className="permission-tool">{tool}</span>
                {meta && <span className="permission-desc">{t(meta.description)}</span>}
              </div>
              <div className="permission-control">
                <PermissionRuleSelect value={rule} onChange={newRule => setRule(tool, newRule)} />
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
