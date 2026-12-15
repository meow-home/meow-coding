import { useCallback, useEffect, useMemo, useState } from 'react'
import { Activity, ChevronDown, RefreshCw, Terminal, Users, X } from 'lucide-react'
import type { MonitorInfo } from '@shared/types'
import { t, useT } from '../../i18n'

interface Props {
  agentId: string
  /** Opens the Monitors pane; a row passes its own monitor id. */
  onOpenPane: (monitorId?: string) => void
}

const KIND_ICON = { shell: Terminal, poll: RefreshCw, delegation: Users } as const

function elapsed(from: number, now: number): string {
  const s = Math.max(0, Math.round((now - from) / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function ago(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 60) return t('{n}s ago', { n: s })
  const m = Math.floor(s / 60)
  return m < 60 ? t('{n}m ago', { n: m }) : t('{n}h ago', { n: Math.floor(m / 60) })
}

/**
 * One chat feed item listing every async watch of the session — background
 * shells, polled commands and delegations. It keeps a stable position in the
 * feed (never a new item per update) and refreshes on the `monitorsChanged`
 * push event, so a running watch never makes the transcript jump.
 */
export default function BackgroundTasksCard({ agentId, onOpenPane }: Props) {
  const t = useT()
  const [tasks, setTasks] = useState<MonitorInfo[]>([])
  const [collapsed, setCollapsed] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    let alive = true
    const load = () => {
      void window.api.monitorsList(agentId).then(list => { if (alive) setTasks(list) })
    }
    load()
    const off = window.api.onMonitorsChanged(e => { if (e.agentId === agentId) load() })
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => { alive = false; off(); clearInterval(tick) }
  }, [agentId])

  const watching = useMemo(() => tasks.filter(task => task.status === 'watching'), [tasks])
  const done = useMemo(() => tasks.filter(task => task.status === 'resolved'), [tasks])

  const stop = useCallback((id: string) => {
    void window.api.monitorsCancel(id)
  }, [])

  // Nothing running means nothing to report: the card lives only while a watch
  // is active. Resolved rows still show while another watch runs, and stay in
  // the Monitors pane after the card is gone.
  if (watching.length === 0) return null

  const summary = [
    watching.length > 0 ? t('{count} running', { count: watching.length }) : null,
    done.length > 0 ? t('{count} done', { count: done.length }) : null
  ].filter(Boolean).join(' · ')

  return (
    <section className={`chat-tasks${watching.length > 0 ? ' live' : ''}${collapsed ? ' collapsed' : ''}`} aria-label={t('Background tasks')}>
      <div className="chat-tasks-head">
        <span className="chat-tasks-icon" aria-hidden="true"><Activity size={13} /></span>
        <span className="chat-tasks-title">{t('Background tasks')}</span>
        <span className="chat-tasks-summary">{summary}</span>
        <span className="chat-tasks-dots" aria-hidden="true">
          {watching.map(task => <span key={task.id} className="chat-tasks-dot run" />)}
          {done.map(task => <span key={task.id} className={`chat-tasks-dot ${task.reason === 'timeout' ? 'warn' : 'ok'}`} />)}
        </span>
        <span className="chat-tasks-right">
          <button className="chat-tasks-open" onClick={() => onOpenPane()}>{t('Open pane')}</button>
          <button
            className="chat-tasks-caret"
            aria-expanded={!collapsed}
            aria-label={collapsed ? t('Expand background tasks') : t('Collapse background tasks')}
            title={collapsed ? t('Expand') : t('Collapse')}
            onClick={() => setCollapsed(v => !v)}
          >
            <ChevronDown size={13} aria-hidden="true" />
          </button>
        </span>
      </div>
      {!collapsed && (
        <div className="chat-tasks-rows">
          {tasks.map(task => {
            const Icon = KIND_ICON[task.kind]
            const live = task.status === 'watching'
            return (
              <div
                key={task.id}
                className="chat-tasks-row"
                role="button"
                tabIndex={0}
                title={`${task.kind} ${task.id}`}
                onClick={() => onOpenPane(task.id)}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpenPane(task.id) }
                }}
              >
                <span className="chat-tasks-kind" aria-hidden="true"><Icon size={12} /></span>
                <span className="chat-tasks-name">{task.label}</span>
                <span className="chat-tasks-target">
                  {task.kind === 'delegation' ? `delegation ${task.id}` : task.kind === 'shell' ? `proc ${task.targetId}` : task.until}
                </span>
                <span className="chat-tasks-state">
                  <span className={live ? 'run' : task.reason === 'timeout' ? 'warn' : 'ok'}>
                    {live ? t('waiting') : t(task.reason ?? 'done')}
                  </span>
                  {live ? elapsed(task.startedAt, now) : ago(task.resolvedAt ?? task.startedAt, now)}
                </span>
                <button
                  className="chat-tasks-stop"
                  title={live ? t('Stop watching') : t('Dismiss')}
                  aria-label={live ? t('Stop watching {label}', { label: task.label }) : t('Dismiss {label}', { label: task.label })}
                  onClick={e => { e.stopPropagation(); stop(task.id) }}
                >
                  <X size={11} aria-hidden="true" />
                </button>
              </div>
            )
          })}
        </div>
      )}
      <div className="chat-tasks-foot">
        <span>{t("Updates live · outside this turn's steps")}</span>
        <button className="chat-tasks-link" onClick={() => onOpenPane()}>{t('Open pane →')}</button>
      </div>
    </section>
  )
}
