import { useEffect, useState } from 'react'
import { Activity, ChevronRight } from '../icons'
import type { BackgroundProcInfo, MonitorInfo } from '@shared/types'
import { useT } from '../../i18n'
import { useSubagents } from './subagentStore'

interface Props {
  agentId: string
  /** Opens the Tasks pane, where the tasks are listed and stopped. */
  onOpenPane: () => void
}

/**
 * One chat feed item saying how many background tasks the session is running
 * (sub-agents, background shells, async watches). It never lists them: the whole
 * card opens the Tasks pane. It keeps a stable position in the feed and refreshes on
 * the `monitorsChanged` push event and the sub-agent store.
 */
export default function BackgroundTasksCard({ agentId, onOpenPane }: Props) {
  const t = useT()
  const subagents = useSubagents(agentId)
  const [monitors, setMonitors] = useState<MonitorInfo[]>([])
  const [shells, setShells] = useState<BackgroundProcInfo[]>([])

  useEffect(() => {
    let alive = true
    const load = () => {
      void window.api.monitorsList(agentId).then(list => { if (alive) setMonitors(list) })
      void window.api.backgroundProcsList(agentId).then(list => { if (alive) setShells(list) })
    }
    load()
    const off = window.api.onMonitorsChanged(e => { if (e.agentId === agentId) load() })
    return () => { alive = false; off() }
  }, [agentId])

  const count =
    subagents.filter(item => item.state === 'running').length +
    shells.filter(shell => shell.status === 'running').length +
    monitors.filter(monitor => monitor.status === 'watching').length

  if (count === 0) return null

  return (
    <button type="button" className="chat-tasks" title={t('Open the Tasks pane')} onClick={() => onOpenPane()}>
      <span className="chat-tasks-icon"><Activity size={16} aria-hidden="true" /></span>
      <span className="chat-tasks-label">
        {count === 1 ? t('1 background task running') : t('{count} background tasks running', { count })}
      </span>
      <span className="chat-tasks-dot" aria-hidden="true" />
      <ChevronRight size={14} className="chat-tasks-go" aria-hidden="true" />
    </button>
  )
}
