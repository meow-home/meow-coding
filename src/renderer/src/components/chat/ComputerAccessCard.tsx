import { useEffect, useId, useRef } from 'react'
import type { ComputerAccessRequest, ComputerTier } from '@shared/types'
import { useT } from '../../i18n'

interface Props {
  request: ComputerAccessRequest
  onAnswer(allow: boolean): void
}

const TIER_LABEL: Record<ComputerTier, string> = {
  view: 'View only',
  click: 'Click only',
  full: 'Full access'
}

/**
 * Asks whether the session may use desktop apps. Unlike the permission prompt it has
 * no shortcut keys and starts on Deny, so a key meant for the composer cannot allow it.
 */
export default function ComputerAccessCard({ request, onAnswer }: Props) {
  const t = useT()
  const titleId = useId()
  const denyRef = useRef<HTMLButtonElement>(null)
  useEffect(() => denyRef.current?.focus(), [])

  return (
    <div className="chat-prompt computer-access" role="group" aria-labelledby={titleId}>
      <strong id={titleId} className="computer-access-title">{t(request.fullControl ? 'Let Meow control your computer?' : 'Allow Meow to use these apps?')}</strong>
      <div className="computer-access-reason">
        <span className="computer-access-by">{t('Meow says')}</span>
        <p>{request.reason}</p>
      </div>
      {request.fullControl && (
        <p className="computer-access-control">
          {t('Meow moves your mouse and types until this turn ends. It sees the apps below, the desktop, the taskbar and Start with its recent files. Press Esc at any time to stop.')}
        </p>
      )}
      {request.apps.length > 0 && <ul className="computer-access-apps">
        {request.apps.map(app => (
          <li key={app.id} title={app.id}>
            {app.icon
              ? <img className="computer-access-icon" src={app.icon} alt="" draggable={false} />
              : <span className="computer-access-icon" aria-hidden="true">{app.name.slice(0, 1).toUpperCase()}</span>}
            <span className="computer-access-name">
              {app.name}
              {app.warning && <span className="computer-access-warning">{t(app.warning)}</span>}
            </span>
            <span className={`computer-access-tier ${app.tier}`}>{t(TIER_LABEL[app.tier])}</span>
          </li>
        ))}
      </ul>}
      <div className="chat-prompt-actions">
        <button ref={denyRef} type="button" className="deny" onClick={() => onAnswer(false)}>{t('Deny')}</button>
        <button type="button" className="allow" onClick={() => onAnswer(true)}>{t(request.fullControl ? 'Let Meow take over' : 'Allow for this session')}</button>
      </div>
    </div>
  )
}
