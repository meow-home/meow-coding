// Live session status for the shell: what the top-bar ticker shows and which
// avatars the shelf lists. Pure — `App` feeds it the workspace list, the mounted
// runtimes, the "needs input" ids, the activity map ChatPanel reports and the
// unread-finished set.

import type { WorkspaceRuntime, WorkspaceSummary } from '@shared/types'
import { DRAFT_SESSION_ID } from '@shared/types'
import { projectColor } from './project-color'

/** What ChatPanel reports for one session (one callback, no IPC). */
export interface SessionActivityUpdate {
  /** Raw tool name, e.g. `bash`. */
  tool?: string
  /** Short target for the step line, e.g. `npm test -- auth`. */
  target?: string
  /** Context usage percentage when it is known (the avatar ring). */
  progress?: number
  /** Session cost in dollars (the Usage widget). */
  cost?: number
  /** Input + output tokens of the session (the Usage widget). */
  tokens?: number
  /** The prompt the session is blocked on, when it is waiting. */
  waiting?: 'approval' | 'input'
}

export type SessionActivityMap = Record<string, SessionActivityUpdate>

export type SessionStatus = 'running' | 'waiting' | 'done'

export interface TickerItem {
  agentId: string
  projectPath: string
  title: string
  step: string
  status: SessionStatus
}

export interface ShelfAvatar {
  agentId: string
  projectPath: string
  title: string
  projectName: string
  /** Two-character code derived from the session title. */
  code: string
  color: string
  status: SessionStatus
  progress?: number
}

export interface SessionActivityInput {
  workspaces: WorkspaceSummary[]
  /** Mounted projects only: a session that is not loaded cannot be running. */
  runtimes: Record<string, WorkspaceRuntime>
  needsInput: Record<string, string[]>
  activity: SessionActivityMap
  unread: ReadonlySet<string>
}

export interface SessionActivityResult {
  ticker: TickerItem[]
  /** At most `SHELF_AVATAR_CAP` avatars, in ticker order. */
  avatars: ShelfAvatar[]
  overflow: number
}

export const SHELF_AVATAR_CAP = 8
const TARGET_MAX = 36
const USAGE_BARS = 7

export interface WidgetUsage {
  /** Total cost of the sessions loaded since launch. */
  cost: number
  /** Total input + output tokens of those sessions. */
  tokens: number
  /** The most recent sessions' cost (or tokens when cost is zero), oldest first. */
  bars: number[]
}

interface Row {
  agentId: string
  projectPath: string
  projectName: string
  title: string
  status: SessionStatus
}

function isRunning(status: string): boolean {
  return status === 'running' || status === 'spawning'
}

function rows(input: SessionActivityInput): Row[] {
  const out: Row[] = []
  for (const workspace of input.workspaces) {
    const runtime = input.runtimes[workspace.projectPath]
    const waiting = new Set(input.needsInput[workspace.projectPath] ?? [])
    for (const session of workspace.sessions) {
      if (session.id === DRAFT_SESSION_ID) continue
      const state = runtime?.agents.find(agent => agent.agentId === session.id)
      // Waiting wins over running: a blocked session's runtime status stays
      // `running` for the whole turn. A finished session of a project that is no
      // longer mounted still keeps its unread avatar (the shelf spans all projects).
      const status: SessionStatus | null = waiting.has(session.id)
        ? 'waiting'
        : state && isRunning(state.status)
          ? 'running'
          : input.unread.has(session.id)
            ? 'done'
            : null
      if (!status) continue
      out.push({
        agentId: session.id,
        projectPath: workspace.projectPath,
        projectName: workspace.name,
        title: session.name,
        status
      })
    }
  }
  return out
}

/** `bash` → `Bash`, `browser_navigate` → `Browser navigate`. */
export function toolLabel(tool: string | undefined): string {
  const name = tool?.replace(/_/g, ' ').trim()
  if (!name) return ''
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/** One-line target, cut so a long command cannot push the rest of the ticker out. */
export function shortenTarget(target: string | undefined): string {
  const text = target?.replace(/\s+/g, ' ').trim() ?? ''
  if (text.length <= TARGET_MAX) return text
  return `${text.slice(0, TARGET_MAX - 1)}…`
}

function alnum(value: string): string {
  return value.replace(/[^\p{L}\p{N}]/gu, '')
}

/**
 * Two-character avatar code: the initials of the first two words (split on
 * spaces and `- _ / . , :`), else the first two characters of a single word,
 * else the first two characters of the raw title.
 */
export function sessionCode(title: string): string {
  const parts = title.trim().split(/[\s\-_/.,:]+/).filter(Boolean)
  if (parts.length >= 2) {
    const first = alnum(parts[0]).charAt(0)
    const second = alnum(parts[1]).charAt(0)
    if (first && second) return (first + second).toUpperCase()
  }
  const flat = alnum(parts.join(''))
  if (flat) return flat.slice(0, 2).toUpperCase()
  return title.trim().slice(0, 2) || '??'
}

function stepFor(row: Row, activity: SessionActivityUpdate | undefined): string {
  if (row.status === 'waiting') {
    return activity?.waiting === 'input' ? 'waiting for input' : 'waiting for approval'
  }
  if (row.status === 'done') return 'finished'
  const label = toolLabel(activity?.tool)
  const target = shortenTarget(activity?.target)
  return [label, target].filter(Boolean).join(' ') || 'working'
}

function avatarFor(row: Row, activity: SessionActivityUpdate | undefined): ShelfAvatar {
  return {
    agentId: row.agentId,
    projectPath: row.projectPath,
    title: row.title,
    projectName: row.projectName,
    code: sessionCode(row.title),
    color: projectColor(row.projectPath),
    status: row.status,
    ...(activity?.progress !== undefined ? { progress: activity.progress } : {})
  }
}

export function sessionActivity(input: SessionActivityInput): SessionActivityResult {
  const base = rows(input)
  const avatars = base.map(row => avatarFor(row, input.activity[row.agentId]))
  return {
    ticker: base.map(row => ({
      agentId: row.agentId,
      projectPath: row.projectPath,
      title: row.title,
      step: stepFor(row, input.activity[row.agentId]),
      status: row.status
    })),
    avatars: avatars.slice(0, SHELF_AVATAR_CAP),
    overflow: Math.max(0, avatars.length - SHELF_AVATAR_CAP)
  }
}

/** Sums the usage ChatPanel reported, plus a 7-bar sparkline of the most recent
 *  sessions (the store lists sessions newest first). */
export function usageSummary(workspaces: WorkspaceSummary[], activity: SessionActivityMap): WidgetUsage {
  let cost = 0
  let tokens = 0
  const values: number[] = []
  for (const workspace of workspaces) {
    for (const session of workspace.sessions) {
      const entry = activity[session.id]
      if (!entry) continue
      if (entry.cost !== undefined) cost += entry.cost
      if (entry.tokens !== undefined) tokens += entry.tokens
      const value = entry.cost !== undefined && entry.cost > 0 ? entry.cost : entry.tokens
      if (value !== undefined) values.push(value)
    }
  }
  return { cost, tokens, bars: values.slice(0, USAGE_BARS).reverse() }
}
