import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Check, ChevronDown, ChevronRight, Loader2, Square, Trash2 } from '../icons'
import type { AgentStatus, AlertLevel, BackgroundProcInfo, ChatMessage, MonitorInfo, TaskHistoryRow } from '@shared/types'
import ConfirmDialog from '../ConfirmDialog'
import type { SubagentOverlayItem } from '../chat/SubagentOverlay'
import { formatDuration, subagentParts, subagentRoleLabel, subagentTitle } from '../chat/subagent-model'
import { describeRunning, stripCdPrefix, summarizeCalls } from '../chat/toolSummary'
import { useSubagents } from '../chat/subagentStore'
import { t, useT } from '../../i18n'

/** One session of the panel's project. Only `background` ones become rows: the
 *  session the user is looking at is already on screen behind the panel. */
export interface TasksPanelSession {
  id: string
  name: string
  cwd: string
  mode?: string
  model?: string
  parentAgentId?: string
  status: AgentStatus
  alert: AlertLevel
  exitCode: number | null
  lastOutputAt: number | null
  background: boolean
}

interface Props {
  agentId: string
  sessions: TasksPanelSession[]
  /** A request from the chat's background tasks card to open one row. */
  focus?: { monitorId?: string; subagentId?: string; shellId?: string; seq: number } | null
  onFocusApplied?: () => void
  onOpenSession: (id: string) => void
  onStopSession: (id: string) => void
  onRemoveSession: (id: string) => void
  /** Opens a sub-agent's own pane (the "View transcript" link). */
  onOpenSubagent: (item: SubagentOverlayItem) => void
}

type TaskRow =
  | { kind: 'subagent'; key: string; live: boolean; item: SubagentOverlayItem }
  | { kind: 'session'; key: string; live: boolean; session: TasksPanelSession }
  | { kind: 'shell'; key: string; live: boolean; shell: BackgroundProcInfo }
  | { kind: 'monitor'; key: string; live: boolean; monitor: MonitorInfo }
  // A shell or watch the app no longer holds in memory: read from the stored
  // task history, so a restart does not erase what the session ran.
  | { kind: 'history'; key: string; live: false; row: TaskHistoryRow }

function ago(at: number | null | undefined, now: number): string {
  if (!at) return '—'
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 60) return t('{n}s ago', { n: s })
  const m = Math.floor(s / 60)
  if (m < 60) return t('{n}m ago', { n: m })
  const h = Math.floor(m / 60)
  return h < 24 ? t('{n}h ago', { n: h }) : t('{n}d ago', { n: Math.floor(h / 24) })
}

