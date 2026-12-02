import { useLayoutEffect, useRef, useState } from 'react'
import type { TickerItem } from './session-activity'

interface Props {
  items: TickerItem[]
  onJump: (item: TickerItem) => void
}

/** Top-bar activity ticker: one entry per live session, scrolling only when the
 * items do not fit. The second copy makes the loop seamless. */
export default function Ticker({ items, onJump }: Props) {
  const outerRef = useRef<HTMLDivElement>(null)
  const copyRef = useRef<HTMLDivElement>(null)
  const [scrolling, setScrolling] = useState(false)

  useLayoutEffect(() => {
    const outer = outerRef.current
    const copy = copyRef.current
    if (!outer || !copy) {
      setScrolling(false)
      return
    }
    const measure = () => setScrolling(copy.scrollWidth > outer.clientWidth + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(outer)
    observer.observe(copy)
    return () => observer.disconnect()
  }, [items])

  const renderItems = (copy: 'a' | 'b') => items.map((item, index) => (
    <button
      key={`${copy}-${item.agentId}-${index}`}
      type="button"
      className={`shell-tick-item ${item.status}`}
      onClick={() => onJump(item)}
      aria-hidden={copy === 'b' || undefined}
      tabIndex={copy === 'b' ? -1 : undefined}
    >
      <span className="shell-tick-dot" aria-hidden="true" />
      <b>{item.title}</b>
      <span className="shell-tick-step">{item.step}</span>
    </button>
  ))

  return (
    <div className="shell-ticker" ref={outerRef}>
      {items.length > 0 && (
        <div
          className={`shell-ticker-in${scrolling ? ' scrolling' : ''}`}
          style={scrolling ? { animationDuration: `${Math.max(24, items.length * 9)}s` } : undefined}
        >
          <div className="shell-ticker-copy" ref={copyRef}>{renderItems('a')}</div>
          {scrolling && <div className="shell-ticker-copy" aria-hidden="true">{renderItems('b')}</div>}
        </div>
      )}
    </div>
  )
}
