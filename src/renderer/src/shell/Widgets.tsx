import { useEffect, useState } from 'react'
import type { TickerItem, WidgetUsage } from './session-activity'

interface Props {
  hidden: boolean
  usage: WidgetUsage
  /** Running and waiting sessions only. */
  sessions: TickerItem[]
  onJump: (item: { projectPath: string; agentId: string }) => void
}

/** Right-hand column under the windows: clock, usage and live sessions. It never
 *  takes focus — the session rows are buttons with `tabIndex={-1}`. */
export default function Widgets({ hidden, usage, sessions, onJump }: Props) {
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 15000)
    return () => clearInterval(timer)
  }, [])

  if (hidden) return null
  const max = Math.max(1, ...usage.bars)
  const bars = [...usage.bars]
  while (bars.length < 7) bars.unshift(0)

  return (
    <aside className="shell-widgets" tabIndex={-1} aria-label="Widgets">
      <div className="shell-widget">
        <h5>{dateLabel(now)}</h5>
        <div className="shell-widget-clock">{clockLabel(now)}</div>
      </div>

      <div className="shell-widget">
        <h5>Today&apos;s usage</h5>
        <div className="shell-widget-kpis">
          <div><b>{compactCount(usage.tokens)}</b><small>tokens</small></div>
          <div><b>${usage.cost.toFixed(2)}</b><small>est. cost</small></div>
        </div>
        <div className="shell-spark" aria-hidden="true">
          {bars.map((value, index) => (
            <i
              key={index}
              className={index === bars.length - 1 ? 'on' : ''}
              style={{ height: `${Math.max(8, Math.round((value / max) * 100))}%` }}
            />
          ))}
        </div>
      </div>

      <div className="shell-widget">
        <h5>Sessions</h5>
        {sessions.length === 0 ? (
          <div className="shell-widget-empty">Nothing running</div>
        ) : (
          <div className="shell-widget-sessions">
            {sessions.map(item => (
              <button
                key={item.agentId}
                type="button"
                tabIndex={-1}
                className={`shell-widget-session ${item.status}`}
                title={`${item.title} — ${item.step}`}
                onClick={() => onJump(item)}
              >
                <span className="shell-widget-dot" aria-hidden="true" />
                <span className="shell-widget-session-text">
                  <b>{item.title}</b>
                  <small>{item.step}</small>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </aside>
  )
}

function clockLabel(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function dateLabel(date: Date): string {
  return date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
}

function compactCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`
  return String(Math.round(value))
}
