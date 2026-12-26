import type { ToolCallData } from '@shared/types'
import { t } from '../../i18n'

type Category =
  | 'read' | 'edit' | 'write' | 'command' | 'search' | 'websearch' | 'fetch'
  | 'browser' | 'computer' | 'subagent' | 'todo' | 'git' | 'other'

function categorize(tool: string): Category {
  if (tool.startsWith('browser_')) return 'browser'
  if (tool.startsWith('computer_')) return 'computer'
  switch (tool) {
    case 'read': return 'read'
    case 'edit': case 'apply-patch': return 'edit'
    case 'write': return 'write'
    case 'bash': case 'bash_output': case 'kill_shell': case 'monitor':
    case 'terminal': case 'cmd': case 'sh': return 'command'
    case 'glob': case 'grep': case 'lsp': case 'ls': case 'dir': return 'search'
    case 'websearch': return 'websearch'
    case 'webfetch': return 'fetch'
    case 'task': case 'delegate_session': case 'delegate_cli': return 'subagent'
    case 'todowrite': return 'todo'
    case 'git': return 'git'
    default: return 'other'
  }
}

function str(input: Record<string, unknown> | undefined, keys: string[]): string {
  for (const k of keys) {
    const v = input?.[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return ''
}

/**
 * The title a sub-agent call carries: a `task`'s description, a delegation's
 * `title`, else the first line of the prompt. This is what the cluster step and
 * the running line name, so a sub-agent call never reads as a bare tool name.
 */
export function subagentCallTitle(call: ToolCallData): string {
  const title = str(call.input, ['title', 'description'])
  if (title) return title
  const prompt = str(call.input, ['task', 'prompt']).split(String.fromCharCode(10))[0].trim()
  return prompt.length > 80 ? `${prompt.slice(0, 80)}…` : prompt
}

/** True for the tools that spawn a sub-agent (the cluster names them as one). */
export function isSubagentCall(tool: string): boolean {
  return tool === 'task' || tool === 'delegate_session' || tool === 'delegate_cli'
}

/** What a computer use call is about: its summary, else the apps it names. */
export function computerCallTitle(call: ToolCallData): string {
  const summary = str(call.input, ['summary'])
  if (summary) return summary
  const apps = call.input?.apps
  if (Array.isArray(apps)) return apps.filter(a => typeof a === 'string').map(baseName).join(', ')
  return baseName(str(call.input, ['app']))
}

export interface ComputerStep {
  text: string
  outcome?: string
}

/** The actions of a `computer_app_act`, `computer_screen_act` or `computer_use` call, with their outcomes once it has run. */
export function computerSteps(call: ToolCallData): ComputerStep[] | null {
  if (call.tool === 'computer_use') return useStep(call)
  const actions = call.input?.actions
  if (!['computer_app_act', 'computer_screen_act'].includes(call.tool) || !Array.isArray(actions)) return null
  const result = call.metadata?.computer as { lines?: { outcome?: string }[] } | undefined
  return actions.map((raw, i) => {
    const a = (raw ?? {}) as Record<string, unknown>
    const kind = a.type === 'click' ? [a.button, a.count === 2 && 'double', a.type].filter(Boolean).join(' ') : a.type
    const target = a.element !== undefined ? `[${a.element}]` : a.x !== undefined ? `${a.x},${a.y}${a.toX !== undefined ? ` → ${a.toX},${a.toY}` : ''}` : ''
    const detail = a.type === 'type' && typeof a.text === 'string' ? JSON.stringify(a.text)
      : a.type === 'key' ? a.key
        : a.type === 'scroll' ? a.direction
          : a.type === 'menu' && Array.isArray(a.path) ? a.path.join(' > ') : ''
    return {
      text: [kind, target, detail].filter(Boolean).join(' '),
      outcome: result?.lines?.[i]?.outcome
    }
  })
}

/** `computer_use` runs one action, named in its own words. */
function useStep(call: ToolCallData): ComputerStep[] {
  const { action, start_coordinate: start, coordinate, text, scroll_direction: direction } = call.input ?? {}
  const result = call.metadata?.computer as { lines?: { outcome?: string }[] } | undefined
  const place = [start, coordinate].filter(Array.isArray).map(point => point.join(',')).join(' → ')
  const detail = typeof text === 'string' ? (action === 'type' ? JSON.stringify(text) : text) : direction
  return [{ text: [String(action ?? '').replaceAll('_', ' '), place, detail].filter(Boolean).join(' '), outcome: result?.lines?.[0]?.outcome }]
}

export function baseName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts.length > 0 ? parts[parts.length - 1] : path
}

// Agents prefix almost every command with `cd <project> &&`, which pushes the
// part that matters off the end of a one-line row.
export function stripCdPrefix(command: string): string {
  return command.replace(/^cd\s+("[^"]*"|'[^']*'|\S+)\s*&&\s*/, '')
}

function patchPaths(patch: string): string[] {
  const out: string[] = []
  for (const m of patch.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm)) out.push(m[1].trim())
  return out
}

function filePaths(call: ToolCallData): string[] {
  if (call.tool === 'apply-patch') {
    const patch = str(call.input, ['patch'])
    return patch ? patchPaths(patch) : []
  }
  const p = str(call.input, ['file_path', 'path'])
  return p ? [p] : []
}

// `one` is the whole sentence without a count, `many` carries the `{n}`.
function plural(n: number, one: string, many: string): string {
  return t(n === 1 ? one : many, { n })
}

type FileVerb = 'read' | 'edited' | 'wrote'

function files(verb: FileVerb, paths: string[], fallbackCount: number): string {
  const unique = [...new Set(paths)]
  if (unique.length === 1) return t(`${verb} {name}`, { name: baseName(unique[0]) })
  const n = unique.length || fallbackCount
  return t(`${verb} {n} ${n === 1 ? 'file' : 'files'}`, { n })
}

/** One-line, Claude-style summary of a finished run: "Read 2 files, edited a.ts, ran a command". */
export function summarizeCalls(calls: ToolCallData[]): string {
  const order: Category[] = []
  const groups = new Map<Category, ToolCallData[]>()
  for (const c of calls) {
    const cat = categorize(c.tool)
    if (!groups.has(cat)) { groups.set(cat, []); order.push(cat) }
    groups.get(cat)!.push(c)
  }
  const parts = order.map(cat => {
    const list = groups.get(cat)!
    const n = list.length
    switch (cat) {
      case 'read': return files('read', list.flatMap(filePaths), n)
      case 'edit': return files('edited', list.flatMap(filePaths), n)
      case 'write': return files('wrote', list.flatMap(filePaths), n)
      case 'command': return plural(n, 'ran a command', 'ran {n} commands')
      case 'search': return t(n === 1 ? 'searched the code' : 'ran {n} searches', { n })
      case 'websearch': return t(n > 1 ? 'searched the web ×{n}' : 'searched the web', { n })
      case 'fetch': return plural(n, 'fetched a page', 'fetched {n} pages')
      case 'browser': {
        if (n === 1 && list[0].tool === 'browser_handoff') return t('handed the browser to you')
        return t(n > 1 ? 'used the browser ({n} steps)' : 'used the browser', { n })
      }
      case 'computer': {
        if (list.every(c => c.tool === 'computer_request_access')) return t('asked to use desktop apps')
        const apps = new Set(list.map(c => baseName(str(c.input, ['app']))).filter(Boolean))
        if (apps.size === 1) return t('used {name}', { name: [...apps][0] })
        return t(n > 1 ? 'used the computer ({n} steps)' : 'used the computer', { n })
      }
      case 'subagent': {
        if (n === 1) {
          const title = subagentCallTitle(list[0])
          return title ? t('delegated {title}', { title: `“${title}”` }) : t('ran a sub-agent')
        }
        return t('ran {n} sub-agents', { n })
      }
      case 'todo': {
        const cleared = list.every(c => Array.isArray(c.input?.todos) && c.input!.todos.length === 0)
        return t(cleared ? 'cleared the todo list' : 'updated todos')
      }
      case 'git': return plural(n, 'ran a git command', 'ran {n} git commands')
      default: {
        const names = [...new Set(list.map(c => c.tool))]
        if (names.length === 1) return t(n > 1 ? 'used {name} ×{n}' : 'used {name}', { name: names[0], n })
        return t('used {n} other tools', { n: names.length })
      }
    }
  })
  const text = parts.join(', ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** Present-progressive label for the step that is running right now, e.g. "Reading ChatPanel.tsx". */
export function describeRunning(call: ToolCallData): string {
  const path = filePaths(call)[0]
  const name = path ? baseName(path) : ''
  switch (categorize(call.tool)) {
    case 'read': return name ? t('Reading {name}', { name }) : t('Reading')
    case 'edit': return name ? t('Editing {name}', { name }) : t('Editing')
    case 'write': return name ? t('Writing {name}', { name }) : t('Writing')
    case 'command': {
      const cmd = str(call.input, ['command', 'cmd'])
      return cmd ? t('Running {command}', { command: stripCdPrefix(cmd).split('\n')[0] }) : t('Running a command')
    }
    case 'search': {
      const pattern = str(call.input, ['pattern', 'query'])
      return pattern ? t('Searching for {pattern}', { pattern }) : t('Searching the code')
    }
    case 'websearch': return t('Searching the web')
    case 'fetch': return t('Fetching a page')
    case 'browser': return call.tool === 'browser_handoff' ? t('Waiting for you') : t('Using the browser')
    case 'computer': {
      if (call.tool === 'computer_request_access') return t('Waiting for you')
      const app = baseName(str(call.input, ['app']))
      if (!app) return t('Using the computer')
      const summary = str(call.input, ['summary'])
      return summary ? t('Using {name}: {summary}', { name: app, summary }) : t('Using {name}', { name: app })
    }
    case 'subagent': {
      const title = subagentCallTitle(call)
      return title ? t('Running sub-agent {title}', { title: `“${title}”` }) : t('Running a sub-agent')
    }
    case 'todo': return t('Updating todos')
    case 'git': return t('Running git')
    default: return t('Running {tool}', { tool: call.tool })
  }
}

function lineCount(text: string): number {
  return text === '' ? 0 : text.split('\n').length
}

// Lines shared at the start/end of old and new are context, not changes, so a
// one-line edit inside a large old_string still reads as -1/+1.
function editStats(oldText: string, newText: string): { added: number; removed: number } {
  const a = oldText.split('\n')
  const b = newText.split('\n')
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  return { added: b.length - start - end, removed: a.length - start - end }
}

/** Lines added/removed across the run's file-changing calls (denied calls changed nothing). */
export function diffStats(calls: ToolCallData[]): { added: number; removed: number } {
  let added = 0, removed = 0
  for (const c of calls) {
    if (c.permission === 'denied' || c.error !== undefined) continue
    const input = c.input ?? {}
    if (c.tool === 'edit' && typeof input.old_string === 'string' && typeof input.new_string === 'string') {
      const s = editStats(input.old_string, input.new_string)
      added += s.added
      removed += s.removed
    } else if (c.tool === 'write' && typeof input.content === 'string') {
      added += lineCount(input.content)
    } else if (c.tool === 'apply-patch' && typeof input.patch === 'string') {
      for (const line of input.patch.split('\n')) {
        if (line.startsWith('+++') || line.startsWith('---')) continue
        if (line.startsWith('+')) added++
        else if (line.startsWith('-')) removed++
      }
    }
  }
  return { added, removed }
}

/** What a pending call acts on: its command, file or URL, for the permission prompt. */
export function callTarget(call: ToolCallData | undefined): string | null {
  for (const key of ['command', 'filePath', 'file_path', 'path', 'url']) {
    const value = call?.input?.[key]
    if (typeof value === 'string' && value.trim()) return value
  }
  return null
}
