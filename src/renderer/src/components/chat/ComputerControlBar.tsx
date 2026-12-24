import { useEffect, useState } from 'react'
import { useT } from '../../i18n'

/** Shown above the composer while the session holds a window of a desktop app. */
export default function ComputerControlBar({ agentId }: { agentId: string }) {
  const t = useT()
  const [apps, setApps] = useState<string[]>([])

  useEffect(() => {
    let current = true
    setApps([])
    const off = window.api.onComputerState(e => {
      if (e.agentId !== agentId) return
      current = false
      setApps(e.apps)
    })
    // An event that arrives first is newer than this answer.
    void window.api.getComputerStatus(agentId).then(state => { if (current) setApps(state.apps) })
    return () => {
      current = false
      off()
    }
  }, [agentId])

  if (apps.length === 0) return null
  return (
    <div className="computer-bar" role="status">
      <span className="computer-bar-text">{t('Meow is using {app}', { app: apps.join(', ') })}</span>
      <button type="button" className="btn danger" onClick={() => void window.api.stopComputer(agentId)}>{t('Stop')}</button>
    </div>
  )
}
