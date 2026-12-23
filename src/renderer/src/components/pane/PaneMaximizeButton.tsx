import { Maximize2, Minimize2 } from '../icons'
import { useT } from '../../i18n'

interface Props {
  maximized: boolean
  onToggle: () => void
}

/** Lives beside the tab strip: in the title bar, or in the pane's own head (`usePaneStripInline`). */
export default function PaneMaximizeButton({ maximized, onToggle }: Props) {
  const t = useT()
  return (
    <button
      className="icon-btn"
      title={maximized ? t('Restore size') : t('Maximize')}
      aria-label={maximized ? t('Restore size') : t('Maximize pane')}
      aria-pressed={maximized}
      onClick={onToggle}
    >
      {maximized ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
    </button>
  )
}
