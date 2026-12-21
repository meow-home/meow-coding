import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle, ArrowRight, Check, CheckCircle2, ChevronDown, ChevronRight, ChevronUp, Copy, Loader2, Pencil, Trash2, XCircle
} from 'lucide-react'
import MarkdownText from './MarkdownText'
import { useT } from '../../i18n'
import { countWords } from './reasoning'
import {
  describeRunningSubagentStep, formatSubagentElapsed, subagentParts, subagentRoleLabel, summarizeSubagentTools,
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
      <span className="sa-card-name">{subagentRoleLabel(item.subagentType)}</span>
      {item.model && <span className="sa-card-model">{item.model}</span>}
      <span className={`sa-card-time state-${item.state}`}>{time}</span>
      <ChevronRight size={12} className="sa-card-go" aria-hidden="true" />
    </button>
  )
}

type ToolPart = Extract<SubagentPart, { kind: 'tool' }>

type FeedRow =
  | { kind: 'user'; id: string; text: string }
  | { kind: 'reasoning'; id: string; text: string }
  | { kind: 'text'; id: string; text: string }
  | { kind: 'tools'; id: string; steps: ToolPart[] }

/** Groups consecutive tool parts into one cluster row; every other part is its own row. */
function toRows(parts: SubagentPart[]): FeedRow[] {
  const rows: FeedRow[] = []
  for (const part of parts) {
    if (part.kind === 'tool') {
      const last = rows[rows.length - 1]
      if (last && last.kind === 'tools') last.steps.push(part)
      else rows.push({ kind: 'tools', id: part.id, steps: [part] })
    } else if (part.kind === 'user') {
      rows.push({ kind: 'user', id: part.id, text: part.text })
    } else if (part.kind === 'reasoning') {
      rows.push({ kind: 'reasoning', id: part.id, text: part.text })
    } else {
      rows.push({ kind: 'text', id: part.id, text: part.text })
    }
  }
  return rows
}

/** A user message of the transcript (the task prompt, a steer, a follow-up). */
function UserBubble({ text }: { text: string }) {
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  // The same rule the chat uses for long user messages: > 6 lines or > 350 chars.
  const long = text.split('\n').length > 6 || text.length > 350
  return (
    <div className="chat-msg user">
      <div className="chat-text">
        <div className={`chat-text-body${long && !expanded ? ' collapsed' : ''}`}>{text}</div>
        {long && (
          <div className="chat-msg-footer">
            <button
              type="button"
              className="chat-msg-toggle-btn"
              onClick={() => setExpanded(v => !v)}
              aria-expanded={expanded}
            >
              {expanded
                ? <><ChevronUp size={14} aria-hidden="true" /> {t('Collapse')}</>
                : <><ChevronDown size={14} aria-hidden="true" /> {t('Show more')}</>}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

/** Reasoning as the chat's marginal note: label, word count, caret — no box. */
function ReasoningLine({ text }: { text: string }) {
  const t = useT()
  return (
    <details className="chat-reasoning">
      <summary>
        <span className="chat-reasoning-label">{t('Thought')}</span>
        <span className="chat-reasoning-meta">{t('{n} words', { n: countWords(text) })}</span>
        <ChevronRight className="chat-reasoning-caret" size={14} aria-hidden="true" />
      </summary>
      <div className="chat-reasoning-text">{text}</div>
    </details>
  )
}

/** Streamed prose: the chat's assistant message (markdown + hover copy). */
function AssistantText({ text }: { text: string }) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  const handleCopy = () => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }).catch(() => {})
  }
  return (
    <div className="chat-msg assistant">
      <MarkdownText text={text} />
      <div className="chat-msg-actions">
        <button
          type="button"
          className="chat-action-btn"
          onClick={handleCopy}
          title={copied ? t('Copied!') : t('Copy message')}
          aria-label={copied ? t('Copied!') : t('Copy message')}
        >
          {copied ? <Check size={14} style={{ color: '#22c55e' }} /> : <Copy size={14} />}
        </button>
      </div>
    </div>
  )
}

/**
 * A run of tool calls, in the chat's cluster chrome: one quiet summary line
 * that names the step in flight while it runs, and the steps (name + one-line
 * detail — sub-agent events carry no diff/output) only when opened.
 */
