import type { BgExitInfo } from './background-process-store'
import type { ChatMessage, ChatNotice } from '../../shared/types'

export interface BackgroundExitDeps {
  appendMessage: (sessionId: string, text: string, notice: ChatNotice) => ChatMessage
  notify?: (info: BgExitInfo) => void
  isRunning: (agentId: string) => boolean
  wake: (agentId: string, text: string) => void
  /** Pushes the appended row to the renderer so it shows without a reload. */
  appended?: (agentId: string, message: ChatMessage) => void
}

export function backgroundExitMessage(info: BgExitInfo): string {
  const status = info.exitCode === null ? 'was stopped' : `exited (code ${info.exitCode})`
  return `[background bash ${info.id}] \`${info.command}\` ${status}. ` +
    `Read its output with bash_output({ id: "${info.id}" }).`
}

/** What the feed renders in place of the message text: shell id, command, status. */
export function backgroundShellNotice(info: BgExitInfo): ChatNotice {
  return { kind: 'background-shell', shellId: info.id, command: info.command, exitCode: info.exitCode }
}

export function handleBackgroundExit(info: BgExitInfo, deps: BackgroundExitDeps): void {
  const message = deps.appendMessage(info.sessionId, backgroundExitMessage(info), backgroundShellNotice(info))
  deps.appended?.(info.agentId, message)
  deps.notify?.(info)
  // Auto-wake only when the agent is idle; a mid-turn agent picks the message
  // up on its next step, and the drainQueue guard would ignore a wake anyway.
  if (!deps.isRunning(info.agentId)) {
    deps.wake(
      info.agentId,
      `A background shell (${info.id}) just finished. If it is relevant, read its output with bash_output and continue.`
    )
  }
}
