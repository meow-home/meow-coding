import { memo, useEffect, useState } from 'react'
import { Check, ChevronRight, Copy, Square, X } from '../icons'
import type { ChatNotice } from '@shared/types'
import { stripCdPrefix } from './toolSummary'
import { useT } from '../../i18n'

type ShellNotice = Extract<ChatNotice, { kind: 'background-shell' }>

interface Props {
  notice: ShellNotice
  /** Opens the Tasks pane on this shell's row. */
  onOpenTasks?: (shellId: string) => void
}

function StatusMark({ exitCode }: { exitCode: number | null }) {
  if (exitCode === null) return <Square className="chat-bg-shell-mark" size={11} aria-hidden="true" />
  return exitCode === 0
    ? <Check className="chat-bg-shell-mark" size={12} aria-hidden="true" />
    : <X className="chat-bg-shell-mark" size={12} aria-hidden="true" />
}

/**
 * One finished background shell as a feed row: status mark, the command on one
 * line, its exit code. Opening it shows the full command and the shell's own
 * output (read from the background-process store, not from the transcript), so
 * the raw `[background bash …]` sentence the model needs never reaches the feed.
 */
export default memo(function BackgroundShellCard({ notice, onOpenTasks }: Props) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [output, setOutput] = useState('')
  const [missing, setMissing] = useState(false)

  const statusClass = notice.exitCode === null ? 'stopped' : notice.exitCode === 0 ? 'ok' : 'failed'

  // Subscribe only while the row is open: a closed row costs no IPC, and the
  // store keeps an exited shell's buffer for a few minutes after it ends.
  useEffect(() => {
    if (!open) return
    let alive = true
    setMissing(false)
    void window.api.backgroundProcSubscribe(notice.shellId).then(res => {
      if (!alive) return
      if (!res) { setMissing(true); return }
      setOutput(res.backlog)
    }).catch(() => { if (alive) setMissing(true) })
    const off = window.api.onBackgroundProcData(e => {
      if (e.id === notice.shellId) setOutput(prev => prev + e.chunk)
    })
    return () => {
      alive = false
      if (typeof off === 'function') off()
      void window.api.backgroundProcUnsubscribe(notice.shellId)
    }
  }, [open, notice.shellId])

  const meta = notice.exitCode === null ? t('stopped') : t('exit {code}', { code: notice.exitCode })

  return (
    <div className={`chat-bg-shell status-${statusClass}${open ? ' open' : ''}`}>
      <button
        className="chat-bg-shell-head"
        aria-expanded={open}
        title={notice.command}
        onClick={() => setOpen(v => !v)}
      >
        <span className="chat-bg-shell-icon"><StatusMark exitCode={notice.exitCode} /></span>
        <span className="chat-bg-shell-badge">{t('Background command')}</span>
        <span className="chat-bg-shell-cmd">{stripCdPrefix(notice.command)}</span>
        <span className="chat-bg-shell-meta">{meta}</span>
        <ChevronRight className="chat-bg-shell-chevron" aria-hidden="true" />
      </button>
      {open && (
        <div className="chat-bg-shell-body">
          <pre className="chat-bg-shell-command">{notice.command}</pre>
          {missing
            ? <div className="chat-bg-shell-note">{t('Output is no longer available.')}</div>
            : <pre className="chat-bg-shell-output">{output || t('(no output yet)')}</pre>}
          <div className="chat-bg-shell-actions">
            <button
              className="chat-bg-shell-action"
              onClick={() => void navigator.clipboard.writeText(output)}
              disabled={missing}
            >
              <Copy size={11} aria-hidden="true" />
              {t('Copy output')}
            </button>
            {onOpenTasks && (
              <button className="chat-bg-shell-action" onClick={() => onOpenTasks(notice.shellId)}>
                {t('Open in tasks')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
})
