import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react'
import { Copy, Minus, Square, X } from 'lucide-react'
import {
  toPixels,
  type RoomAction,
  type SnapSide,
  type WindowKind,
  type WindowState,
  type WorkArea
} from './window-manager'

/** Distance from a work-area edge that starts a snap preview, in px. */
const SNAP_EDGE = 14
/** Pointer travel before a press on the title bar becomes a drag. */
const DRAG_THRESHOLD = 3

interface Props {
  kind: WindowKind
  title: string
  subtitle?: string
  icon: ReactNode
  state: WindowState
  focused: boolean
  area: WorkArea
  layerRef: RefObject<HTMLDivElement | null>
  /** A session is running: a 1px accent scan line under the title bar. */
  running?: boolean
  /** The chat window cannot be closed, only minimized. */
  canClose?: boolean
  onAction: (action: RoomAction) => void
  onClose: () => void
  onSnapPreview: (side: SnapSide | null) => void
  /** A drag, resize or snap/maximize animation of this window starts or ends. */
  onInteraction?: (interacting: boolean) => void
  children: ReactNode
}

export default function ShellWindow({
  kind, title, subtitle, icon, state, focused, area, layerRef, running, canClose = true,
  onAction, onClose, onSnapPreview, onInteraction, children
}: Props) {
  const rect = toPixels(state.geom, area)
  const [dragging, setDragging] = useState(false)
  const [resizing, setResizing] = useState(false)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    lastX: number
    lastY: number
    started: boolean
    restored: boolean
  } | null>(null)
  const previewRef = useRef<SnapSide | null>(null)
  const resizeRef = useRef<{ axis: 'x' | 'y' | 'both'; lastX: number; lastY: number } | null>(null)
  const animationTimer = useRef<number | null>(null)

  useEffect(() => () => {
    if (animationTimer.current) window.clearTimeout(animationTimer.current)
  }, [])

  const finishAnimation = () => {
    if (animationTimer.current) {
      window.clearTimeout(animationTimer.current)
      animationTimer.current = null
    }
    // Release one frame after the transition so the view lands on the final rect.
    requestAnimationFrame(() => onInteraction?.(false))
  }

  // Snap/maximize/restore animate left/top/width/height; the browser view must
  // stay frozen until the frame settles. The timeout is the fallback for when no
  // transition runs (reduced motion, or a change that lands on the same rect).
  const beginAnimation = () => {
    onInteraction?.(true)
    if (animationTimer.current) window.clearTimeout(animationTimer.current)
    animationTimer.current = window.setTimeout(finishAnimation, 360)
  }

  const endAnimationSoon = () => {
    if (animationTimer.current) window.clearTimeout(animationTimer.current)
    animationTimer.current = window.setTimeout(finishAnimation, 40)
  }

  const toggleMax = () => {
    beginAnimation()
    onAction({ type: 'toggleMax', kind })
  }

  const setPreview = (side: SnapSide | null) => {
    if (previewRef.current === side) return
    previewRef.current = side
    onSnapPreview(side)
  }

  const snapSideAt = (clientX: number, clientY: number): SnapSide | null => {
    const layer = layerRef.current
    if (!layer) return null
    const bounds = layer.getBoundingClientRect()
    if (clientY - bounds.top <= SNAP_EDGE) return 'max'
    if (clientX - bounds.left <= SNAP_EDGE) return 'left'
    if (bounds.right - clientX <= SNAP_EDGE) return 'right'
    return null
  }

  const startDrag = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      started: false,
      restored: false
    }
    onInteraction?.(true)
  }

  const moveDrag = (e: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current
    if (!drag) return
    if (!drag.started) {
      if (Math.abs(e.clientX - drag.startX) < DRAG_THRESHOLD && Math.abs(e.clientY - drag.startY) < DRAG_THRESHOLD) return
      drag.started = true
      setDragging(true)
    }
    // A maximized/snapped window drops to its previous size under the cursor on
    // the first real movement, then follows the pointer like a normal window.
    if (!drag.restored && state.mode !== 'normal') {
      drag.restored = true
      const layer = layerRef.current
      const bounds = layer?.getBoundingClientRect()
      onAction({ type: 'dragStartFromMax', kind, cursorX: drag.startX - (bounds?.left ?? 0) })
    }
    const dx = e.clientX - drag.lastX
    const dy = e.clientY - drag.lastY
    drag.lastX = e.clientX
    drag.lastY = e.clientY
    if (dx || dy) onAction({ type: 'move', kind, dx, dy })
    setPreview(snapSideAt(e.clientX, e.clientY))
  }

  const endDrag = (e: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current
    if (!drag) return
    dragRef.current = null
    setDragging(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    const side = previewRef.current
    if (drag.started && side) {
      // The snap animates into place: stay frozen until that transition ends.
      onAction({ type: 'snap', kind, side })
      beginAnimation()
    } else {
      onInteraction?.(false)
    }
    setPreview(null)
  }

  const startResize = (axis: 'x' | 'y' | 'both') => (e: ReactPointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0 || state.mode !== 'normal') return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    resizeRef.current = { axis, lastX: e.clientX, lastY: e.clientY }
    setResizing(true)
    onInteraction?.(true)
  }

  const moveResize = (e: ReactPointerEvent<HTMLSpanElement>) => {
    const resize = resizeRef.current
    if (!resize) return
    const dw = resize.axis === 'y' ? 0 : e.clientX - resize.lastX
    const dh = resize.axis === 'x' ? 0 : e.clientY - resize.lastY
    resize.lastX = e.clientX
    resize.lastY = e.clientY
    if (dw || dh) onAction({ type: 'resize', kind, dw, dh })
  }

  const endResize = (e: ReactPointerEvent<HTMLSpanElement>) => {
    resizeRef.current = null
    setResizing(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    onInteraction?.(false)
  }

  const resizeHandlers = (axis: 'x' | 'y' | 'both') => ({
    onPointerDown: startResize(axis),
    onPointerMove: moveResize,
    onPointerUp: endResize,
    onPointerCancel: endResize
  })

  return (
    <section
      className={[
        'shell-window',
        `shell-window-${state.mode}`,
        focused ? 'focused' : '',
        dragging ? 'dragging' : '',
        resizing ? 'resizing' : '',
        state.minimized ? 'minimized' : ''
      ].filter(Boolean).join(' ')}
      style={{
        left: rect.x,
        top: rect.y,
        width: rect.w,
        height: rect.h,
        zIndex: state.z
      }}
      data-kind={kind}
      onPointerDownCapture={() => { if (!focused) onAction({ type: 'focus', kind }) }}
      onTransitionEnd={e => {
        if (e.target !== e.currentTarget) return
        if (e.propertyName !== 'left' && e.propertyName !== 'top' && e.propertyName !== 'width' && e.propertyName !== 'height') return
        endAnimationSoon()
      }}
    >
      <header
        className="shell-window-bar"
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={toggleMax}
      >
        <span className={`shell-window-icon app-${kind}`}>{icon}</span>
        <span className="shell-window-title">{title}</span>
        {subtitle && <span className="shell-window-sub">{subtitle}</span>}
        <div
          className="shell-window-actions"
          onPointerDown={e => e.stopPropagation()}
          onDoubleClick={e => e.stopPropagation()}
        >
          <button
            type="button"
            className="shell-window-btn"
            title="Minimize"
            aria-label="Minimize window"
            onClick={() => onAction({ type: 'minimize', kind })}
          >
            <Minus size={8} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="shell-window-btn"
            title={state.mode === 'max' ? 'Restore' : 'Maximize'}
            aria-label={state.mode === 'max' ? 'Restore window' : 'Maximize window'}
            onClick={toggleMax}
          >
            {state.mode === 'max' ? <Copy size={8} aria-hidden="true" /> : <Square size={8} aria-hidden="true" />}
          </button>
          {canClose && (
            <button
              type="button"
              className="shell-window-btn shell-window-btn-close"
              title="Close"
              aria-label="Close window"
              onClick={onClose}
            >
              <X size={8} aria-hidden="true" />
            </button>
          )}
        </div>
      </header>
      {running && <div className="shell-window-scan" aria-hidden="true" />}
      <div className="shell-window-body">{children}</div>
      {state.mode === 'normal' && !state.minimized && (
        <>
          <span className="shell-window-resize shell-window-resize-right" {...resizeHandlers('x')} />
          <span className="shell-window-resize shell-window-resize-bottom" {...resizeHandlers('y')} />
          <span className="shell-window-resize shell-window-resize-corner" {...resizeHandlers('both')} />
        </>
      )}
    </section>
  )
}
