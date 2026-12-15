import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, ChevronRight, Lock, XCircle } from 'lucide-react'
import MarkdownText from './MarkdownText'
import { useT } from '../../i18n'
import {
  formatSubagentElapsed, subagentRoleLabel,
  type SubagentOverlayItem, type SubagentStep
} from './subagent-model'

export type { SubagentOverlayItem, SubagentStep } from './subagent-model'
export {
  formatSubagentElapsed, subagentChatLabel, subagentRoleLabel, subagentTabLabel, subagentTitle
} from './subagent-model'

/** Pulsing dot while running, ✓ / ! / ✕ once the run is over. */
export function SubagentStatusIcon({ state }: { state: SubagentOverlayItem['state'] }) {
  if (state === 'running') return <span className="subagent-dot running" aria-hidden="true" />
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
      <span className="sa-card-name">{subagentRoleLabel(item.subagentType)}</span>
      {item.model && <span className="sa-card-model">{item.model}</span>}
      <span className={`sa-card-time state-${item.state}`}>{time}</span>
      <ChevronRight size={12} className="sa-card-go" aria-hidden="true" />
    </button>
  )
}

/** The task prompt: a labelled block, folded to a few lines with a fade. */
function PromptCard({ text }: { text: string }) {
  const t = useT()
  const textRef = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [overflowing, setOverflowing] = useState(false)

  // Only a prompt that is actually cut gets the toggle; the flag latches while
  // expanded (measuring the open block would always say it fits).
  useLayoutEffect(() => {
    const el = textRef.current
    if (!el || expanded) return
    setOverflowing(el.scrollHeight > el.clientHeight + 1)
  }, [text, expanded])

  return (
    <section className="sa-pane-task">
      <div ref={textRef} className={`sa-pane-task-text${expanded ? '' : ' collapsed'}`}>
        <MarkdownText text={text} />
      </div>
      {overflowing && (
        <button className="sa-pane-task-toggle" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>
          {expanded ? t('Show less') : t('Show more')}
        </button>
      )}
    </section>
  )
}

/** The step the sub-agent is on right now: the newest one without an end. */
function currentStep(steps: SubagentStep[] | undefined): SubagentStep | undefined {
  if (!steps || steps.length === 0) return undefined
  for (let i = steps.length - 1; i >= 0; i--) if (steps[i].endedAt === undefined) return steps[i]
  return steps[steps.length - 1]
}

/**
 * The sub-agent pane, read as a streaming chat: the task prompt as the first
 * card, the model, the step it is on (or how long it took), its streamed
 * transcript, then a read-only composer (a sub-agent takes no messages).
 */
export function SubagentDetails({ item }: { item: SubagentOverlayItem }) {
  const t = useT()
  const bodyRef = useRef<HTMLDivElement>(null)
  const running = item.state === 'running'
  const now = useNow(running)
  const started = item.startedAt ?? now
  const elapsed = formatSubagentElapsed((item.endedAt ?? now) - started)
  const step = running ? currentStep(item.steps) : undefined

  useEffect(() => {
    const el = bodyRef.current
    if (el && running) el.scrollTop = el.scrollHeight
  }, [item.text, item.result, item.steps, running])

  // The streamed transcript already ends with the final answer; a background
  // sub-agent repeats it as `result`, so only show that when nothing streamed.
  const result = !item.text ? item.result : undefined
  const body = item.text ?? result

  return (
    <div className="sa-pane">
      <div className="sa-pane-body" ref={bodyRef}>
        {item.prompt && <PromptCard text={item.prompt} />}

        <div className="sa-pane-meta">
          {t('Model')} <b>{item.model ?? t('session model')}</b>
          <span className="sa-pane-sep">·</span>
          {item.background ? t('Background') : t('Foreground')}
        </div>

        <div className={`sa-pane-run state-${item.state}`}>
          {running ? (
            <>
              <span className="sa-pane-dot" aria-hidden="true" />
              <span className="sa-pane-run-text">
                {step ? t('Running {step}', { step: step.detail ?? step.name }) : t('Starting…')}
              </span>
              <span className="sa-pane-dots" aria-hidden="true"><i /><i /><i /></span>
            </>
          ) : (
            <>
              <SubagentStatusIcon state={item.state} />
              <span className="sa-pane-run-text">
                {item.state === 'error'
                  ? t('Failed after {time}', { time: elapsed })
                  : item.state === 'cancelled'
                    ? t('Cancelled after {time}', { time: elapsed })
                    : t('Finished in {time}', { time: elapsed })}
              </span>
            </>
          )}
        </div>

        {body ? (
          <div className="sa-pane-transcript"><MarkdownText text={body} /></div>
        ) : running ? (
          <div className="sa-pane-placeholder">{t('Waiting for the first token…')}</div>
        ) : item.state === 'error' ? (
          <div className="sa-pane-placeholder error">{t('(No output recorded)')}</div>
        ) : null}
      </div>

      <div
        className="sa-pane-composer"
        title={t('Sub-agents do not take messages')}
        aria-label={t('Sub-agents do not take messages')}
      >
        <span className="sa-pane-composer-placeholder">{t('Sub-agents do not take messages')}</span>
        <span className="sa-pane-composer-lock"><Lock size={12} aria-hidden="true" /></span>
      </div>
    </div>
  )
}
