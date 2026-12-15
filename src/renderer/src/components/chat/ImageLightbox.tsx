import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Maximize2, X, ZoomIn, ZoomOut } from 'lucide-react'
import { useT } from '../../i18n'

interface Size { w: number; h: number }
interface Offset { x: number; y: number }

/** Zoom is a multiplier on the picture's natural size: 1 = 100%, fit = whatever fits the pane. */
export interface LightboxView { zoom: number; x: number; y: number }

export const MIN_ZOOM = 0.1
export const MAX_ZOOM = 8
/** One wheel notch. Trackpad pinch (ctrl+wheel) uses PINCH_ZOOM. */
export const ZOOM_STEP = 1.1
export const PINCH_ZOOM = 1.5
/** Gap kept between the picture and the pane edge when fitting. */
const FIT_PAD = 32

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/** Fit never upscales a small picture: a 16px icon stays 16px instead of filling the pane. */
export function fitZoom(natural: Size, box: Size): number {
  if (!natural.w || !natural.h || !box.w || !box.h) return 1
  return clamp(Math.min(1, (box.w - FIT_PAD * 2) / natural.w, (box.h - FIT_PAD * 2) / natural.h), MIN_ZOOM, MAX_ZOOM)
}

/** How far the picture may travel before an edge leaves the pane; 0 means it is centred. */
export function panLimits(natural: Size, box: Size, zoom: number): Offset {
  return {
    x: Math.max(0, (natural.w * zoom - box.w) / 2),
    y: Math.max(0, (natural.h * zoom - box.h) / 2)
  }
}

export function clampView(view: LightboxView, natural: Size, box: Size): LightboxView {
  const lim = panLimits(natural, box, view.zoom)
  return { zoom: view.zoom, x: clamp(view.x, -lim.x, lim.x), y: clamp(view.y, -lim.y, lim.y) }
}

/** Zoom by `factor` keeping the pane point under the cursor still (`point` is from the pane centre). */
export function zoomAt(view: LightboxView, factor: number, point: { x: number; y: number }, natural: Size, box: Size): LightboxView {
  const zoom = clamp(view.zoom * factor, MIN_ZOOM, MAX_ZOOM)
  const scale = zoom / view.zoom
  return clampView({ zoom, x: point.x - (point.x - view.x) * scale, y: point.y - (point.y - view.y) * scale }, natural, box)
}

interface Props {
  url: string
  onClose: () => void
}

