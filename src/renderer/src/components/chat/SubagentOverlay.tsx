import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import {
  AlertCircle, ArrowRight, Bot, CheckCircle2, ChevronDown, ChevronRight, Pencil, Square, Trash2, XCircle
} from '../icons'
import FeedMessage, { NO_COMMANDS } from './FeedMessage'
import ImageLightbox from './ImageLightbox'
import ToolCluster from './ToolCluster'
import { describeRunning } from './toolSummary'
import { useChatScroll } from './useChatScroll'
import { openFilePreview } from '../preview/open-preview'
import { claimSubagentLoad, markSubagentLoaded, releaseSubagentLoad, upsertSubagent } from './subagentStore'
import { usePaneStripInline } from '../../theme'
import { useT, type TranslateFn } from '../../i18n'
import {
  formatSubagentElapsed, subagentParts, subagentRoleLabel, subagentRows, subagentTitle,
  type SubagentOverlayItem, type SubagentPart
} from './subagent-model'

export type { SubagentOverlayItem, SubagentStep } from './subagent-model'
export {
  formatSubagentElapsed, subagentChatLabel, subagentRoleLabel, subagentTabLabel, subagentTitle
} from './subagent-model'

/** Pulsing dot while running, ✓ / ! / ✕ once the run is over. */
export function SubagentStatusIcon({ state }: { state: SubagentOverlayItem['state'] }) {
  if (state === 'running') return <span className="subagent-dot" aria-hidden="true" />
  if (state === 'completed') return <CheckCircle2 size={12} className="subagent-icon completed" aria-hidden="true" />
  if (state === 'error') return <AlertCircle size={12} className="subagent-icon error" aria-hidden="true" />
  return <XCircle size={12} className="subagent-icon cancelled" aria-hidden="true" />
}

/** Re-renders once a second while `active`, so an elapsed time keeps counting. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  return now
}

/**
 * The chat feed's one-line sub-agent card: state, name, model and run time.
 * It deliberately carries no tool list, no streamed text and no result — the
 * transcript stays readable and the detail lives in the pane the card opens.
 */
export function SubagentFeedCard({
  item, onOpen
}: {
  item: SubagentOverlayItem
  onOpen: (item: SubagentOverlayItem) => void
}) {
  const t = useT()
  const now = useNow(item.state === 'running')
  const running = item.state === 'running'
  const started = item.startedAt ?? now
  const elapsed = formatSubagentElapsed((item.endedAt ?? now) - started)
  const time = running
    ? elapsed
    : item.state === 'error'
      ? t('failed · {time}', { time: elapsed })
      : item.state === 'cancelled'
        ? t('cancelled · {time}', { time: elapsed })
        : t('done · {time}', { time: elapsed })
  return (
    <button
      type="button"
      className={`sa-card state-${item.state}`}
      title={t('Open sub-agent details')}
      onClick={() => onOpen(item)}
    >
      <span className="sa-card-state"><SubagentStatusIcon state={item.state} /></span>
      <span className="sa-card-name" title={subagentTitle(item)}>{subagentTitle(item)}</span>
      {item.description && <span className="sa-card-model">{subagentRoleLabel(item.subagentType)}</span>}
      {item.model && <span className="sa-card-model">{item.model}</span>}
      <span className={`sa-card-time state-${item.state}`}>{time}</span>
      <ChevronRight size={12} className="sa-card-go" aria-hidden="true" />
    </button>
  )
}

type ToolPart = Extract<SubagentPart, { kind: 'tool' }>

/** What the sub-agent is doing now, or how its run ended. */
function runStateText(item: SubagentOverlayItem, activeStep: ToolPart | undefined, elapsed: string, t: TranslateFn): string {
  if (item.state === 'running') return activeStep ? describeRunning(activeStep.call) : t('Thinking…')
  if (item.state === 'error') return t('Failed after {time}', { time: elapsed })
  if (item.state === 'cancelled') return t('Cancelled after {time}', { time: elapsed })
  return t('Finished in {time}', { time: elapsed })
}

/**
 * The status card above the feed, for the skins whose pane is a stack of cards
 * (it replaces the composer footer there): who is running, on what and for how
 * long. The time carries how the run ended.
 */
