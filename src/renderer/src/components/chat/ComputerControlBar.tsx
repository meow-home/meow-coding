import { useEffect, useState } from 'react'
import type { ComputerState } from '@shared/types'
import { useT } from '../../i18n'

const IDLE: ComputerState = { apps: [], fullControl: false }

/** Shown above the composer while the session uses desktop apps or controls the screen. */
export default function ComputerControlBar({ agentId }: { agentId: string }) {
  const t = useT()
  const [{ apps, fullControl }, setState] = useState<ComputerState>(IDLE)

  useEffect(() => {
    let current = true
    setState(IDLE)
    const off = window.api.onComputerState(e => {
      if (e.agentId !== agentId) return
      current = false
      setState(e)
    })
    // An event that arrives first is newer than this answer.
    void window.api.getComputerStatus(agentId).then(state => { if (current) setState(state) })
    return () => {
      current = false
      off()
    }
  }, [agentId])

  if (apps.length === 0 && !fullControl) return null
  return (
    <div className="computer-bar" role="status">
      <span className="computer-bar-text">{fullControl ? t('Meow is controlling your computer. Press Esc to stop.') : t('Meow is using {app}', { app: apps.join(', ') })}</span>
      <button type="button" className="btn danger" onClick={() => void window.api.stopComputer(agentId)}>{t('Stop')}</button>
    </div>
  )
}
