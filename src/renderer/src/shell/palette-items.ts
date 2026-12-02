// What the command palette lists, as pure data: Sessions (all projects), Actions
// for the current room/session and Rooms. No React, no DOM, no IPC.

import type { WorkspaceRuntime, WorkspaceSummary } from '@shared/types'
import { DRAFT_SESSION_ID } from '@shared/types'
import type { Layout } from '../layout'
import { projectColor } from './project-color'

export type PaletteSectionId = 'sessions' | 'actions' | 'rooms'

export type PaletteActionId =
  | 'new-session'
  | 'open-terminal'
  | 'open-browser'
  | 'review-changes'
  | 'open-files'
  | 'settings'
  | 'toggle-theme'
  | 'switch-layout'

export type PaletteStatus = 'running' | 'waiting' | 'done' | 'idle'

export interface PaletteInput {
  workspaces: WorkspaceSummary[]
  /** Mounted projects, for the live session statuses. */
  runtimes: Record<string, WorkspaceRuntime>
  needsInput: Record<string, string[]>
  unread: ReadonlySet<string>
  activePath: string | null
  /** The current room shows a real session (not the draft). */
  sessionReady: boolean
  layout: Layout
  /** Shortcut modifier label: `Ctrl` or `Cmd`. */
  mod: string
  /** Only build this section (the shelf overflow opens Sessions). */
  section?: PaletteSectionId | null
}

export interface PaletteItem {
  id: string
  section: PaletteSectionId
  title: string
  /** Secondary line: project + status, or the project path. */
  detail?: string
  /** Sessions only. */
  status?: PaletteStatus
  color?: string
  shortcut?: string
  /** The current room. */
  current?: boolean
  action?: PaletteActionId
  agentId?: string
  projectPath?: string
  /** Used for matching (sessions carry their project name). */
  projectName?: string
}

export interface PaletteSection {
  id: PaletteSectionId
  label: string
  items: PaletteItem[]
}

const SECTION_LABELS: Record<PaletteSectionId, string> = {
  sessions: 'Sessions',
  actions: 'Actions',
  rooms: 'Rooms'
}

function statusLabel(status: PaletteStatus): string {
  if (status === 'done') return 'finished'
  return status
}

function matches(item: PaletteItem, query: string): boolean {
  if (!query) return true
  return item.title.toLowerCase().includes(query) || (item.projectName?.toLowerCase().includes(query) ?? false)
}

function sessionItems(input: PaletteInput): PaletteItem[] {
  const rows: { item: PaletteItem; rank: number; project: number; session: number }[] = []
  input.workspaces.forEach((workspace, project) => {
    const runtime = input.runtimes[workspace.projectPath]
    const waiting = new Set(input.needsInput[workspace.projectPath] ?? [])
    workspace.sessions.forEach((session, index) => {
      if (session.id === DRAFT_SESSION_ID) return
      const state = runtime?.agents.find(agent => agent.agentId === session.id)
      const status: PaletteStatus = waiting.has(session.id)
        ? 'waiting'
        : state && (state.status === 'running' || state.status === 'spawning')
          ? 'running'
          : input.unread.has(session.id)
            ? 'done'
            : 'idle'
      // Live sessions first (waiting before running), then finished-unread, then
      // idle; project order then session order inside each group.
      const rank = status === 'waiting' ? 0 : status === 'running' ? 1 : status === 'done' ? 2 : 3
      rows.push({
        item: {
          id: `session:${session.id}`,
          section: 'sessions',
          title: session.name,
          projectName: workspace.name,
          detail: `${workspace.name} · ${statusLabel(status)}`,
          status,
          color: projectColor(workspace.projectPath),
          agentId: session.id,
          projectPath: workspace.projectPath
        },
        rank,
        project,
        session: index
      })
    })
  })
  rows.sort((a, b) => a.rank - b.rank || a.project - b.project || a.session - b.session)
  return rows.map(row => row.item)
}

function actionItems(input: PaletteInput): PaletteItem[] {
  const items: PaletteItem[] = []
  const push = (id: PaletteActionId, title: string, shortcut?: string): void => {
    items.push({ id: `action:${id}`, section: 'actions', title, action: id, ...(shortcut ? { shortcut } : {}) })
  }
  if (input.activePath) push('new-session', 'New session here')
  if (input.activePath && input.sessionReady) {
    push('open-terminal', 'Open terminal', `${input.mod}+\``)
    push('open-browser', 'Open browser', `${input.mod}+Shift+B`)
  }
  if (input.activePath) {
    push('review-changes', 'Review changes')
    push('open-files', 'Open Files')
  }
  push('settings', 'Settings')
  push('toggle-theme', 'Toggle theme')
  push('switch-layout', input.layout === 'shell' ? 'Switch to Classic layout' : 'Switch to Shell layout')
  return items
}

function roomItems(input: PaletteInput): PaletteItem[] {
  return input.workspaces.map(workspace => ({
    id: `room:${workspace.projectPath}`,
    section: 'rooms',
    title: workspace.name,
    projectName: workspace.name,
    detail: workspace.projectPath,
    color: projectColor(workspace.projectPath),
    current: workspace.projectPath === input.activePath,
    projectPath: workspace.projectPath
  }))
}

/** Builds the palette sections for one query; a section with no match is dropped. */
export function paletteItems(input: PaletteInput, query: string): PaletteSection[] {
  const q = query.trim().toLowerCase()
  const build: Record<PaletteSectionId, () => PaletteItem[]> = {
    sessions: () => sessionItems(input),
    actions: () => actionItems(input),
    rooms: () => roomItems(input)
  }
  const ids: PaletteSectionId[] = input.section ? [input.section] : ['sessions', 'actions', 'rooms']
  const sections: PaletteSection[] = []
  for (const id of ids) {
    const items = build[id]().filter(item => matches(item, q))
    if (items.length > 0) sections.push({ id, label: SECTION_LABELS[id], items })
  }
  return sections
}
