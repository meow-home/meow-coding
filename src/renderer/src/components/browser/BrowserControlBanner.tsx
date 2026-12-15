import type { BrowserTabControl } from '@shared/browser-types'
import { useT } from '../../i18n'

interface Props {
  control: BrowserTabControl
  holdReason?: string
  onTakeOver: () => void
  onHandBack: () => void
}

export default function BrowserControlBanner({ control, holdReason, onTakeOver, onHandBack }: Props) {
  const t = useT()

  if (control === 'idle') return null

  if (control === 'approval') {
    return (
      <div className="browser-banner approval" role="status">
        <span className="browser-banner-text">{t('Meow is waiting for your approval in chat.')}</span>
      </div>
    )
  }

  if (control === 'user') {
    return (
      <div className="browser-banner user" role="status">
        <span className="browser-banner-text">
          {holdReason ?? t('You have control. Meow is paused on this tab.')}
        </span>
        <button className="btn small" onClick={onHandBack}>
          {holdReason ? t("I'm signed in") : t('Hand back')}
        </button>
      </div>
    )
  }

  return (
    <div className="browser-banner agent" role="status">
      <span className="browser-banner-text">{t('Meow is using this tab')}</span>
      <button className="btn small" onClick={onTakeOver}>{t('Take over')}</button>
    </div>
  )
}
