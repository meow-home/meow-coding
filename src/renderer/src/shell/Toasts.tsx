import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowUpCircle, Bell, CheckCircle2, X } from 'lucide-react'
import { overlapsBrowserViewport, useBrowserOcclusion } from '../components/common/useBrowserOcclusion'
import { TOAST_TIMEOUT_MS, type ToastItem } from './toast-queue'

interface Props {
  toasts: ToastItem[]
  onDismiss: (id: string) => void
  onOpen: (toast: ToastItem) => void
  onReviewDiff: (toast: ToastItem) => void
  onRestartUpdate: () => void
}

/** Bottom-left notices next to the shelf: at most three, 10 s each, paused on
 *  hover. While one overlaps the native browser view the view is frozen. */
export default function Toasts({ toasts, onDismiss, onOpen, onReviewDiff, onRestartUpdate }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [overlaps, setOverlaps] = useState(false)

  useLayoutEffect(() => {
    if (toasts.length === 0) {
      setOverlaps(false)
      return
    }
    const check = () => setOverlaps(overlapsBrowserViewport(containerRef.current?.getBoundingClientRect() ?? null))
    check()
    const frame = requestAnimationFrame(check)
    window.addEventListener('resize', check)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', check)
    }
  }, [toasts])

  useBrowserOcclusion(overlaps, 'overlay')

  if (toasts.length === 0) return null
  return (
    <div className="shell-toasts" ref={containerRef}>
      {toasts.map(toast => (
        <ToastCard
          key={toast.id}
          toast={toast}
          onDismiss={onDismiss}
          onOpen={onOpen}
          onReviewDiff={onReviewDiff}
          onRestartUpdate={onRestartUpdate}
        />
      ))}
    </div>
  )
}

function ToastCard({ toast, onDismiss, onOpen, onReviewDiff, onRestartUpdate }: {
  toast: ToastItem
  onDismiss: (id: string) => void
  onOpen: (toast: ToastItem) => void
  onReviewDiff: (toast: ToastItem) => void
  onRestartUpdate: () => void
}) {
  const [paused, setPaused] = useState(false)
  const remaining = useRef(TOAST_TIMEOUT_MS)
  const startedAt = useRef(0)

  useEffect(() => {
    if (paused) return
    startedAt.current = Date.now()
    const timer = window.setTimeout(() => onDismiss(toast.id), remaining.current)
    return () => {
      window.clearTimeout(timer)
      remaining.current -= Date.now() - startedAt.current
    }
  }, [paused, onDismiss, toast.id])

  const Icon = toast.kind === 'finished' ? CheckCircle2 : toast.kind === 'update' ? ArrowUpCircle : Bell
  return (
    <div
      className={`shell-toast ${toast.kind}`}
      role="status"
      aria-live="polite"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <span className="shell-toast-icon" aria-hidden="true"><Icon size={16} /></span>
      <div className="shell-toast-text">
        <b>{toast.title}</b>
        {toast.body && <small>{toast.body}</small>}
        <div className="shell-toast-actions">
          {toast.kind === 'update' ? (
            <>
              <button type="button" className="btn small" onClick={() => onDismiss(toast.id)}>Later</button>
              <button type="button" className="btn primary small" onClick={onRestartUpdate}>Restart now</button>
            </>
          ) : (
            <>
              {toast.canReviewDiff && (
                <button type="button" className="btn small" onClick={() => onReviewDiff(toast)}>Review diff</button>
              )}
              <button type="button" className="btn primary small" onClick={() => onOpen(toast)}>Open</button>
            </>
          )}
        </div>
      </div>
      <button
        type="button"
        className="shell-toast-close"
        aria-label="Dismiss notification"
        onClick={() => onDismiss(toast.id)}
      >
        <X size={12} aria-hidden="true" />
      </button>
    </div>
  )
}