function ToolCluster({ steps, running, live }: { steps: ToolPart[]; running: boolean; live: boolean }) {
  const t = useT()
  const active = running ? [...steps].reverse().find(step => step.endedAt === undefined) : undefined
  const busy = active !== undefined || live
  const done = steps.filter(step => step.endedAt !== undefined).length
  return (
    <details className={`tool-cluster${busy ? ' running' : ''}`}>
      <summary className="tool-cluster-header">
        {busy && <Loader2 className="tool-cluster-spinner" aria-hidden="true" />}
        <span className="tool-cluster-title">
          {active
            ? `${describeRunningSubagentStep(active)}…`
            : live
              ? t('Thinking…')
              : summarizeSubagentTools(steps)}
        </span>
        {active && <span className="tool-cluster-progress">{done}/{steps.length}</span>}
        <ChevronRight className="tool-cluster-chevron" aria-hidden="true" />
      </summary>
      <div className="tool-cluster-body">
        {steps.map(step => (
          <div key={step.id} className="sa-step">
            <span className="sa-step-badge">{step.name}</span>
            {step.detail && <span className="sa-step-detail" title={step.detail}>{step.detail}</span>}
          </div>
        ))}
      </div>
    </details>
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
 * The sub-agent pane, read as the chat feed: the task prompt as the first user
 * bubble, then reasoning, tool clusters, prose and any steered user message in
 * the order they landed. The composer steers a running sub-agent (queued
 * until its next step boundary) or resumes a finished one through `task_id`;
 * the footer carries role, model, scope and run state so the body is only
 * conversation.
 */
export function SubagentDetails({ item }: { item: SubagentOverlayItem }) {
  const t = useT()
  const feedRef = useRef<HTMLDivElement>(null)
  const running = item.state === 'running'
  const now = useNow(running)
  const started = item.startedAt ?? now
  const elapsed = formatSubagentElapsed((item.endedAt ?? now) - started)
  const parts = useMemo(() => subagentParts(item), [item])
  const rows = useMemo(() => toRows(parts), [parts])
  const activeStep = running ? currentStep(parts) : undefined

  useEffect(() => {
    const el = feedRef.current
    if (el && running) el.scrollTop = el.scrollHeight
  }, [item.parts, item.prompt, item.text, item.result, item.steps, running])

  const hasOutput = rows.some(row => row.kind !== 'user')

  return (
    <div className="sa-pane">
      <div className="sa-feed" ref={feedRef}>
        {rows.map((row, index) => {
          if (row.kind === 'user') return <UserBubble key={row.id} text={row.text} />
          if (row.kind === 'reasoning') return <ReasoningLine key={row.id} text={row.text} />
          if (row.kind === 'text') return <AssistantText key={row.id} text={row.text} />
          return (
            <ToolCluster
              key={row.id}
              steps={row.steps}
              running={running}
              live={running && index === rows.length - 1}
            />
          )
        })}
        {running && !hasOutput && <div className="sa-placeholder">{t('Waiting for the first token…')}</div>}
        {!running && item.state === 'error' && !hasOutput && (
          <div className="sa-placeholder error">{t('(No output recorded)')}</div>
        )}
      </div>

      <SubagentComposer item={item} running={running} activeStep={activeStep} elapsed={elapsed} />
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
  item, running, activeStep, elapsed
}: {
  item: SubagentOverlayItem
  running: boolean
  activeStep: ToolPart | undefined
  elapsed: string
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

  const stateText = running
    ? activeStep
      ? t('Running {step}', { step: describeRunningSubagentStep(activeStep) })
      : t('Thinking…')
    : item.state === 'error'
      ? t('Failed after {time}', { time: elapsed })
      : item.state === 'cancelled'
        ? t('Cancelled after {time}', { time: elapsed })
        : t('Finished in {time}', { time: elapsed })

  return (
    <div className="sa-composer">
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

      <div className="sa-footer">
        <span className="sa-footer-role">{subagentRoleLabel(item.subagentType)}</span>
        <span className="sa-footer-sep" aria-hidden="true">·</span>
        <span className="sa-footer-model">{item.model ?? t('session model')}</span>
        <span className="sa-footer-sep" aria-hidden="true">·</span>
        <span className="sa-footer-scope">{item.background ? t('Background') : t('Foreground')}</span>
        <span className={`sa-footer-state state-${item.state}`}>
          <SubagentStatusIcon state={item.state} />
          <span>{stateText}{running ? ` · ${elapsed}` : ''}</span>
        </span>
      </div>
    </div>
  )
}
