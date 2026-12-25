import { memo, useEffect, useRef, useState } from 'react'
import { ChevronRight, Loader2 } from '../icons'
import type { ToolCallData } from '@shared/types'
import ToolCallCard from './ToolCallCard'
import { describeRunning, diffStats, summarizeCalls } from './toolSummary'
import { clusterImageThumbs, type ClusterImageThumb } from './chatMediaBlocks'
import BaseDropdown from '../common/BaseDropdown'
import { useT } from '../../i18n'

export type ClusterStep =
  | { kind: 'tool'; call: ToolCallData }
  | { kind: 'thought'; id: string; text: string }

interface Props {
  steps: ClusterStep[]
  // Stable id (first step's id) used by the parent as the React key. ToolCluster
  // does not own it — the parent passes the step ids down as props so children
  // can keep their existing stable keys (which are also the IPC event ids).
  firstId: string
  // The cluster is the newest feed row of a running turn: with no tool pending,
  // the agent is thinking, and the header says so instead of the past-tense summary.
  live?: boolean
  /** Session working directory, used to resolve image paths touched by the steps. */
  cwd?: string
  /** Shortcut to the Git Changes view, wired to the diff stats in the header. */
  onOpenChanges?: () => void
  /** Opens a cluster thumbnail in the shared image lightbox. */
  onOpenImage?: (url: string) => void
}

function ClusterThumb({ thumb, onHover, onOpen }: { thumb: ClusterImageThumb; onHover: () => void; onOpen: () => void }) {
  const [failed, setFailed] = useState(false)
  if (failed) return null
  return (
    <img
      className="tool-cluster-thumb"
      src={thumb.url}
      alt={thumb.name}
      loading="lazy"
      decoding="async"
      draggable={false}
      onMouseEnter={onHover}
      onClick={e => {
        e.preventDefault()
        e.stopPropagation()
        onOpen()
      }}
      onError={() => setFailed(true)}
    />
  )
}

function ClusterThumbPreview({ thumb, onOpen }: { thumb: ClusterImageThumb; onOpen: () => void }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => { setFailed(false) }, [thumb.path])
  return (
    <button
      type="button"
      className="cluster-thumb-preview-shot"
      aria-label={thumb.name}
      onClick={onOpen}
    >
      {failed ? (
        <span className="cluster-thumb-preview-failed">{thumb.name}</span>
      ) : (
        <img
          src={thumb.url}
          alt={thumb.name}
          decoding="async"
          draggable={false}
          onError={() => setFailed(true)}
        />
      )}
    </button>
  )
}

function ThoughtStep({ text }: { text: string }) {
  const t = useT()
  const firstLine = text.trim().split('\n', 1)[0]
  return (
    <details className="tool-call tool-thought">
      <summary className="tool-call-header">
        <ChevronRight className="tool-call-chevron" />
        <span className="tool-call-badge tool-call-badge-thought">{t('thought')}</span>
        <span className="tool-call-summary tool-thought-preview">{firstLine}</span>
      </summary>
      <div className="tool-call-body">
        <div className="tool-thought-text">{text}</div>
      </div>
    </details>
  )
}

