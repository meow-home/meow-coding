import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronRight, Square } from 'lucide-react'
import type { BackgroundProcInfo, MonitorInfo } from '@shared/types'
import type { TranslateFn } from '../../i18n'
import { useT } from '../../i18n'
import { formatDuration, subagentTitle, type SubagentOverlayItem } from './subagent-model'
import { stripCdPrefix } from './toolSummary'
import { useSubagents } from './subagentStore'

interface Props {
  agentId: string
  /** Opens the Tasks pane; a row passes its own task so the pane expands it. */
  onOpenPane: (monitorId?: string, subagentId?: string, shellId?: string) => void
}

interface FeedTaskRow {
  key: string
  label: string
  startedAt: number
  endedAt?: number
  live: boolean
  monitorId?: string
  subagent?: SubagentOverlayItem
  shellId?: string
}

/**
 * One chat feed item listing what the session is running in the background —
 * sub-agents and async watches — as flat rows: label, run time, stop. It keeps a
 * stable position in the feed (never a new item per update) and refreshes on the
 * `monitorsChanged` push event and the sub-agent store, so a running task never
 * makes the transcript jump. The detail lives in the Tasks pane; a row opens it.
 */
export default function BackgroundTasksCard({ agentId, onOpenPane }: Props) {
  const t = useT()
  const subagents = useSubagents(agentId)
  const [monitors, setMonitors] = useState<MonitorInfo[]>([])
  const [shells, setShells] = useState<BackgroundProcInfo[]>([])
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    let alive = true
    const load = () => {
      void window.api.monitorsList(agentId).then(list => { if (alive) setMonitors(list) })
      void window.api.backgroundProcsList(agentId).then(list => { if (alive) setShells(list) })
    }
    load()
    const off = window.api.onMonitorsChanged(e => { if (e.agentId === agentId) load() })
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => { alive = false; off(); clearInterval(tick) }
  }, [agentId])

  const rows = useMemo<FeedTaskRow[]>(() => {
    const out: FeedTaskRow[] = []
    for (const item of subagents) {
      out.push({
        key: `subagent:${item.taskId}`,
        label: subagentTitle(item),
        startedAt: item.startedAt ?? 0,
        endedAt: item.endedAt,
        live: item.state === 'running',
        subagent: item
      })
    }
    for (const shell of shells) {
      out.push({
        key: `shell:${shell.id}`,
        label: `bash · ${stripCdPrefix(shell.command)}`,
        startedAt: shell.startedAt,
        live: shell.status === 'running',
        shellId: shell.id
      })
    }
    for (const monitor of monitors) {
      out.push({
        key: `monitor:${monitor.id}`,
        label: monitor.label,
        startedAt: monitor.startedAt,
        endedAt: monitor.resolvedAt,
        live: monitor.status === 'watching',
        monitorId: monitor.id
      })
    }
    return out
  }, [subagents, monitors, shells])

  const live = useMemo(() => rows.filter(row => row.live), [rows])
  const done = useMemo(() => rows.filter(row => !row.live), [rows])

  const stopRow = useCallback((row: FeedTaskRow) => {
    if (row.monitorId) void window.api.monitorsCancel(row.monitorId)
    else if (row.subagent?.background) void window.api.subagentCancel(agentId, row.subagent.taskId)
    else if (row.shellId) void window.api.backgroundProcKill(row.shellId)
  }, [agentId])

  const stopAll = useCallback(() => {
    for (const row of live) stopRow(row)
  }, [live, stopRow])

  // Nothing running means nothing to report: the card lives only while a task
  // runs. Finished rows still show while another runs, and stay in the Tasks
  // pane after the card is gone.
  if (live.length === 0) return null

  return (
    <section className="chat-tasks" aria-label={t('Background tasks')}>
      <div className="chat-tasks-head">
        <span className="chat-tasks-title">{t('Running')}</span>
        <span className="chat-tasks-n">{live.length}</span>
        <button className="chat-tasks-stopall" onClick={stopAll}>{t('Stop all')}</button>
      </div>

      {live.map(row => (
        <TaskRow key={row.key} row={row} now={now} t={t} onOpen={() => onOpenPane(row.monitorId, row.subagent?.taskId, row.shellId)} onStop={() => stopRow(row)} />
      ))}

      {done.length > 0 && (
        <button className="chat-tasks-done" onClick={() => onOpenPane()}>
          <span>{t('Done')}</span>
          <span className="chat-tasks-n">{done.length}</span>
          <ChevronRight size={12} aria-hidden="true" />
        </button>
      )}
    </section>
  )
}

function TaskRow({
  row, now, t, onOpen, onStop
}: {
  row: FeedTaskRow
  now: number
  t: TranslateFn
  onOpen: () => void
  onStop: () => void
}) {
  const stoppable = Boolean(row.monitorId) || Boolean(row.subagent?.background) || Boolean(row.shellId)
  return (
    <div
      className="chat-tasks-row"
      role="button"
      tabIndex={0}
      title={row.label}
      onClick={onOpen}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen() }
      }}
    >
      <span className="chat-tasks-label">{row.label}</span>
      <span className="chat-tasks-time">
        {formatDuration((row.endedAt ?? now) - row.startedAt, t)}
      </span>
      {stoppable && (
        <button
          className="chat-tasks-stop"
          title={t('Stop')}
          aria-label={t('Stop {label}', { label: row.label })}
          onClick={e => { e.stopPropagation(); onStop() }}
        >
          <Square size={9} fill="currentColor" aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