// Full-window picture viewer for chat attachments. Wheel/pinch zooms at the pointer, drag pans,
// double-click toggles fit ⇄ actual size; the pill holds the zoom controls and the round button
// closes. Only the backdrop closes on click — the picture itself no longer swallows a stray click.
export default function ImageLightbox({ url, onClose }: Props) {
  const t = useT()
  const hostRef = useRef<HTMLDivElement | null>(null)
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const [natural, setNatural] = useState<Size | null>(null)
  const [box, setBox] = useState<Size>({ w: 0, h: 0 })
  const [view, setView] = useState<LightboxView>({ zoom: 1, x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<{ sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null)

  const fit = natural ? fitZoom(natural, box) : 1
  const zoomed = natural !== null && view.zoom > fit + 0.001

  useLayoutEffect(() => {
    const el = hostRef.current
    if (!el) return
    const measure = (): void => setBox({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // A new picture (or a pane resize) starts fitted and centred.
  useEffect(() => {
    setView({ zoom: fit, x: 0, y: 0 })
  }, [fit, url])

  useEffect(() => {
    closeRef.current?.focus()
  }, [])

  const apply = useCallback((factor: number, point: { x: number; y: number }) => {
    if (!natural) return
    setView(v => zoomAt(v, factor, point, natural, box))
  }, [natural, box])

  const reset = useCallback(() => setView({ zoom: fit, x: 0, y: 0 }), [fit])

  const actualSize = useCallback(() => {
    if (!natural) return
    setView(clampView({ zoom: 1, x: 0, y: 0 }, natural, box))
  }, [natural, box])

  const toggle = useCallback(() => {
    if (!natural) return
    setView(v => {
      if (v.zoom > fit + 0.001) return { zoom: fit, x: 0, y: 0 }
      return clampView({ zoom: fit < 0.999 ? 1 : 2, x: 0, y: 0 }, natural, box)
    })
  }, [fit, natural, box])

  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      const point = { x: e.clientX - (rect.left + rect.width / 2), y: e.clientY - (rect.top + rect.height / 2) }
      const factor = e.ctrlKey ? (e.deltaY < 0 ? PINCH_ZOOM : 1 / PINCH_ZOOM) : (e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP)
      apply(factor, point)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [apply])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const hit = e.key === 'Escape' || e.key === '+' || e.key === '=' || e.key === '-' || e.key === '_' || e.key === '0'
      if (!hit) return
      // The composer binds the same keys (Esc cancels an edit); an open viewer owns them.
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') onClose()
      else if (e.key === '0') reset()
      else if (e.key === '+' || e.key === '=') apply(ZOOM_STEP, { x: 0, y: 0 })
      else apply(1 / ZOOM_STEP, { x: 0, y: 0 })
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [apply, reset, onClose])

  useEffect(() => {
    const onMove = (e: PointerEvent): void => {
      const drag = dragRef.current
      if (!drag) return
      const dx = e.clientX - drag.sx
      const dy = e.clientY - drag.sy
      if (!drag.moved) {
        if (Math.hypot(dx, dy) < 3) return
        drag.moved = true
        setDragging(true)
      }
      if (!natural) return
      setView(v => clampView({ zoom: v.zoom, x: drag.ox + dx, y: drag.oy + dy }, natural, box))
    }
    const onUp = (e: PointerEvent): void => {
      const drag = dragRef.current
      dragRef.current = null
      setDragging(false)
      // A press that never turned into a drag is a click: only the backdrop closes.
      if (drag && !drag.moved && e.target === hostRef.current) onClose()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [natural, box, onClose])

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    if ((e.target as HTMLElement).closest('button')) return
    dragRef.current = { sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y, moved: false }
  }

  return (
    <div
      ref={hostRef}
      className={`chat-lightbox${zoomed ? ' zoomed' : ''}${dragging ? ' dragging' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={t('Image preview')}
      onPointerDown={onPointerDown}
    >
      <img
        className="chat-lightbox-img"
        src={url}
        alt={t('Image preview')}
        draggable={false}
        onLoad={e => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
        onDoubleClick={toggle}
        style={natural ? {
          // The CSS fit is only the pre-load fallback: once the natural size is known the
          // element must lay out at exactly that size, or a max-width/max-height clamp
          // would shrink the box under the transform and break zoom + pan math.
          width: natural.w,
          height: natural.h,
          maxWidth: 'none',
          maxHeight: 'none',
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`
        } : undefined}
      />
      <button
        ref={closeRef}
        type="button"
        className="chat-lightbox-close"
        title={t('Close (Esc)')}
        aria-label={t('Close image')}
        onClick={onClose}
      >
        <X size={16} aria-hidden="true" />
      </button>
      <div className="chat-lightbox-bar" role="toolbar" aria-label={t('Image zoom')}>
        <button
          type="button"
          className="icon-btn"
          title={t('Zoom out (−)')}
          aria-label={t('Zoom out')}
          onClick={() => apply(1 / ZOOM_STEP, { x: 0, y: 0 })}
        >
          <ZoomOut size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="chat-lightbox-zoom"
          title={t('Reset to fit')}
          aria-label={t('Zoom {percent}%, reset to fit', { percent: Math.round(view.zoom * 100) })}
          onClick={reset}
        >
          {Math.round(view.zoom * 100)}%
        </button>
        <button
          type="button"
          className="icon-btn"
          title={t('Zoom in (+)')}
          aria-label={t('Zoom in')}
          onClick={() => apply(ZOOM_STEP, { x: 0, y: 0 })}
        >
          <ZoomIn size={14} aria-hidden="true" />
        </button>
        <span className="chat-lightbox-sep" aria-hidden="true" />
        <button
          type="button"
          className="icon-btn"
          title={t('Fit to window (0)')}
          aria-label={t('Fit to window')}
          onClick={reset}
        >
          <Maximize2 size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="chat-lightbox-actual"
          title={t('Actual size (100%)')}
          onClick={actualSize}
        >
          1:1
        </button>
      </div>
    </div>
  )
}