// ToolCluster folds a run of tool calls — and the thinking between them — into
// one collapsed, chrome-less line ("Read 2 files, ran a command  +12 −3"), so a
// long run no longer stretches the feed. While a step runs, the line names it.
export default memo(function ToolCluster({ steps, live, cwd, onOpenChanges, onOpenImage }: Props) {
  const t = useT()
  const calls = steps.flatMap(s => (s.kind === 'tool' ? [s.call] : []))
  // The header shows the first four thumbnails; hovering one previews that
  // image in place with its position among every image the steps touched.
  const allThumbs = clusterImageThumbs(calls, cwd ?? '', Number.POSITIVE_INFINITY)
  const thumbs = allThumbs.slice(0, 4)
  const running = calls.filter(c => c.permission === 'pending')
  const failed = calls.filter(c => c.permission === 'denied' || c.error !== undefined).length
  const { added, removed } = diffStats(calls)
  const active = running[running.length - 1]
  const thinking = !active && live === true
  const busy = active !== undefined || thinking

  const [thumbsOpen, setThumbsOpen] = useState(false)
  const [previewIndex, setPreviewIndex] = useState(0)
  const openTimer = useRef<number | null>(null)
  const closeTimer = useRef<number | null>(null)

  useEffect(() => () => {
    if (openTimer.current !== null) window.clearTimeout(openTimer.current)
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
  }, [])
  useEffect(() => {
    if (allThumbs.length === 0) setThumbsOpen(false)
  }, [allThumbs.length])

  const showThumbs = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
    if (openTimer.current !== null) return
    openTimer.current = window.setTimeout(() => {
      openTimer.current = null
      setThumbsOpen(true)
    }, 120)
  }
  const hideThumbs = () => {
    if (openTimer.current !== null) {
      window.clearTimeout(openTimer.current)
      openTimer.current = null
    }
    if (closeTimer.current !== null) return
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null
      setThumbsOpen(false)
    }, 200)
  }
  const holdThumbs = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
  }

  const shownIndex = allThumbs.length > 0 ? Math.min(previewIndex, allThumbs.length - 1) : 0
  const shownThumb = allThumbs[shownIndex]

  // No `open` prop: the cluster starts collapsed and the browser keeps the
  // user's toggle across re-renders.
  return (
    <details className={`tool-cluster${busy ? ' running' : ''}`}>
      <summary className="tool-cluster-header">
        {busy && <Loader2 className="tool-cluster-spinner" aria-hidden="true" />}
        <span className="tool-cluster-title">
          {active ? `${describeRunning(active)}…` : thinking ? t('Thinking…') : summarizeCalls(calls)}
        </span>
        {active && <span className="tool-cluster-progress">{calls.length - running.length}/{calls.length}</span>}
        {!busy && (added > 0 || removed > 0) && (onOpenChanges ? (
          <button
            type="button"
            className="tool-cluster-diff"
            title={t('Open the Git changes')}
            onClick={e => { e.preventDefault(); e.stopPropagation(); onOpenChanges() }}
          >
            {added > 0 && <span className="tool-cluster-added">+{added}</span>}
            {removed > 0 && <span className="tool-cluster-removed">−{removed}</span>}
          </button>
        ) : (
          <>
            {added > 0 && <span className="tool-cluster-added">+{added}</span>}
            {removed > 0 && <span className="tool-cluster-removed">−{removed}</span>}
          </>
        ))}
        {failed > 0 && <span className="tool-cluster-failed">· {t('{count} failed', { count: failed })}</span>}
        <ChevronRight className="tool-cluster-chevron" aria-hidden="true" />
        {allThumbs.length > 0 && (
          <BaseDropdown
            open={thumbsOpen}
            onOpenChange={setThumbsOpen}
            placement="bottom-end"
            offset={6}
            containerClassName="tool-cluster-thumbs-anchor"
            menuClassName="cluster-thumbs-menu"
            trigger={() => (
              <span
                className="tool-cluster-thumbs"
                onMouseEnter={showThumbs}
                onMouseLeave={hideThumbs}
              >
                {thumbs.map((thumb, index) => (
                  <ClusterThumb
                    key={thumb.path}
                    thumb={thumb}
                    onHover={() => { setPreviewIndex(index); showThumbs() }}
                    onOpen={() => { setThumbsOpen(false); onOpenImage?.(thumb.url) }}
                  />
                ))}
              </span>
            )}
          >
            <div className="cluster-thumb-preview" onMouseEnter={holdThumbs} onMouseLeave={hideThumbs}>
              <ClusterThumbPreview
                thumb={shownThumb}
                onOpen={() => { setThumbsOpen(false); onOpenImage?.(shownThumb.url) }}
              />
              <div className="cluster-thumbs-caption">
                <span className="cluster-thumbs-name" title={shownThumb.name}>{shownThumb.name}</span>
                <span className="cluster-thumbs-count">
                  {t('{index} of {total}', { index: shownIndex + 1, total: allThumbs.length })}
                </span>
              </div>
            </div>
          </BaseDropdown>
        )}
      </summary>
      <div className="tool-cluster-body">
        {steps.map(s => s.kind === 'thought'
          ? <ThoughtStep key={s.id} text={s.text} />
          // Steps stay collapsed even while running — the header already
          // names the active step; the user clicks a row to see its body.
          : <ToolCallCard key={s.call.id} call={s.call} collapseWhileRunning onOpenImage={onOpenImage} />
        )}
      </div>
    </details>
  )
})