function clock(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function rowLabel(row: TaskRow): string {
  if (row.kind === 'subagent') return subagentTitle(row.item)
  if (row.kind === 'session') return row.session.name
  if (row.kind === 'shell') return `bash · ${stripCdPrefix(row.shell.command)}`
  if (row.kind === 'history') {
    const command = row.row.detail?.command
    return row.row.kind === 'shell' && typeof command === 'string' ? `bash · ${stripCdPrefix(command)}` : row.row.label
  }
  return row.monitor.label
}

/** Elapsed time while live, total time once over. A task that is over without a
 *  recorded end (the app was closed while it ran) has no known duration. */
function runTime(live: boolean, startedAt: number | undefined, endedAt: number | undefined, now: number): string {
  const end = endedAt ?? (live ? now : undefined)
  return end === undefined || startedAt === undefined ? '—' : formatDuration(end - startedAt, t)
}

/** The right-hand time of a row. */
function rowTime(row: TaskRow, now: number): string {
  if (row.kind === 'subagent') {
    return runTime(row.live, row.item.startedAt ?? (row.live ? now : undefined), row.item.endedAt, now)
  }
  if (row.kind === 'session') {
    const s = row.session
    return s.status === 'running' || s.status === 'spawning'
      ? t('active {ago}', { ago: ago(s.lastOutputAt, now) })
      : ago(s.lastOutputAt, now)
  }
  if (row.kind === 'shell') return runTime(row.live, row.shell.startedAt, row.shell.endedAt, now)
  if (row.kind === 'history') return runTime(false, row.row.startedAt, row.row.endedAt, now)
  return runTime(row.live, row.monitor.startedAt, row.monitor.resolvedAt, now)
}

/** Last two messages of a background session — the row's "content" while it runs. */
function SessionPreview({ agentId }: { agentId: string }) {
  const t = useT()
  const [messages, setMessages] = useState<ChatMessage[] | null>(null)

  useEffect(() => {
    let alive = true
    setMessages(null)
    void window.api.listChatMessages(agentId)
      .then(list => { if (alive) setMessages(list.slice(-2)) })
      .catch(() => { if (alive) setMessages([]) })
    return () => { alive = false }
  }, [agentId])

  if (!messages) return <div className="tasks-preview tasks-preview-empty">{t('Loading…')}</div>
  if (messages.length === 0) return <div className="tasks-preview tasks-preview-empty">{t('No messages yet.')}</div>
  return (
    <div className="tasks-preview">
      {messages.map(m => (
        <div key={m.id} className="tasks-msg">
          <span className={`tasks-msg-role${m.role === 'assistant' ? ' assistant' : ''}`}>
            {m.role === 'assistant' ? 'meow' : t('you')}
          </span>
          <span className="tasks-msg-text">{m.displayText ?? m.text}</span>
        </div>
      ))}
    </div>
  )
}

const RECENT_STEPS = 4

/** The newest steps of a sub-agent; the last one of a live run has no end yet. */
function SubagentSteps({ item }: { item: SubagentOverlayItem }) {
  const t = useT()
  const steps = subagentParts(item).filter(part => part.kind === 'tool')
  if (steps.length === 0) return null
  const hidden = steps.length - RECENT_STEPS
  return (
    <div className="tasks-steps">
      {hidden > 0 && <div className="tasks-step-more">{t('{count} earlier step(s)', { count: hidden })}</div>}
      {steps.slice(-RECENT_STEPS).map(step => {
        const live = item.state === 'running' && step.endedAt === undefined
        return (
          <div key={step.id} className={`tasks-step${live ? ' live' : ''}`}>
            {live
              ? <Loader2 size={12} className="spinning" aria-hidden="true" />
              : <Check size={12} aria-hidden="true" />}
            <span className="tasks-step-cmd">{live ? describeRunning(step.call) : summarizeCalls([step.call])}</span>
          </div>
        )
      })}
    </div>
  )
}

/** Output of one background shell, live while it runs. Mounted only while its row is open, so
 *  the subscription follows the row exactly (no polling while collapsed). */
function ShellOutput({ id, live }: { id: string; live: boolean }) {
  const t = useT()
  const [output, setOutput] = useState('')
  const preRef = useRef<HTMLPreElement>(null)

  useEffect(() => {
    let alive = true
    setOutput('')
    void window.api.backgroundProcSubscribe(id).then(res => { if (alive && res) setOutput(res.backlog) })
    const offData = window.api.onBackgroundProcData(e => { if (e.id === id) setOutput(prev => prev + e.chunk) })
    return () => {
      alive = false
      offData()
      void window.api.backgroundProcUnsubscribe(id)
    }
  }, [id])

  useEffect(() => {
    const el = preRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [output])

  return (
    <>
      <div className="tasks-block-label">
        <span>{t('Output')}</span>
        {live && <span className="tasks-live"><span className="tasks-dot run" aria-hidden="true" />{t('live')}</span>}
        <span className="tasks-block-spacer" />
        <button className="tasks-mini" onClick={() => void navigator.clipboard.writeText(output)}>{t('Copy')}</button>
      </div>
      <pre ref={preRef} className="tasks-output">{output || t('(no output yet)')}</pre>
    </>
  )
}

/**
 * The session's Tasks pane (right-hand column): background sub-agents, background
 * sessions, background shells, polled commands and delegations, one flat card
 * each. A card reads `label · time · stop`; clicking it expands it in place to
 * its detail (steps / last messages / live output / result) and actions. There
 * are no tabs and no badges: the list itself is the navigation, and finished
 * rows fold into one `Done N` group.
 */
export default function TasksPanel({
  agentId, sessions,
  focus, onFocusApplied, onOpenSession, onStopSession, onRemoveSession, onOpenSubagent
}: Props) {
  const t = useT()
  const subagents = useSubagents(agentId)
  const [shells, setShells] = useState<BackgroundProcInfo[]>([])
  const [monitors, setMonitors] = useState<MonitorInfo[]>([])
  const [history, setHistory] = useState<TaskHistoryRow[]>([])
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [doneOpen, setDoneOpen] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [pendingRemove, setPendingRemove] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const [nextShells, nextMonitors, nextHistory] = await Promise.all([
          window.api.backgroundProcsList(agentId),
          window.api.monitorsList(agentId),
          window.api.tasksHistory(agentId)
        ])
        if (!alive) return
        setShells(nextShells)
        setMonitors(nextMonitors)
        setHistory(Array.isArray(nextHistory) ? nextHistory : [])
      } catch {
        // Keep the last list: a transient IPC failure must not empty the sheet.
      }
    }
    void load()
    const timer = setInterval(() => void load(), 1500)
    return () => { alive = false; clearInterval(timer) }
  }, [agentId])

  useEffect(() => {
    setExpanded(new Set())
    setDoneOpen(false)
  }, [agentId])

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!focus) return
    const key = focus.subagentId ? `subagent:${focus.subagentId}`
      : focus.monitorId ? `monitor:${focus.monitorId}`
        : focus.shellId ? `shell:${focus.shellId}` : null
    if (key) setExpanded(prev => new Set(prev).add(key))
    onFocusApplied?.()
  }, [focus?.seq])

  const rows = useMemo<TaskRow[]>(() => {
    const out: TaskRow[] = []
    for (const item of subagents) {
      out.push({ kind: 'subagent', key: `subagent:${item.taskId}`, live: item.state === 'running', item })
    }
    for (const session of sessions) {
      if (!session.background) continue
      const live = session.status !== 'exited' && session.status !== 'stopped' && session.status !== 'error'
      out.push({ kind: 'session', key: `session:${session.id}`, live, session })
    }
    for (const shell of shells) {
      out.push({ kind: 'shell', key: `shell:${shell.id}`, live: shell.status === 'running', shell })
    }
    for (const monitor of monitors) {
      out.push({ kind: 'monitor', key: `monitor:${monitor.id}`, live: monitor.status === 'watching', monitor })
    }
    // Stored rows fill in what the live stores no longer hold (a previous run,
    // or a shell that ended while the app was closed).
    const liveKeys = new Set(out.map(row => row.key))
    for (const row of history) {
      const key = `${row.kind}:${row.id}`
      if (liveKeys.has(key)) continue
      out.push({ kind: 'history', key, live: false, row })
    }
    return out
  }, [subagents, sessions, shells, monitors, history])

  const activeRows = rows.filter(r => r.live)
  const doneRows = rows.filter(r => !r.live)
  const openable = useMemo(() => new Set(sessions.map(s => s.id)), [sessions])

  const toggle = (key: string) => {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  // Esc closes the open rows; the tab itself closes from the strip.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && expanded.size > 0) setExpanded(new Set())
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [expanded])

  const target = pendingRemove ? sessions.find(s => s.id === pendingRemove) ?? null : null

  /** One stop action per row kind: the card's square and the body's red action. */
  const stopRow = (row: TaskRow) => {
    if (row.kind === 'subagent') {
      if (row.item.background) void window.api.subagentCancel(agentId, row.item.taskId)
      return
    }
    if (row.kind === 'session') onStopSession(row.session.id)
    else if (row.kind === 'shell') void window.api.backgroundProcKill(row.shell.id)
    else if (row.kind === 'monitor') void window.api.monitorsCancel(row.monitor.id)
  }

  /** A foreground sub-agent is part of the parent's turn: only Stop ends it. */
  const stoppable = (row: TaskRow): boolean =>
    row.live && (row.kind !== 'subagent' || Boolean(row.item.background))

  const stopTitle = (row: TaskRow): string =>
    row.kind === 'subagent' ? t('Stop sub-agent')
      : row.kind === 'session' ? t('Stop session')
        : row.kind === 'shell' ? t('Kill process') : t('Stop watching')

  const stopAll = () => {
    for (const row of activeRows) if (stoppable(row)) stopRow(row)
  }

  const renderRow = (row: TaskRow) => {
    const isOpen = expanded.has(row.key)
    const bodyId = `tasks-body-${row.key.replace(':', '-')}`
    return (
      <div className={`tcard${isOpen ? ' open' : ''}${row.kind === 'session' && row.session.alert !== 'normal' ? ' attention' : ''}`} key={row.key}>
        <div
          className="tcard-row"
          role="button"
          tabIndex={0}
          aria-expanded={isOpen}
          aria-controls={bodyId}
          title={rowLabel(row)}
          onClick={() => toggle(row.key)}
          onKeyDown={e => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(row.key) }
          }}
        >
          <span className="tcard-label">{rowLabel(row)}</span>
          <span className="tcard-caret" aria-hidden="true"><ChevronDown size={12} /></span>
          <span className="tcard-time">{rowTime(row, now)}</span>
          {stoppable(row) && (
            <button
              className="tcard-stop"
              title={stopTitle(row)}
              aria-label={stopTitle(row)}
              onClick={e => { e.stopPropagation(); stopRow(row) }}
            >
              <Square size={9} fill="currentColor" aria-hidden="true" />
            </button>
          )}
        </div>

        {isOpen && (
          <div className="tcard-body" id={bodyId}>
            {row.kind === 'subagent' && (
              <>
                <div className="tasks-meta-line">
                  {subagentRoleLabel(row.item.subagentType)}
                  <span className="tasks-meta-sep">·</span>
                  {row.item.model ?? t('default model')}
                  <span className="tasks-meta-sep">·</span>
                  {row.item.background ? t('Background') : t('Foreground')}
                  <span className="tasks-meta-sep">·</span>
                  {row.item.taskId.slice(0, 8)}
                </div>
                <SubagentSteps item={row.item} />
                <button className="tcard-link" onClick={() => onOpenSubagent(row.item)}>
                  {t('View transcript')}
                  <ArrowRight size={11} aria-hidden="true" />
                </button>
              </>
            )}

            {row.kind === 'session' && (
              <>
                <div className="tasks-meta-line">
                  <b>{row.session.mode ?? 'build'}</b>
                  <span className="tasks-meta-sep">·</span>
                  {row.session.model ?? t('default model')}
                  <span className="tasks-meta-sep">·</span>
                  {row.session.cwd}
                  <span className="tasks-meta-sep">·</span>
                  {row.session.id.slice(0, 8)}
                </div>
                <div className="tasks-block-label">{t('Last messages')}</div>
                <SessionPreview agentId={row.session.id} />
                <div className="tasks-actions">
                  <button className="tasks-act primary" onClick={() => onOpenSession(row.session.id)}>
                    <ArrowRight size={11} aria-hidden="true" />
                    {row.live ? t('Open session') : t('Open transcript')}
                  </button>
                  {row.live && (
                    <button className="tasks-act stop" onClick={() => onStopSession(row.session.id)}>
                      <Square size={10} aria-hidden="true" />
                      {t('Stop')}
                    </button>
                  )}
                  <button className="tasks-act danger" onClick={() => setPendingRemove(row.session.id)}>
                    <Trash2 size={11} aria-hidden="true" />
                    {t('Delete')}
                  </button>
                </div>
              </>
            )}

            {row.kind === 'shell' && (
              <>
                <dl className="tasks-kv">
                  <dt>{t('Command')}</dt><dd>{row.shell.command}</dd>
                  <dt>CWD</dt><dd>{row.shell.cwd}</dd>
                  {row.shell.startedAt ? (
                    <>
                      <dt>{t('Started')}</dt><dd>{clock(row.shell.startedAt)} · {ago(row.shell.startedAt, now)}</dd>
                    </>
                  ) : null}
                  {row.shell.endedAt !== undefined && (
                    <>
                      <dt>{t('Finished')}</dt><dd>{clock(row.shell.endedAt)} · {ago(row.shell.endedAt, now)}</dd>
                    </>
                  )}
                  {row.shell.status === 'exited' && (
                    <>
                      <dt>Exit</dt><dd>{row.shell.exitCode ?? '?'}</dd>
                    </>
                  )}
                </dl>
                <ShellOutput id={row.shell.id} live={row.live} />
                <div className="tasks-actions">
                  {row.live && (
                    <button className="tasks-act stop" onClick={() => void window.api.backgroundProcKill(row.shell.id)}>
                      <Square size={10} aria-hidden="true" />
                      {t('Kill process')}
                    </button>
                  )}
                </div>
              </>
            )}

            {row.kind === 'monitor' && (
              <>
                <dl className="tasks-kv">
                  <dt>{t('Kind')}</dt><dd>{row.monitor.cliAgentId ? t('antigravity delegation') : row.monitor.kind === 'poll' ? t('polled command') : row.monitor.kind === 'delegation' ? t('delegation') : t('background shell')}</dd>
                  <dt>{t('Until')}</dt><dd>{row.monitor.until || '—'}</dd>
                  <dt>{t('Started')}</dt><dd>{clock(row.monitor.startedAt)} · {ago(row.monitor.startedAt, now)}</dd>
                  <dt>Session</dt><dd>{row.monitor.sessionId.slice(0, 8)}</dd>
                  {row.monitor.status === 'resolved' && (
                    <>
                      <dt>{t('Finished')}</dt>
                      <dd>{row.monitor.resolvedAt ? `${clock(row.monitor.resolvedAt)} · ${ago(row.monitor.resolvedAt, now)}` : '—'}</dd>
                    </>
                  )}
                </dl>
                {row.monitor.status === 'resolved' && (
                  <>
                    <div className="tasks-block-label">{t('Result')}</div>
                    <div className={`tasks-result${row.monitor.reason === 'timeout' ? ' warn' : ''}`}>
                      {row.monitor.detail || row.monitor.reason || '—'}
                    </div>
                  </>
                )}
                <div className="tasks-actions">
                  <button
                    className={`tasks-act${row.live ? ' stop' : ''}`}
                    onClick={() => void window.api.monitorsCancel(row.monitor.id)}
                  >
                    {row.live ? t('Stop watching') : t('Dismiss')}
                  </button>
                  {row.monitor.kind === 'delegation' && openable.has(row.monitor.targetId) && (
                    <button className="tasks-act" onClick={() => onOpenSession(row.monitor.targetId)}>
                      {t('Open session')}
                    </button>
                  )}
                </div>
              </>
            )}

            {row.kind === 'history' && (
              <>
                <dl className="tasks-kv">
                  <dt>{t('Kind')}</dt>
                  <dd>
                    {row.row.kind === 'shell'
                      ? t('background shell')
                      : row.row.detail?.monitorKind === 'delegation'
                        ? t('delegation')
                        : row.row.detail?.monitorKind === 'poll' ? t('polled command') : t('background shell')}
                  </dd>
                  {typeof row.row.detail?.command === 'string' && (
                    <>
                      <dt>{t('Command')}</dt><dd>{row.row.detail.command}</dd>
                    </>
                  )}
                  {typeof row.row.detail?.cwd === 'string' && (
                    <>
                      <dt>CWD</dt><dd>{row.row.detail.cwd}</dd>
                    </>
                  )}
                  {typeof row.row.detail?.until === 'string' && (
                    <>
                      <dt>{t('Until')}</dt><dd>{row.row.detail.until || '—'}</dd>
                    </>
                  )}
                  <dt>{t('Started')}</dt><dd>{clock(row.row.startedAt)} · {ago(row.row.startedAt, now)}</dd>
                  {row.row.endedAt !== undefined && (
                    <>
                      <dt>{t('Finished')}</dt><dd>{clock(row.row.endedAt)} · {ago(row.row.endedAt, now)}</dd>
                    </>
                  )}
                  {row.row.kind === 'shell' && row.row.detail?.exitCode !== undefined && (
                    <>
                      <dt>Exit</dt><dd>{String(row.row.detail.exitCode ?? '?')}</dd>
                    </>
                  )}
                </dl>
                {typeof row.row.detail?.result === 'string' && row.row.detail.result !== '' && (
                  <>
                    <div className="tasks-block-label">{t('Result')}</div>
                    <div className="tasks-result">{row.row.detail.result}</div>
                  </>
                )}
              </>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <section className="tasks-panel" aria-label={t('Background tasks')}>
      <div className="tasks-body">
        {rows.length === 0 && (
          <div className="tasks-empty">
            {t('Nothing runs in the background — sub-agents, shells, polls and sessions show up here.')}
          </div>
        )}
        {activeRows.length > 0 && (
          <>
            <div className="tasks-group-head">
              <span className="tasks-group-label">{t('Running')}</span>
              <span className="tasks-group-count">{activeRows.length}</span>
              <button className="tasks-group-action" onClick={stopAll}>{t('Stop all')}</button>
            </div>
            {activeRows.map(renderRow)}
          </>
        )}
        {doneRows.length > 0 && (
          <>
            <button className="tasks-done-toggle" aria-expanded={doneOpen} onClick={() => setDoneOpen(v => !v)}>
              <span>{t('Done')}</span>
              <span className="tasks-group-count">{doneRows.length}</span>
              <ChevronRight size={12} aria-hidden="true" className={doneOpen ? 'tasks-done-caret open' : 'tasks-done-caret'} />
            </button>
            {doneOpen && doneRows.map(renderRow)}
          </>
        )}
      </div>

      {target && (
        <ConfirmDialog
          title={t('Delete session')}
          message={t('Delete session "{name}"? This cannot be undone.', { name: target.name })}
          confirmLabel={t('Delete')}
          onConfirm={() => { onRemoveSession(target.id); setPendingRemove(null) }}
          onCancel={() => setPendingRemove(null)}
        />
      )}
    </section>
  )
}
