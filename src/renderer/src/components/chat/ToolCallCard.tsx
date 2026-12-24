import { memo, useState } from 'react'
import { ChevronRight } from '../icons'
import type { ToolCallData, ToolImage } from '@shared/types'
import { mediaUrl } from '@shared/media'
import DiffView from './DiffView'
import { computerCallTitle, computerSteps, diffStats, isSubagentCall, stripCdPrefix, subagentCallTitle } from './toolSummary'
import { useT } from '../../i18n'

interface Props {
  call: ToolCallData
  // When true, the card never auto-opens (even while the call is `pending`).
  // Used by ToolCluster so a long run of tool steps stays collapsed and the
  // feed reads as a tight group — the user can still click any step to peek.
  collapseWhileRunning?: boolean
  /** Opens an image the tool returned in the shared lightbox. */
  onOpenImage?: (url: string) => void
}

function ToolResultImage({ image, tool, onOpenImage }: { image: ToolImage; tool: string; onOpenImage?: (url: string) => void }) {
  const t = useT()
  const [failed, setFailed] = useState(false)
  if (failed) return <span className="chat-media-failed">{t('Image no longer available')}</span>
  const url = mediaUrl(image.path)
  return (
    <img
      className="tool-call-image"
      src={url}
      width={image.width}
      height={image.height}
      alt={t('Image returned by {tool}', { tool })}
      loading="lazy"
      decoding="async"
      draggable={false}
      onClick={() => onOpenImage?.(url)}
      onError={() => setFailed(true)}
    />
  )
}

// Short single-line description of what the tool did, shown on the collapsed
// header (e.g. "edit src/main/index.ts", "bash npm run build").
function describeInput(call: ToolCallData): string {
  if (call.tool.startsWith('computer_')) return computerCallTitle(call)
  const input = call.input ?? {}
  const first = (keys: string[]) => {
    for (const k of keys) {
      const v = input[k]
      if (typeof v === 'string' && v.trim()) return v.trim()
    }
    return ''
  }
  switch (call.tool) {
    // A sub-agent call is named by its task title, never by the raw prompt.
    case 'task': case 'delegate_session': case 'delegate_cli':
      return subagentCallTitle(call)
    case 'edit': case 'apply-patch': case 'write': case 'read':
      return first(['file_path', 'path'])
    case 'bash': case 'terminal': case 'cmd': case 'sh':
      return stripCdPrefix(first(['command', 'cmd']))
    case 'websearch': case 'webfetch':
      return first(['query', 'url'])
    case 'glob': case 'grep': case 'ls': case 'dir':
      return first(['pattern', 'path'])
    default: {
      for (const v of Object.values(input)) {
        if (typeof v === 'string' && v.trim()) return v.trim()
      }
      return ''
    }
  }
}

function fullInput(call: ToolCallData): string {
  const cmd = call.input?.command
  return typeof cmd === 'string' && cmd.trim() ? cmd.trim() : describeInput(call)
}

// call objects are replaced wholesale on tool-start/tool-result, so memo keeps
// finished cards from re-rendering (and re-stringifying) on every stream delta.
export default memo(function ToolCallCard({ call, collapseWhileRunning, onOpenImage }: Props) {
  const t = useT()
  const pending = call.permission === 'pending'
  const input = call.input ?? {}
  const editDiff = call.tool === 'edit'
    && typeof input.old_string === 'string'
    && typeof input.new_string === 'string'
  const patch = call.tool === 'apply-patch' && typeof input.patch === 'string'
    ? input.patch
    : null

  const steps = computerSteps(call)
  const stats = diffStats([call])
  const clearedTodos = call.tool === 'todowrite' && Array.isArray(input.todos) && input.todos.length === 0

  const statusClass = pending
    ? 'status-running'
    : call.permission === 'denied'
      ? 'status-err'
      : 'status-ok'

  // Default: open while running so the user can watch what the agent is doing.
  // In a cluster, the parent (ToolCluster) passes collapseWhileRunning so the
  // step stays collapsed — the cluster header already shows progress.
  const openDefault = collapseWhileRunning ? false : pending

  // Re-key on the pending → done transition so the card resets to collapsed
  // even if the user had clicked it open during the run; otherwise the
  // browser keeps the open attribute from the previous render.
  const stepKey = pending ? `pending:${call.id}` : `done:${call.id}`

  return (
    <details className={`tool-call ${statusClass}`} open={openDefault} key={stepKey}>
      <summary className="tool-call-header">
        <ChevronRight className="tool-call-chevron" />
        <span className={`tool-call-badge tool-call-badge-${call.tool}`}>
          {isSubagentCall(call.tool) ? t('sub-agent') : call.tool}
        </span>
        <span className="tool-call-summary" title={fullInput(call)}>{describeInput(call)}</span>
        {stats.added > 0 && <span className="tool-call-added">+{stats.added}</span>}
        {stats.removed > 0 && <span className="tool-call-removed">−{stats.removed}</span>}
        {pending && <span className="tool-call-running">{t('running…')}</span>}
        {!pending && (
          <span className={`tool-call-status ${call.permission === 'denied' ? 'err' : 'ok'}`}>
            {call.permission === 'denied' ? '✗' : '✓'}
          </span>
        )}
      </summary>
      {!clearedTodos && (
        <div className="tool-call-body">
          {patch !== null ? (
            <pre className="tool-call-input tool-call-diff">{patch}</pre>
          ) : editDiff ? (
            <DiffView oldText={input.old_string as string} newText={input.new_string as string} />
          ) : steps ? (
            <ul className="tool-call-input tool-call-steps">
              {steps.map((step, i) => (
                <li key={i} className={step.outcome && step.outcome !== 'done' ? 'failed' : undefined}>
                  {step.text}{step.outcome && <span>{t(step.outcome)}</span>}
                </li>
              ))}
            </ul>
          ) : (
            <pre className="tool-call-input">{JSON.stringify(input, null, 2)}</pre>
          )}
          {call.output !== undefined && <pre className="tool-call-output">{call.output}</pre>}
          {call.images && call.images.length > 0 && (
            <div className="tool-call-images">
              {call.images.map((image, i) => (
                <ToolResultImage key={`${i}:${image.path}`} image={image} tool={call.tool} onOpenImage={onOpenImage} />
              ))}
            </div>
          )}
          {call.error !== undefined && <pre className="tool-call-error">{call.error}</pre>}
        </div>
      )}
    </details>
  )
})