function SubagentHead({ item, elapsed }: { item: SubagentOverlayItem; elapsed: string }) {
  const t = useT()
  const running = item.state === 'running'
  return (
    <header className={`sa-head state-${item.state}`}>
      <div className="sa-head-row">
        <span className="sa-head-icon" aria-hidden="true"><Bot size={18} /></span>
        <div className="sa-head-text">
          <h3 className="sa-head-title" title={subagentTitle(item)}>{subagentTitle(item)}</h3>
          <div className="sa-head-meta">
            <span>{subagentRoleLabel(item.subagentType)}</span>
            <span>{item.model ?? t('session model')}</span>
            <span>{item.background ? t('Background') : t('Foreground')}</span>
          </div>
        </div>
        <span className="sa-head-time" title={running ? undefined : runStateText(item, undefined, elapsed, t)}>{elapsed}</span>
        {running && item.background && item.agentId && (
          <button
            type="button"
            className="sa-head-stop"
            title={t('Stop sub-agent')}
            aria-label={t('Stop sub-agent')}
            onClick={() => void window.api.subagentCancel(item.agentId!, item.taskId)}
          >
            <Square size={11} aria-hidden="true" />
          </button>
        )}
      </div>
    </header>
  )
}

/** The step the sub-agent is on right now: the newest tool part without an end. */
function currentStep(parts: SubagentPart[]): ToolPart | undefined {
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i]
    if (part.kind === 'tool' && part.endedAt === undefined) return part
  }
  return undefined
}

/**
 * The sub-agent pane, read as the main chat feed: the same centered lane,
 * scroll controller, message bubbles (prompt, prose, thoughts inside the
 * message), tool clusters (with the thinking between calls folded in as
 * thought steps) and expanded tool cards. The composer steers a running
 * sub-agent (queued until its next step boundary) or resumes a finished one
 * through `task_id`; the footer carries role, model, scope and run state so
 * the body is only conversation.
 */
export function SubagentDetails({ item, cwd = '', onRunCommand }: {
  item: SubagentOverlayItem
  cwd?: string
  onRunCommand?: (command: string) => void
}) {
  const t = useT()
  const scroll = useChatScroll()
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null)
  const running = item.state === 'running'
  const now = useNow(running)
  const started = item.startedAt ?? now
  const elapsed = formatSubagentElapsed((item.endedAt ?? now) - started)
  const parts = useMemo(() => subagentParts(item), [item])
  const rows = useMemo(() => subagentRows(parts), [parts])
  const activeStep = running ? currentStep(parts) : undefined
  const cards = usePaneStripInline()

  // Reconcile the feed scroll after committed layout changes, the same way the
  // main chat does: follow the tail while streaming, keep the user's position
  // once they scroll away.
  useLayoutEffect(() => {
    scroll.reconcile()
  }, [item.parts, item.prompt, item.text, item.result, item.steps, running, scroll.reconcile])

  // A pane opened on a stored task (after a restart, or from the Tasks list)
  // starts with the metadata only: read the persisted feed once, then keep
  // folding the live events onto it.
  useEffect(() => {
    const agentId = item.agentId
    if (agentId === undefined) return
    if (item.parts && item.parts.length > 0) {
      markSubagentLoaded(item.taskId)
      return
    }
    if (!claimSubagentLoad(item.taskId)) return
    let alive = true
    void window.api.getSubagentTranscript(agentId, item.taskId)
      .then(record => {
        if (!alive) return
        markSubagentLoaded(item.taskId)
        if (record) upsertSubagent({ ...record, agentId })
      })
      .catch(() => releaseSubagentLoad(item.taskId))
    return () => { alive = false }
  }, [item.agentId, item.taskId, item.parts])

  const openFile = useCallback((path: string) => {
    if (!cwd) return
    void openFilePreview({ path, root: cwd, agentId: item.agentId })
  }, [cwd, item.agentId])

  const hasOutput = rows.some(row => row.kind !== 'message' || row.role !== 'user')

  return (
    <div className={`sa-pane${running ? ' running' : ''}`}>
      {lightboxUrl && (
        <ImageLightbox key={lightboxUrl} url={lightboxUrl} onClose={() => setLightboxUrl(null)} />
      )}
      {cards && (
        <SubagentHead item={item} elapsed={elapsed} />
      )}
      <div className="sa-body">
        <div className="chat-feed-wrap">
          <div
            className="chat-feed"
            ref={scroll.feedRef}
            tabIndex={0}
            onScroll={scroll.onScroll}
            onWheel={scroll.onWheel}
            onTouchMove={scroll.onTouchMove}
            onPointerDown={scroll.onPointerDown}
            onPointerUp={scroll.onPointerUp}
            onKeyDown={scroll.onKeyDown}
          >
            <div className="chat-feed-content" ref={scroll.contentRef}>
              {rows.map((row, index) => {
                if (row.kind === 'message') {
                  return (
                    <FeedMessage
                      key={row.id}
                      messageId={row.id}
                      role={row.role}
                      text={row.text}
                      reasoning={row.reasoning}
                      commands={NO_COMMANDS}
                      cwd={cwd}
                      onOpenImage={setLightboxUrl}
                      onOpenFile={openFile}
                      onRunCommand={onRunCommand}
                    />
                  )
                }
                return (
                  <ToolCluster
                    key={row.id}
                    firstId={row.id}
                    steps={row.steps}
                    live={running && index === rows.length - 1}
                    cwd={cwd}
                    onOpenImage={setLightboxUrl}
                  />
                )
              })}
              {running && <div className="chat-running">{t('Meow is working…')}</div>}
              {!running && item.state === 'error' && !hasOutput && (
                <div className="sa-placeholder error">{t('(No output recorded)')}</div>
              )}
              <div className="chat-latest-boundary" ref={scroll.latestRef} aria-hidden="true" />
              <div className="chat-turn-tail" ref={scroll.tailRef} aria-hidden="true" />
              <div ref={scroll.endRef} aria-hidden="true" />
            </div>
          </div>
          {scroll.showJumpToEnd && (
            <button
              className="chat-jump-to-end"
              onClick={scroll.jumpToEnd}
              title={t('Scroll to end')}
              aria-label={t('Scroll to end')}
            >
              <ChevronDown size={16} aria-hidden="true" />
            </button>
          )}
        </div>

        <SubagentComposer item={item} running={running} activeStep={activeStep} elapsed={elapsed} footer={!cards} />
      </div>
    </div>
  )
}

