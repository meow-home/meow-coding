import { memo, useCallback, useMemo, useState } from 'react'
import { Check, ChevronDown, ChevronRight, ChevronUp, Copy, GitFork, Smartphone } from '../icons'
import type { ChatDelegationMeta, ChatMessage, Command, ImageAttachment } from '@shared/types'
import { isExternalPeer } from '@shared/external-api-types'
import MarkdownText from './MarkdownText'
import ChatMedia from './ChatMedia'
import { splitChatMedia } from './chatMediaBlocks'
import { countWords } from './reasoning'
import { attachmentMeta } from './attachment-meta'
import FileIcon from '../files/file-icon'
import { useT } from '../../i18n'

// Splits user text on @path tokens and highlights them, matching the main-side
// @reference syntax (bare or quoted forms).
const MENTION_SPLIT_RE = /(@[\w./\\-]+)/g
// Leading slash command token ("/init", "/review", ...).
const SLASH_RE = /^(\/[\w-]+)/

export const NO_COMMANDS: Command[] = []

function MentionText({ text, commands }: { text: string; commands: Command[] }) {
  const m = SLASH_RE.exec(text)
  const slash = m && commands.some(c => c.name === m[1].slice(1)) ? m[1] : null
  const rest = slash !== null ? text.slice(slash.length) : text
  const parts = rest.split(MENTION_SPLIT_RE)
  return (
    <>
      {slash && <span className="chat-slash">{slash}</span>}
      {parts.map((part, i) =>
        part.startsWith('@')
          ? <span key={i} className="chat-mention">{part}</span>
          : part
      )}
    </>
  )
}

// Owns the per-message subtree so streamed deltas only re-render the message
// that changed, not the whole feed. Props are primitives or stable state
// references (commands), so React.memo works.
const FeedMessage = memo(function FeedMessage({ role, text, reasoning, images, commands = NO_COMMANDS, messageId, cwd, delegation, via, forkId, onFork, onOpenImage, onOpenFile, onRunCommand }: {
  role: ChatMessage['role']
  text: string
  reasoning?: string
  images?: ImageAttachment[]
  commands?: Command[]
  messageId: string
  cwd: string
  delegation?: ChatDelegationMeta
  via?: 'remote'
  /** The message's id in the stored transcript; absent while it is still streaming. */
  forkId?: string
  onFork?: (messageId: string) => void
  onOpenImage?: (url: string) => void
  onOpenFile?: (path: string) => void
  onRunCommand?: (command: string) => void
}) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const blocks = useMemo(
    () => (role === 'assistant' ? splitChatMedia(text, cwd) : []),
    [role, text, cwd]
  )

  const isLongUserMsg = role === 'user' && (text.split('\n').length > 6 || text.length > 350)

  const handleCopy = useCallback(() => {
    if (!text) return
    void navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }, [text])

  return (
    <div className={`chat-msg ${role}${delegation?.direction === 'incoming' ? ' delegation' : ''}`} data-chat-message-id={messageId}>
      {role === 'assistant' ? (
        <>
          {reasoning ? (
            <details className="chat-reasoning">
              <summary>
                <span className="chat-reasoning-label">{t('Thought')}</span>
                <span className="chat-reasoning-meta">{t('{n} words', { n: countWords(reasoning) })}</span>
                <ChevronRight className="chat-reasoning-caret" size={14} aria-hidden="true" />
              </summary>
              <div className="chat-reasoning-text">{reasoning}</div>
            </details>
          ) : null}
          {text.trim() !== '' && blocks.map((block, i) => block.kind === 'media'
            ? <ChatMedia key={i} media={block} onOpenImage={onOpenImage} />
            : <MarkdownText key={i} text={block.text} onOpenFile={onOpenFile} onRunCommand={onRunCommand} />)}
          {text.trim() !== '' && (
            <div className="chat-msg-actions">
              <button
                className="chat-action-btn"
                onClick={handleCopy}
                title={copied ? t('Copied!') : t('Copy message')}
                aria-label={copied ? t('Copied!') : t('Copy message')}
              >
                {copied ? <Check size={14} style={{ color: '#22c55e' }} /> : <Copy size={14} />}
              </button>
              {forkId && onFork && (
                <button
                  className="chat-action-btn"
                  onClick={() => onFork(forkId)}
                  title={t('Fork chat from here')}
                  aria-label={t('Fork chat from here')}
                >
                  <GitFork size={14} />
                </button>
              )}
            </div>
          )}
        </>
      ) : (
        <>
          {via === 'remote' && (
            <div className="chat-remote-label"><Smartphone size={11} aria-hidden="true" />{t('Remote')}</div>
          )}
          {delegation?.direction === 'incoming' && (
            <div className="chat-delegation-label">
              <span className="chat-delegation-badge">{t('delegation')}</span>
              <span>{delegation.peerKind === 'cli'
                ? t('CLI agent: {name}', { name: delegation.peerName })
                : (isExternalPeer(delegation.peerAgentId)
                  ? t('From {name}', { name: delegation.peerName })
                  : t('From session: {name}', { name: delegation.peerName }))}</span>
            </div>
          )}
          {delegation?.direction === 'result' && delegation.peerKind === 'cli' && (
            <div className="chat-delegation-label">
              <span className="chat-delegation-badge">{t('CLI result')}</span>
              <span>{delegation.peerName}</span>
            </div>
          )}
          {images && images.some(img => img.dataUrl) && (
            <div className="chat-msg-images">
              {images.filter(img => img.dataUrl).map(img => (
                <img
                  key={img.id}
                  src={img.dataUrl}
                  alt={img.name}
                  className="chat-thumb"
                  loading="lazy"
                  decoding="async"
                  onClick={() => onOpenImage?.(img.dataUrl)}
                />
              ))}
            </div>
          )}
          {images && images.some(img => !img.dataUrl && img.path) && (
            <div className="chat-msg-files">
              {images.filter(img => !img.dataUrl && img.path).map(file => (
                <button
                  key={file.id}
                  type="button"
                  className="chat-msg-file"
                  title={file.path}
                  onClick={() => file.path && onOpenFile?.(file.path)}
                >
                  <span className="chat-msg-file-thumb"><FileIcon name={file.name} size={16} /></span>
                  <span className="chat-msg-file-text">
                    <span className="chat-msg-file-name">{file.name}</span>
                    <span className="chat-msg-file-meta">{attachmentMeta(file.name, file.size, file.mimeType)}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
          {text.trim() !== '' && (
            <div className="chat-text">
              <div className={`chat-text-body${isLongUserMsg && !expanded ? ' collapsed' : ''}`}>
                <MentionText text={text} commands={commands} />
              </div>
              {isLongUserMsg && (
                <div className="chat-msg-footer">
                  <button
                    type="button"
                    className="chat-msg-toggle-btn"
                    onClick={() => setExpanded(!expanded)}
                    aria-expanded={expanded}
                  >
                    {expanded ? (
                      <>
                        <ChevronUp size={14} /> {t('Collapse')}
                      </>
                    ) : (
                      <>
                        <ChevronDown size={14} /> {t('Show more')}
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
})

export default FeedMessage
