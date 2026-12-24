import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Copy, Minus, PanelLeft, SquareOutline, X } from './icons'
import logoMark from '../assets/logo-mark.png'
import { useT } from '../i18n'

function MinimizeIcon() {
  return <Minus size={10} aria-hidden="true" />
}

function MaximizeIcon() {
  return <SquareOutline size={10} aria-hidden="true" />
}

function RestoreIcon() {
  return <Copy size={10} aria-hidden="true" />
}

function CloseIcon() {
  return <X size={10} aria-hidden="true" />
}

interface Props {
  sidebarCollapsed?: boolean
  onToggleSidebar?: () => void
  onMouseEnterBrand?: () => void
  onMouseLeaveBrand?: () => void
  /** The active session's title + menu, seated between the brand and the tools. */
  session?: ReactNode
  /** The right-side panel buttons. */
  tools?: ReactNode
  /** The pane is open: render the slot its tab strip portals into (the pane sizes the slot itself). */
  paneOpen?: boolean
  /** Receives the slot element the pane portals its tab strip into. */
  paneHostRef?: (el: HTMLDivElement | null) => void
}

export default function TitleBar({
  sidebarCollapsed, onToggleSidebar,
  onMouseEnterBrand, onMouseLeaveBrand, session, tools, paneOpen = false, paneHostRef
}: Props) {
  const t = useT()
  const platform = window.api.platform
  const showCustomControls = platform === 'linux'
  const [maximized, setMaximized] = useState(false)
  const barRef = useRef<HTMLDivElement>(null)

  // Windows draws min/max/close in an OS strip whose height we set: keep it equal to the bar as
  // rendered (it scales with the root font size) and stop clear of the hairline under it. The strip
  // is painted over the page and rounded up to a whole device pixel, so a height ending exactly at
  // the hairline still swallows it under the buttons — one extra pixel of clearance keeps the line
  // whole (the sliver left behind shows the bar's own surface, which is the strip's color).
  useEffect(() => {
    const bar = barRef.current
    if (platform !== 'win32' || !bar) return
    const report = () => {
      const border = parseFloat(getComputedStyle(bar).borderBottomWidth) || 0
      void window.api.setTitleBarHeight(Math.floor(bar.getBoundingClientRect().height - border) - 1)
    }
    report()
    const ro = new ResizeObserver(report)
    ro.observe(bar)
    return () => ro.disconnect()
  }, [platform])

  useEffect(() => {
    if (!showCustomControls) return
    void window.api.isWindowMaximized().then(setMaximized)
    return window.api.onWindowMaximizedChange(e => setMaximized(e.maximized))
  }, [showCustomControls])

  return (
    <div
      ref={barRef}
      className={`title-bar title-bar-${platform}${paneOpen ? ' pane-open' : ''}`}
      onDoubleClick={() => { if (showCustomControls) void window.api.toggleMaximizeWindow() }}
    >
      <div
        className={`title-bar-brand ${sidebarCollapsed ? 'collapsed' : ''}`}
        onMouseEnter={onMouseEnterBrand}
        onMouseLeave={onMouseLeaveBrand}
      >
        <img src={logoMark} className="title-bar-logo" alt="" />
        {onToggleSidebar && (
          <button
            className={`sidebar-toggle ${sidebarCollapsed ? 'collapsed' : ''}`}
            title={sidebarCollapsed ? t('Expand sidebar') : t('Collapse sidebar')}
            aria-label={sidebarCollapsed ? t('Expand sidebar') : t('Collapse sidebar')}
            onClick={onToggleSidebar}
          >
            <PanelLeft size={14} aria-hidden="true" />
          </button>
        )}
      </div>
      {session}
      {paneOpen && (
        <div className="title-bar-pane" ref={paneHostRef} onDoubleClick={e => e.stopPropagation()} />
      )}
      <div className="title-bar-right">
        {tools}
        {showCustomControls && (
          <div className="title-bar-controls" onDoubleClick={e => e.stopPropagation()}>
            <button className="title-bar-btn" aria-label={t('Minimize')} onClick={() => void window.api.minimizeWindow()}>
              <MinimizeIcon />
            </button>
            <button
              className="title-bar-btn"
              aria-label={maximized ? t('Restore') : t('Maximize')}
              onClick={() => void window.api.toggleMaximizeWindow()}
            >
              {maximized ? <RestoreIcon /> : <MaximizeIcon />}
            </button>
            <button className="title-bar-btn title-bar-btn-close" aria-label={t('Close')} onClick={() => void window.api.closeWindow()}>
              <CloseIcon />
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
