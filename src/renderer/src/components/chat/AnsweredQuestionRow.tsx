import { memo } from 'react'
import { Check, ChevronDown } from '../icons'
import type { AnsweredQuestion } from './questionAnswer'
import MarkdownText from './MarkdownText'
import { useT } from '../../i18n'

interface Props {
  item: AnsweredQuestion
  /** Id of the echoed answer message this row stands in for; the feed's scroll anchor looks it up. */
  messageId?: string
}

// A finished question as plain text in the feed: the question and its answer,
// opening to the choices that were offered.
export default memo(function AnsweredQuestionRow({ item, messageId }: Props) {
  const t = useT()
  const { title, detail, options, selected, custom, answer } = item
  const hasOptions = options.length > 0
  const answerLine = (
    <div className="chat-answered-answer">{answer ?? t('Skipped')}</div>
  )
  const picked = <Check className="chat-answered-check" size={13} role="img" aria-label={t('Selected')} />

  if (!hasOptions && !detail) {
    return (
      <div className="chat-answered" data-chat-message-id={messageId}>
        <div className="chat-answered-title"><MarkdownText text={title} /></div>
        {answerLine}
      </div>
    )
  }
  return (
    <details className="chat-answered" data-chat-message-id={messageId}>
      <summary>
        <div className="chat-answered-title">
          <MarkdownText text={title} />
          <ChevronDown className="chat-answered-chevron" size={14} aria-hidden="true" />
        </div>
        {/* Open, the list marks the choice itself; a skipped or text-only answer has no such row. */}
        <div className={hasOptions && answer !== null ? 'chat-answered-closed-only' : undefined}>{answerLine}</div>
      </summary>
      {detail && <div className="chat-answered-detail"><MarkdownText text={detail} /></div>}
      {hasOptions && (
        <ul className="chat-answered-options">
          {options.map((opt, i) => {
            const isPicked = selected.includes(opt.label)
            return (
              <li key={opt.label + i} className={isPicked ? 'selected' : undefined}>
                {opt.label}
                {opt.description && <span className="chat-answered-desc"> – {opt.description}</span>}
                {isPicked && picked}
              </li>
            )
          })}
          {custom && (
            <li className="selected">
              {custom}
              <span className="chat-answered-desc"> – {t('typed answer')}</span>
              {picked}
            </li>
          )}
        </ul>
      )}
    </details>
  )
})
