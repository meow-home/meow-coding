import type { TerminalInfo } from '@shared/types'

export type TerminalRoute =
  | { kind: 'write'; id: string }
  | { kind: 'restart'; id: string }
  | { kind: 'create' }

/**
 * Where a command from the chat goes: the active terminal when it is running, else the first running one,
 * else the active (or first) exited terminal after a restart, else a new terminal.
 */
export function pickTerminalForCommand(terminals: TerminalInfo[], activeId: string | null): TerminalRoute {
  const running = terminals.filter(t => t.status === 'running')
  const live = running.find(t => t.id === activeId) ?? running[0]
  if (live) return { kind: 'write', id: live.id }
  const exited = terminals.find(t => t.id === activeId) ?? terminals[0]
  if (exited) return { kind: 'restart', id: exited.id }
  return { kind: 'create' }
}
