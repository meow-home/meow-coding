import { GitStatusService } from '../git-status-service'

export interface EnvSnapshot {
  platform: NodeJS.Platform
  shell: string
  cwd: string
  date: string
  git: { branch: string | null; dirtyCount: number } | null
}

export function detectShell(): string {
  return process.env.SHELL ?? process.env.COMSPEC ?? (process.platform === 'win32' ? 'cmd.exe' : '/bin/sh')
}

// Local calendar day, not a UTC timestamp: the date stays stable within a day
// so the turn context only changes when the day does.
function localDate(d: Date): string {
  const month = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${month}-${day}`
}

export async function snapshotEnvironment(cwd: string): Promise<EnvSnapshot> {
  // GitStatusService.get has a 5s timeout and resolves null on any failure, so
  // a slow or missing git never blocks a turn.
  const git = await new GitStatusService().get(cwd)
  return {
    platform: process.platform,
    shell: detectShell(),
    cwd,
    date: localDate(new Date()),
    // The prompt only needs the branch and the dirty count; sync state stays in the UI.
    git: git ? { branch: git.branch, dirtyCount: git.dirtyCount } : null
  }
}

// Fresh git state for tool-result reminders; '' when not a repo or git fails.
export async function gitFreshnessReminder(cwd: string): Promise<string> {
  const git = await new GitStatusService().get(cwd)
  if (!git) return ''
  const branch = git.branch ?? '(detached)'
  return `<system-reminder>\nGit: on ${branch}, ${git.dirtyCount} dirty file(s).\n</system-reminder>`
}
