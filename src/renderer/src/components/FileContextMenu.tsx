import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { overlapsBrowserViewport, useBrowserOcclusion } from './common/useBrowserOcclusion'
import { useT } from '../i18n'

export interface FileMenuState {
  x: number
  y: number
  absPath: string
}

interface Props {
  menu: FileMenuState | null
  onClose: () => void
  showCopyPath?: boolean
}

export default function FileContextMenu({ menu, onClose, showCopyPath = false }: Props) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const [overlapsPanel, setOverlapsPanel] = useState(false)

  useLayoutEffect(() => {
    if (!menu) {
      setOverlapsPanel(false)
      return
    }
    setOverlapsPanel(overlapsBrowserViewport(ref.current?.getBoundingClientRect() ?? null))
  }, [menu])

  useBrowserOcclusion(!!menu && overlapsPanel, 'overlay')

  useEffect(() => {
    if (!menu) return
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node
      if (ref.current && !ref.current.contains(target)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', onDocClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [menu, onClose])

  if (!menu) return null
  const x = Math.min(menu.x, window.innerWidth - 230)
  const y = Math.min(menu.y, window.innerHeight - 80)
  return createPortal(
    <div ref={ref} className="right-panel-menu" style={{ position: 'fixed', left: x, top: y, zIndex: 1000 }}>
      {showCopyPath && (
        <button className="menu-item" onClick={() => { void navigator.clipboard.writeText(menu.absPath); onClose() }}>
          {t('Copy path')}
        </button>
      )}
      <button className="menu-item" onClick={() => { void window.api.openFileInEditor(menu.absPath); onClose() }}>
        {t('Open in VS Code')}
      </button>
      <button className="menu-item" onClick={() => { void window.api.showFileInFolder(menu.absPath); onClose() }}>
        {t('Reveal in Folder')}
      </button>
    </div>,
    document.body
  )
}