/**
 * The pane's composer: the chat's input card. While the sub-agent runs, Enter
 * queues the message as a steer (the queued-messages card above the input,
 * the same as the main chat) and the runner injects it at the next step
 * boundary; once the run is over, Enter resumes the session with the
 * follow-up and the answer streams into the same feed.
 */
function SubagentComposer({
  item, running, activeStep, elapsed, footer
}: {
  item: SubagentOverlayItem
  running: boolean
  activeStep: ToolPart | undefined
  elapsed: string
  footer: boolean
}) {
  const t = useT()
  const [draft, setDraft] = useState('')
  const queue = item.queue ?? []
  const canSend = draft.trim() !== '' && Boolean(item.agentId)

  const submit = () => {
    const text = draft.trim()
    if (!text || !item.agentId) return
    void window.api?.subagentMessage?.(item.agentId, item.taskId, text)
    setDraft('')
  }
  const removeQueued = (id: string) => {
    if (!item.agentId) return
    void window.api?.subagentQueueRemove?.(item.agentId, item.taskId, id)
  }
  const editQueued = (queued: { id: string; text: string }) => {
    setDraft(queued.text)
    removeQueued(queued.id)
  }

  return (
    <div className="chat-composer sa-composer">
      {queue.length > 0 && (
        <div className="chat-queue">
          <div className="chat-queue-head">
            <span className="chat-queue-title">{t('Queued Messages')}</span>
            <span className="chat-queue-count">{queue.length}</span>
            <span className="chat-queue-sub">{t('Sends at the next step')}</span>
          </div>
          <div className="chat-queue-rows">
            {queue.map(queued => (
              <div key={queued.id} className="chat-queue-row">
                <span className="chat-queue-row-text" title={queued.text}>{queued.text}</span>
                <span className="chat-queue-actions">
                  <button
                    type="button"
                    className="chat-queue-action edit"
                    title={t('Edit')}
                    aria-label={t('Edit queued message: {label}', { label: queued.text })}
                    onClick={() => editQueued(queued)}
                  >
                    <Pencil size={13} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="chat-queue-action remove"
                    title={t('Remove')}
                    aria-label={t('Remove queued message: {label}', { label: queued.text })}
                    onClick={() => removeQueued(queued.id)}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="chat-input sa-input">
        <textarea
          className="chat-input-field"
          rows={1}
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
          placeholder={running
            ? t('Message the sub-agent…')
            : t('Send a follow-up — resumes this sub-agent')}
          aria-label={t('Message the sub-agent')}
        />
        <div className="chat-input-bar">
          {running && <span className="sa-input-hint">{t('Sends at the next step')}</span>}
          <div className="chat-input-bar-right">
            <button
              type="button"
              className="chat-input-send"
              title={t('Send (Enter)')}
              aria-label={t('Send')}
              disabled={!canSend}
              onClick={submit}
            >
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {footer && <div className="sa-footer">
        <span className="sa-footer-role">{subagentRoleLabel(item.subagentType)}</span>
        <span className="sa-footer-sep" aria-hidden="true">·</span>
        <span className="sa-footer-model">{item.model ?? t('session model')}</span>
        <span className="sa-footer-sep" aria-hidden="true">·</span>
        <span className="sa-footer-scope">{item.background ? t('Background') : t('Foreground')}</span>
        <span className={`sa-footer-state state-${item.state}`}>
          <SubagentStatusIcon state={item.state} />
          <span>{runStateText(item, activeStep, elapsed, t)}{running ? ` · ${elapsed}` : ''}</span>
        </span>
      </div>}
    </div>
  )
}
