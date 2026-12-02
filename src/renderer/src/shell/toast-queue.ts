// Toast cards for the shell, as pure data: at most three, newest last, deduped
// by id so a repeated event never stacks a second copy.

export type ToastKind = 'finished' | 'needs-input' | 'update'

export interface ToastItem {
  id: string
  kind: ToastKind
  title: string
  body?: string
  agentId?: string
  projectPath?: string
  /** The room's git status reported changes when the turn finished. */
  canReviewDiff?: boolean
  version?: string
}

export const MAX_TOASTS = 3
export const TOAST_TIMEOUT_MS = 10_000
/** Do not disturb: toasts are muted and the ticker stops moving. */
export const DND_STORAGE_KEY = 'meow.shell.dnd'

export function enqueueToast(list: ToastItem[], toast: ToastItem): ToastItem[] {
  const without = list.filter(item => item.id !== toast.id)
  return [...without, toast].slice(-MAX_TOASTS)
}

export function dismissToast(list: ToastItem[], id: string): ToastItem[] {
  const next = list.filter(item => item.id !== id)
  return next.length === list.length ? list : next
}

export interface ToastSession {
  agentId: string
  projectPath: string
  projectName: string
  title: string
}

export function finishedToast(session: ToastSession, changedFiles: boolean, seq: number): ToastItem {
  return {
    id: `finished:${session.agentId}:${seq}`,
    kind: 'finished',
    title: `${session.title} finished`,
    body: session.projectName,
    agentId: session.agentId,
    projectPath: session.projectPath,
    canReviewDiff: changedFiles
  }
}

export function needsInputToast(session: ToastSession): ToastItem {
  return {
    id: `needs-input:${session.agentId}`,
    kind: 'needs-input',
    title: `${session.title} needs your reply`,
    body: session.projectName,
    agentId: session.agentId,
    projectPath: session.projectPath
  }
}

export function updateToastItem(version: string): ToastItem {
  return {
    id: `update:${version}`,
    kind: 'update',
    title: `v${version} is ready`,
    body: 'Installs when you quit.',
    version
  }
}
