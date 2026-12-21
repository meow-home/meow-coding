import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, ArrowRight, Check, ChevronDown, ChevronRight, ChevronUp, Copy, FileText, Folder, FolderPlus, GitBranch, MessageSquare, Pencil, RotateCw, Trash2, X } from 'lucide-react'
import type { AgentMode, ChatDelegationMeta, ChatEvent, ChatMessage, ChatTranscriptItem, Command, ContextSection, ImageAttachment, QuestionOption, QueuedMessage, TodoItem, ToolCallData } from '@shared/types'
import { DRAFT_SESSION_ID } from '@shared/types'
import { isExternalPeer } from '@shared/external-api-types'
import { appendStreamDelta } from '@shared/text'
import { contextTokens } from '@shared/usage'
import BackgroundTasksCard from './BackgroundTasksCard'
import ChatInput from './ChatInput'
import ImageLightbox from './ImageLightbox'
import type { ChatInputHandle } from './ChatInput'
import type { MeowPetEvent } from './MeowPet'
import { useChatScroll } from './useChatScroll'
import { buildQuestionAnswer } from './questionAnswer'
import ToolCallCard from './ToolCallCard'
import ToolCluster, { type ClusterStep } from './ToolCluster'
import TodoCard from './TodoCard'
import MarkdownText from './MarkdownText'
import ChatMedia from './ChatMedia'
import { splitChatMedia } from './chatMediaBlocks'
import { openFilePreview } from '../preview/open-preview'
import { useBrowserOcclusion } from '../common/useBrowserOcclusion'
import ContextFooter from './ContextFooter'
import BaseDropdown from '../common/BaseDropdown'
import { SubagentFeedCard, type SubagentOverlayItem } from './SubagentOverlay'
import { clearSubagents, upsertSubagent } from './subagentStore'
import type { SubagentState, SubagentStep } from './subagent-model'
import { countWords } from './reasoning'
import { useT } from '../../i18n'
import { useRichT } from '../../i18n/rich'

type FeedItem =
  | { kind: 'message'; id: string; role: ChatMessage['role']; text: string; reasoning?: string; images?: ImageAttachment[]; delegation?: ChatDelegationMeta }
  | { kind: 'tool'; id: string; call: ToolCallData }
  | { kind: 'cluster'; id: string; steps: ClusterStep[] }
  | { kind: 'error'; id: string; text: string; retryable?: boolean }
  | { kind: 'compaction'; id: string; running?: boolean; failed?: boolean }
  | { kind: 'retry'; id: string; attempt: number; maxAttempts: number; delayMs: number; unbounded?: boolean }
  | { kind: 'notice'; id: string; text: string }
  | { kind: 'subagent'; taskId: string; subagentType?: string; model?: string; description?: string; prompt?: string; text: string; reasoning?: string; result?: string; background?: boolean; tools: string[]; steps?: SubagentStep[]; startedAt: number; endedAt?: number; state: SubagentState }

type SubagentFeedItem = Extract<FeedItem, { kind: 'subagent' }>

// Transcript items (message/tool from the windowed IPC read) share a common
// shape with the row-level FeedItem so paging and live events merge cleanly.
function toFeedItem(it: ChatTranscriptItem): FeedItem {
  if (it.kind === 'message') {
    return {
      kind: 'message', id: it.message.id, role: it.message.role,
      text: it.message.displayText ?? it.message.text,
      reasoning: it.message.reasoning, images: it.message.images, delegation: it.message.delegation
    }
  }
  if (it.kind === 'tool') return { kind: 'tool', id: it.tool.id, call: { ...it.tool } }
  return { kind: 'error', id: it.error.id, text: it.error.message, retryable: it.error.retryable }
}

function feedItemKey(item: FeedItem): string {
  return item.kind === 'subagent' ? `subagent:${item.taskId}` : `${item.kind}:${item.id}`
}

// Walks a flat FeedItem list and folds every `tool` item into a `cluster` row,
// even a single tool call (1-tool clusters still get the "Ran 1 command"
// chrome). Empty assistant messages (no text, no reasoning, no images) are
// dropped entirely AND do not break the run — the agent's loop persists these
// between tool batches (`if (textBuffer || calls.length > 0 || reasoningBuffer)`
// in src/main/agent/loop.ts), so the stored transcript would otherwise scatter
// otherwise-consecutive tools across 1-tool clusters. FeedMessage already drops
// these empty bubbles at render, so the visible result matches a fresh live
// session. Reasoning-only assistant messages (thinking between tool calls) join
// the run as `thought` steps instead of breaking it, so a think → tool → think
// loop reads as one line rather than alternating rows. Thoughts that never meet
// a tool stay ordinary messages. Clustering happens at render time, not in
// state, so transcript paging and live upserts still work against the flat shape.
function clusterToolRows(items: FeedItem[]): FeedItem[] {
  const isAssistantWithoutText = (it: FeedItem): it is FeedItem & { kind: 'message' } =>
    it.kind === 'message' && it.role === 'assistant'
    && (!it.text || it.text.trim() === '')
    && (!it.images || it.images.length === 0)
  const out: FeedItem[] = []
  let run: ClusterStep[] | null = null
  let thoughts: (FeedItem & { kind: 'message' })[] = []
  const toSteps = (ms: typeof thoughts): ClusterStep[] =>
    ms.map(m => ({ kind: 'thought', id: m.id, text: m.reasoning ?? '' }))
  const flush = () => {
    if (run === null) {
      out.push(...thoughts)
    } else {
      run.push(...toSteps(thoughts))
      out.push({ kind: 'cluster', id: run[0].kind === 'tool' ? run[0].call.id : run[0].id, steps: run })
    }
    run = null
    thoughts = []
  }
  for (const item of items) {
    if (item.kind === 'tool') {
      run = [...(run ?? []), ...toSteps(thoughts), { kind: 'tool', call: item.call }]
      thoughts = []
      continue
    }
    if (isAssistantWithoutText(item)) {
      if (item.reasoning && item.reasoning.trim() !== '') thoughts.push(item)
      continue
    }
    flush()
    out.push(item)
  }
  flush()
  return out
}

interface PendingPrompt {
  promptId: string
  promptType: 'permission' | 'question'
  call?: ToolCallData
  question?: string
  options?: QuestionOption[]
  multiple?: boolean
  custom?: boolean
  submitLabel?: string
  skipLabel?: string
  customLabel?: string
}

// Splits user text on @path tokens and highlights them, matching the main-side
// @reference syntax (bare or quoted forms).
const MENTION_SPLIT_RE = /(@[\w./\\-]+)/g
// Leading slash command token ("/init", "/review", ...).
const SLASH_RE = /^(\/[\w-]+)/
// Auto-paging: when the feed scrolls within this many pixels of the top (or
// cannot scroll at all), load the next older transcript page.
const AUTOLOAD_INSET = 120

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
const FeedMessage = memo(function FeedMessage({ role, text, reasoning, images, commands, messageId, cwd, delegation, onOpenImage, onOpenFile, onRunCommand }: {
  role: ChatMessage['role']
  text: string
  reasoning?: string
  images?: ImageAttachment[]
  commands: Command[]
  messageId: string
  cwd: string
  delegation?: ChatDelegationMeta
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
            </div>
          )}
        </>
      ) : (
        <>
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
                  <FileText size={14} aria-hidden="true" />
                  <span className="chat-msg-file-name">{file.name}</span>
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

interface Props {
  agentId: string
  cwd: string
  /** Current git branch of the project (null when the project is not a repo). */
  gitBranch?: string | null
  mode?: AgentMode
  variant?: string
  onModeChange?: (mode: AgentMode) => void
  onVariantChange?: (variant: string | undefined) => void
  onSendDraftMessage?: (textAndImages: { text: string; images?: ImageAttachment[] }) => void
  onOpenSubagent?: (item: SubagentOverlayItem) => void
  /** Opens the Monitors pane (optionally focused on one watch) from the background tasks card. */
  onOpenTasks?: (monitorId?: string, subagentId?: string) => void
  /** Runs a command from a chat command box in this session's terminal panel. */
  onRunCommand?: (command: string) => void
  onOpenGit?: (path: string) => void
  /** Known project folders — the footer picker's options while this session is new. */
  projects?: { path: string; name: string; scratch?: boolean }[]
  onSelectProject?: (path: string) => void
  onChooseFolder?: () => void
  /** Starts the new session in the shared no-folder scratch directory. */
  onStartFromScratch?: () => void
}

function RetryCountdown({ id, attempt, maxAttempts, delayMs, unbounded }: { id: string; attempt: number; maxAttempts: number; delayMs: number; unbounded?: boolean }) {
  const t = useT()
  const [remaining, setRemaining] = useState(() => Math.max(1, Math.ceil(delayMs / 1000)))
  useEffect(() => {
    setRemaining(Math.max(1, Math.ceil(delayMs / 1000)))
    const timer = setInterval(() => setRemaining(r => r <= 1 ? 0 : r - 1), 1000)
    return () => clearInterval(timer)
  }, [delayMs])
  return (
    <div key={id} className="chat-retry">
      {remaining > 0 ? t('Retrying in {n}s…', { n: remaining }) : t('Retrying now…')}
      {' '}
      {unbounded
        ? t('(attempt {attempt} — waiting for the network/API to recover)', { attempt })
        : t('(attempt {attempt}/{max})', { attempt, max: maxAttempts })}
    </div>
  )
}

function ChatPanel({ agentId, cwd, gitBranch, mode = 'build', variant, onModeChange, onVariantChange, onSendDraftMessage, onOpenSubagent, onOpenTasks, onRunCommand, onOpenGit, projects, onSelectProject, onChooseFolder, onStartFromScratch }: Props) {
  const t = useT()
  const rich = useRichT()
  const [items, setItems] = useState<FeedItem[]>([])
  const [running, setRunning] = useState(false)
  // One-shot reaction for the composer mascot: a finished turn bounces, a failed one shakes.
  // The counter (not a timestamp) is what makes two reactions in the same millisecond replay.
  const [petEvent, setPetEvent] = useState<MeowPetEvent | null>(null)
  const petSeqRef = useRef(0)
  // The mascot waits at three dots until the turn produces its first token, then types.
  // Flipped once per turn (not per delta) so streaming never re-renders the panel for it.
  const [turnOutput, setTurnOutput] = useState(false)
  const turnOutputRef = useRef(false)
  const markTurnOutput = useCallback(() => {
    if (turnOutputRef.current) return
    turnOutputRef.current = true
    setTurnOutput(true)
  }, [])
  const [currentMode, setCurrentMode] = useState<AgentMode>(mode)
  const [currentVariant, setCurrentVariant] = useState<string>(variant ?? '')
  // Keep local state in sync with the authoritative main-process config pushed
  // via EventAgentConfig; otherwise a remount reverts to the pre-change mode.
  useEffect(() => setCurrentMode(mode), [mode])
  useEffect(() => setCurrentVariant(variant ?? ''), [variant])
  const [availableVariants, setAvailableVariants] = useState<string[]>([])
  const [pendingPrompt, setPendingPrompt] = useState<PendingPrompt | null>(null)
  const [selectedAction, setSelectedAction] = useState(0)
  const [questionText, setQuestionText] = useState('')
  const [selectedOptions, setSelectedOptions] = useState<string[]>([])
  const [customInput, setCustomInput] = useState(false)
  const [questionIndex, setQuestionIndex] = useState(0)
  const [promptCollapsed, setPromptCollapsed] = useState(false)
  const [contextUsed, setContextUsed] = useState<number | null>(null)
  // True when the transcript tail window we loaded is not the whole transcript
  // (older items exist before it) — drives the "Load earlier" affordance.
  const [hasMore, setHasMore] = useState(false)
  const [sessionCost, setSessionCost] = useState(0)
  const [sessionTokens, setSessionTokens] = useState<{ input: number; output: number } | null>(null)
  const [contextLimit, setContextLimit] = useState<number | null>(null)
  const [compactThreshold, setCompactThreshold] = useState<number | null>(null)
  const [contextSections, setContextSections] = useState<ContextSection[]>([])
  const [commands, setCommands] = useState<Command[]>([])
  const [todos, setTodos] = useState<TodoItem[]>([])
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null)
  // The native browser view paints above all renderer HTML, so the full-screen
  // image lightbox would end up behind the pane while a browser tab is open. It is a
  // 'cover' reason, not an 'overlay' one: the viewer covers the whole window, so the
  // view can be hidden at once — an overlay reason captures the page first and the
  // browser stays painted over the viewer for those frames (a visible beat on open).
  useBrowserOcclusion(!!lightboxUrl, 'cover')
  const [queue, setQueue] = useState<QueuedMessage[]>([])
  const queueRef = useRef<QueuedMessage[]>([])
  // Live sub-agent cards by task id: sub-agent events are the only source (they
  // are never part of the persisted transcript), so each event folds into this
  // map and the feed, the tasks list and the pane all read the same object.
  const subagentItemsRef = useRef(new Map<string, SubagentFeedItem>())
  const [editTarget, setEditTarget] = useState<QueuedMessage | null>(null)
  const [queueCollapsed, setQueueCollapsed] = useState(false)
  const [projectMenuOpen, setProjectMenuOpen] = useState(false)
  const promptRef = useRef<HTMLDivElement>(null)
  const chatInputRef = useRef<ChatInputHandle>(null)
  const scroll = useChatScroll()
  // Stream deltas are accumulated per animation frame: one setItems per frame
  // bounds markdown parsing and feed re-renders, which otherwise saturate the
  // UI thread on every token and make typing in the input lag.
  const deltaBufRef = useRef<{ text: string; reasoning: string }>({ text: '', reasoning: '' })
  const rafRef = useRef<number | null>(null)
  // Id của dòng "Retrying…" đang hiển thị; null = không có dòng nào. Upsert giữ
  // một dòng duy nhất, xóa khi attempt thật sự sinh output hoặc turn kết thúc.
  const retryIdRef = useRef<string | null>(null)
  // Set by step-start: the next delta opens a new assistant bubble, so each
  // model request renders as its own row instead of being glued to the last.
  const newBubbleRef = useRef(false)
  // Bubbles opened since the last step-start, dropped on step-discarded.
  const stepBubbleIdsRef = useRef<string[]>([])
  // The bubble this step's deltas belong to, once one has been opened. A step
  // streams reasoning, announces a tool call, then keeps streaming — the tool
  // row lands in between, so "append to the last row" would split one thought
  // across two bubbles. Targeting the step's own bubble keeps it whole.
  const stepBubbleIdRef = useRef<string | null>(null)
  // Unique ids even when two bubbles open in the same millisecond.
  const bubbleSeqRef = useRef(0)
  const noticeIdRef = useRef<string | null>(null)

  const refreshVariants = useCallback(() => {
    void window.api.getAgentVariants(agentId).then(list => {
      setAvailableVariants(list)
      setCurrentVariant(current => {
        if (current && !list.includes(current)) {
          onVariantChange?.(undefined)
          return ''
        }
        return current
      })
    })
  }, [agentId, onVariantChange])

  const loadContextInfo = useCallback(() => {
    if (agentId === DRAFT_SESSION_ID) return
    void window.api.getContextInfo(agentId).then(info => {
      setContextLimit(info.limit)
      setCompactThreshold(info.compactThreshold)
      setSessionCost(info.sessionCost)
      setContextSections(info.sections ?? [])
    })
  }, [agentId])

  useEffect(() => { refreshVariants(); loadContextInfo() }, [refreshVariants, loadContextInfo])

  useEffect(() => {
    const onModelChanged = (e: Event) => {
      const detail = (e as CustomEvent<{ agentId: string }>).detail
      if (detail?.agentId === agentId) { refreshVariants(); loadContextInfo() }
    }
    window.addEventListener('meow:model-changed', onModelChanged)
    return () => window.removeEventListener('meow:model-changed', onModelChanged)
  }, [agentId, refreshVariants, loadContextInfo])

  useEffect(() => {
    const onComposerInsert = (e: Event) => {
      const detail = (e as CustomEvent<{ agentId: string; text: string }>).detail
      if (detail?.agentId === agentId && typeof detail.text === 'string') {
        chatInputRef.current?.insertText(detail.text)
      }
    }
    window.addEventListener('meow:composer-insert', onComposerInsert)
    return () => window.removeEventListener('meow:composer-insert', onComposerInsert)
  }, [agentId])

  useEffect(() => {
    if (pendingPrompt && pendingPrompt.promptType === 'permission') {
      promptRef.current?.focus()
    }
  }, [pendingPrompt])

  // The prompt is the last row of the feed (see the render below), so a prompt
  // that arrives while the user is reading history would be off-screen — and the
  // agent stays blocked until it is answered. Bring it into view on arrival.
  const promptId = pendingPrompt?.promptId
  const jumpToEnd = scroll.jumpToEnd
  useEffect(() => {
    if (!promptId) return
    jumpToEnd()
  }, [promptId, jumpToEnd])

  const loadTranscript = useCallback(() => {
    if (agentId === DRAFT_SESSION_ID) return
    void window.api.listChatTranscript(agentId).then(({ items: tail, hasMore }) => {
      setItems(prev => {
        const loaded = tail.map(toFeedItem)
        const loadedKeys = new Set(loaded.map(feedItemKey))
        return [...loaded, ...prev.filter(item => !loadedKeys.has(feedItemKey(item)))]
      })
      setHasMore(hasMore)
      // Mức chiếm dụng context = token của assistant message cuối cùng có output,
      // giống cách opencode chọn (subagent-footer.tsx:35). Scans the loaded tail.
      let used: number | null = null
      for (let i = tail.length - 1; i >= 0; i--) {
        const it = tail[i]
        if (it.kind !== 'message') continue
        const tokens = it.message.tokens
        if (it.message.role === 'assistant' && tokens && tokens.output > 0) { used = contextTokens(tokens); break }
      }
      setContextUsed(used)
      scroll.pinSessionToEnd()
    })
  }, [agentId, scroll.pinSessionToEnd])

  // Prepend the page before `items[0]`; guard against double-clicks/repeats and
  // skip ids already in the feed (the tail window may overlap the pages).
  const loadingOlderRef = useRef(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const loadOlder = useCallback(() => {
    if (loadingOlderRef.current) return
    const first = items.find(i => i.kind === 'message' || i.kind === 'tool')
    if (!first) return
    loadingOlderRef.current = true
    setLoadingOlder(true)
    scroll.leaveFollowMode()
    const prevScrollHeight = scroll.feedRef.current?.scrollHeight ?? 0
    void window.api.listChatTranscript(agentId, { limit: 50, beforeId: first.id })
      .then(({ items: older, hasMore }) => {
        setItems(prev => {
          const existing = new Set(prev.map(i => `${i.kind}:${i.kind === 'subagent' ? i.taskId : i.id}`))
          const fresh = older.map(toFeedItem).filter(i => !existing.has(`${i.kind}:${i.kind === 'subagent' ? i.taskId : i.id}`))
          return [...fresh, ...prev]
        })
        setHasMore(hasMore)
        // Everything below the insert point shifted down by the height of the
        // prepended rows; move scrollTop by that amount to keep the viewport
        // anchored to the same content.
        requestAnimationFrame(() => {
          const feed = scroll.feedRef.current
          if (feed) feed.scrollTop += feed.scrollHeight - prevScrollHeight
        })
      })
      .finally(() => { loadingOlderRef.current = false; setLoadingOlder(false) })
  }, [agentId, items, scroll])

  // Infinite-scroll trigger shared by scroll and wheel: page older history when
  // the feed nears the top, or when it does not overflow at all (no scroll
  // events fire, so wheel-up is the only remaining gesture).
  //
  // The session-load pin writes scrollTop on every frame of its settle loop, so
  // mid-pin readings look like "the user is at the top" while the transcript is
  // still laying out. Paging there prepends a page the pin cannot compensate for,
  // leaving the feed thousands of px above the bottom of its window.
  const maybeLoadOlder = useCallback(() => {
    if (loadingOlderRef.current || !hasMore) return
    if (scroll.isPinning()) return
    const feed = scroll.feedRef.current
    if (!feed) return
    if (feed.scrollTop <= AUTOLOAD_INSET || feed.scrollHeight <= feed.clientHeight) loadOlder()
  }, [hasMore, scroll, loadOlder])

  // Wrap the scroll-controller handlers so the paging check runs after the
  // controller has applied its own scroll-mode logic.
  const onFeedScroll = useCallback(() => {
    scroll.onScroll()
    maybeLoadOlder()
  }, [scroll, maybeLoadOlder])

  const onFeedWheel = useCallback((event: React.WheelEvent<HTMLDivElement>) => {
    scroll.onWheel(event)
    if (event.deltaY < 0) maybeLoadOlder()
  }, [scroll, maybeLoadOlder])

  const loadTodos = useCallback(() => {
    if (agentId === DRAFT_SESSION_ID) return
    void window.api.getChatTodos(agentId).then(setTodos)
  }, [agentId])

  const resetView = useCallback(() => {
    setItems([])
    setRunning(false)
    setPendingPrompt(null)
    setSelectedAction(0)
    setQuestionText('')
    setSelectedOptions([])
    setCustomInput(false)
    setPromptCollapsed(false)
    setContextUsed(null)
    setSessionCost(0)
    setSessionTokens(null)
    loadContextInfo()
    setTodos([])
    setQueue([])
    queueRef.current = []
    setEditTarget(null)
    subagentItemsRef.current.clear()
    clearSubagents(agentId)
    loadTranscript()
    loadTodos()
  }, [agentId, loadTranscript, loadTodos, loadContextInfo])

  useEffect(() => {
    if (agentId === DRAFT_SESSION_ID) {
      setItems([])
      setHasMore(false)
      setTodos([])
      setQueue([])
      queueRef.current = []
      setPendingPrompt(null)
      setRunning(false)
      void window.api.listCommands(cwd).then(setCommands)
      return
    }
    loadTranscript()
    loadTodos()
    void window.api.listCommands(cwd).then(setCommands)
    // The agent may already be mid-turn from before a project switch/remount;
    // restore the running state so the Stop button and indicator come back.
    void window.api.isChatRunning(agentId).then(setRunning)
    // The agent may be waiting on a permission/question prompt from before a
    // remount (tab switch). Restore it so the popup comes back and the agent
    // isn't left hanging with no way to answer.
    void window.api.getPendingPrompt(agentId).then(info => {
      if (!info) return
      setPendingPrompt({
        promptId: info.promptId,
        promptType: info.kind,
        call: info.call,
        question: info.question,
        options: info.options,
        multiple: info.multiple,
        custom: info.custom,
        submitLabel: info.submitLabel,
        skipLabel: info.skipLabel,
        customLabel: info.customLabel
      })
      setSelectedAction(0)
      setSelectedOptions([])
      setCustomInput(false)
      setQuestionText('')
      setQuestionIndex(0)
    })
    const off = window.api.onChatEvent(e => applyEvent(e))
    return off
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId, cwd])

  const openFile = useCallback((p: string) => {
    void openFilePreview({ path: p, root: cwd, agentId })
  }, [cwd, agentId])

  // Applies deltas accumulated during one animation frame. Copy-on-write keeps
  // the updater pure and gives memoized rows a fresh object with new text.
  const flushDeltas = useCallback(() => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    const { text, reasoning } = deltaBufRef.current
    if (!text && !reasoning) return
    deltaBufRef.current = { text: '', reasoning: '' }
    const forceNew = newBubbleRef.current
    newBubbleRef.current = false
    const newId = `a-${Date.now()}-${++bubbleSeqRef.current}`
    const targetId = stepBubbleIdRef.current
    setItems(prev => {
      const next = [...prev]
      const target = targetId ? next.findIndex(i => i.kind === 'message' && i.id === targetId) : -1
      if (target >= 0) {
        const row = next[target]
        if (row.kind === 'message') {
          next[target] = {
            ...row,
            text: text ? appendStreamDelta(row.text, text) : row.text,
            reasoning: reasoning ? appendStreamDelta(row.reasoning ?? '', reasoning) : row.reasoning
          }
        }
        return next
      }
      const last = next[next.length - 1]
      if (!forceNew && last && last.kind === 'message' && last.role === 'assistant') {
        next[next.length - 1] = {
          ...last,
          text: text ? appendStreamDelta(last.text, text) : last.text,
          reasoning: reasoning ? appendStreamDelta(last.reasoning ?? '', reasoning) : last.reasoning
        }
      } else {
        next.push({ kind: 'message', id: newId, role: 'assistant', text, reasoning: reasoning || undefined })
      }
      return next
    })
    if (forceNew) {
      stepBubbleIdsRef.current.push(newId)
      stepBubbleIdRef.current = newId
    }
  }, [setItems])

  useEffect(() => () => {
    if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
  }, [])

  // Reconcile the feed scroll after committed layout changes: keeps the active
  // anchor pinned while streaming and follows the tail otherwise.
  useLayoutEffect(() => {
    scroll.reconcile()
  }, [items, running, queue, scroll.reconcile])

  const applyEvent = useCallback((e: ChatEvent) => {
    if (e.agentId !== agentId) return
    // Retry đã kết thúc (attempt sinh output hoặc turn chết) → bỏ dòng tạm.
    const clearRetry = () => {
      if (retryIdRef.current == null) return
      retryIdRef.current = null
      setItems(prev => prev.filter(i => i.kind !== 'retry'))
    }
    const clearNotice = () => {
      if (noticeIdRef.current == null) return
      const id = noticeIdRef.current
      noticeIdRef.current = null
      setItems(prev => prev.filter(i => !(i.kind === 'notice' && i.id === id)))
    }
    if (e.type === 'subagent-event') {
      // The sub-agent card is a live object shared by the feed, the tasks list
      // and its pane; the ref is the source of truth so the next event can be
      // folded without reading React state (an updater must stay pure).
      const at = Date.now()
      const base: SubagentFeedItem = subagentItemsRef.current.get(e.taskId) ?? {
        kind: 'subagent', taskId: e.taskId, text: '', tools: [], steps: [], startedAt: at, state: 'running'
      }
      const next: SubagentFeedItem = { ...base }
      if (e.sub === 'delta' && e.text) next.text += e.text
      if (e.sub === 'delta' && e.reasoning) next.reasoning = (next.reasoning ?? '') + e.reasoning
      if (e.sub === 'start') {
        if (e.subagentType) next.subagentType = e.subagentType
        if (e.model) next.model = e.model
        if (e.background) next.background = true
        if (e.description) next.description = e.description
        if (e.prompt) next.prompt = e.prompt
      }
      if (e.sub === 'tool' && e.tool) {
        if (!next.tools.includes(e.tool)) next.tools = [...next.tools, e.tool]
        const stepId = e.toolId ?? `${e.tool}:${at}`
        const steps = next.steps ?? []
        if (!steps.some(step => step.id === stepId)) {
          next.steps = [...steps, { id: stepId, name: e.tool, detail: e.toolDetail, startedAt: at }]
        }
      }
      if (e.sub === 'tool-end' && e.toolId) {
        next.steps = (next.steps ?? []).map(step =>
          step.id === e.toolId && step.endedAt === undefined ? { ...step, endedAt: at } : step)
      }
      if (e.sub === 'done') {
        next.state = e.state ?? 'completed'
        next.endedAt = at
        if (e.result) next.result = e.result
        // A failed subagent carries the real reason on the done event; show it
        // in place of any partial text so the card and the pane surface the
        // cause instead of a bare "error".
        if (e.state === 'error' && e.text) next.text = e.text
      }
      subagentItemsRef.current.set(e.taskId, next)
      upsertSubagent({ ...next, agentId })
      setItems(prev => {
        const idx = prev.findIndex(i => i.kind === 'subagent' && i.taskId === e.taskId)
        const arr = [...prev]
        if (idx >= 0) arr[idx] = next
        else arr.push(next)
        return arr
      })
      return
    }
    if (e.type === 'todo-updated') {
      setTodos(e.todos)
      return
    }
    if (e.type === 'queue-updated') {
      const prev = queueRef.current
      queueRef.current = e.queue
      setQueue(e.queue)
      // A queued message the user is editing can leave the queue without being
      // sent — removed, or drained into a turn. Keeping its id as editTarget
      // would make the next Enter call editQueued() on a message that is no
      // longer there: the composer clears and nothing is sent, which reads as
      // "my message disappeared".
      setEditTarget(cur => (cur && !e.queue.some(q => q.id === cur.id) ? null : cur))
      const started = prev.find(p => !e.queue.some(q => q.id === p.id))
      if (started) {
        const optimisticId = 'u-' + started.id
        scroll.startTurnAnchor(optimisticId)
        setItems(prevItems => [...prevItems, {
          kind: 'message', id: optimisticId, role: 'user',
          text: started.displayText ?? started.text, images: started.images
        }])
      }
      return
    }
    if (e.type === 'user-message') {
      clearRetry()
      scroll.replaceActiveAnchorId(e.message.id)
      setItems(prev => {
        // The desktop UI adds user rows optimistically (local send, 'u-' ids)
        // and via queue-updated. The echo is the truth for that send: replace
        // the pending optimistic row wherever it sits. Text may differ (a
        // slash command's raw text resolves to a different prompt), so don't
        // compare content — an unreplaced 'u-' row is the one to replace.
        // Never drop two identical remote messages (store ids are UUIDs).
        let idx = -1
        for (let i = prev.length - 1; i >= 0; i--) {
          const it = prev[i]
          if (it.kind === 'message' && it.role === 'user' && it.id.startsWith('u-')) {
            idx = i
            break
          }
        }
        const row = { kind: 'message' as const, id: e.message.id, role: 'user' as const, text: e.message.displayText ?? e.message.text, images: e.message.images, delegation: e.message.delegation }
        if (idx >= 0) {
          const next = [...prev]
          next[idx] = row
          return next
        }
        return [...prev, row]
      })
      return
    }
if (e.type === 'usage') {
      setContextUsed(contextTokens(e.tokens))
      setSessionCost(e.sessionCost)
      setSessionTokens(e.sessionTokens)
      return
    }
    if (e.type === 'notice') {
      setItems(prev => [...prev, { kind: 'notice', id: 'n-' + Date.now(), text: e.text }])
      return
    }
    if (e.type === 'compaction-start') {
      setItems(prev => [...prev, { kind: 'compaction', id: 'c-' + Date.now(), running: true }])
      return
    }
    if (e.type === 'compacted' || e.type === 'compaction-failed') {
      setItems(prev => {
        // Turn the in-progress line into its final state; if none is pending
        // (e.g. older sessions), just append the result line.
        const running = [...prev].reverse().find(
          (i): i is FeedItem & { kind: 'compaction'; running: boolean } => i.kind === 'compaction' && i.running === true
        )
        if (running) {
          return prev.map(i =>
            i === running
              ? { kind: 'compaction', id: running.id, running: false, failed: e.type === 'compaction-failed' }
              : i
          )
        }
        return [...prev, { kind: 'compaction', id: 'c-' + Date.now(), failed: e.type === 'compaction-failed' }]
      })
      return
    }
    if (e.type === 'retry') {
      // Upsert một dòng duy nhất: retry liên tiếp chỉ cập nhật số attempt.
      const id = retryIdRef.current ?? 'r-' + Date.now()
      retryIdRef.current = id
      setItems(prev => {
        const idx = prev.findIndex(i => i.kind === 'retry' && i.id === id)
        const row: FeedItem & { kind: 'retry' } = {
          kind: 'retry', id, attempt: e.attempt, maxAttempts: e.maxAttempts, delayMs: e.delayMs, unbounded: e.unbounded
        }
        if (idx >= 0) {
          const next = [...prev]
          next[idx] = row
          return next
        }
        return [...prev, row]
      })
      return
    }
    if (e.type === 'message-removed') {
      setItems(prev => prev.filter(i =>
        !(i.kind === 'message' && (i.id === e.messageId || i.id === 'u-' + e.messageId))
      ))
      return
    }
    if (e.type === 'error-removed') {
      setItems(prev => prev.filter(i => !(i.kind === 'error' && i.id === e.errorId)))
      return
    }
    if (e.type === 'done' || e.type === 'error') {
      clearRetry()
      clearNotice()
      flushDeltas()
      setRunning(false)
      setPendingPrompt(null)
      turnOutputRef.current = false
      setTurnOutput(false)
      // A user Stop is not an outcome, so the pet stays put; every other ending is one. A turn
      // that lands while the window is in the background gets a hop instead of a celebration —
      // you were not looking at the transcript.
      if (e.type === 'error' || (e.type === 'done' && e.reason !== 'complete' && e.reason !== 'stopped')) {
        setPetEvent({ kind: 'error', nonce: ++petSeqRef.current })
      } else if (e.type === 'done') {
        setPetEvent({ kind: document.hasFocus() ? 'happy' : 'notify', nonce: ++petSeqRef.current })
      }
      if (e.type === 'error') {
        // The id comes from main (the persisted error item), so the card and a
        // later error-removed event refer to the same row.
        setItems(prev => [...prev, {
          kind: 'error', id: e.errorId ?? 'err-' + Date.now(), text: e.message, retryable: e.retryable
        }])
      } else if (e.reason === 'length') {
        setItems(prev => [...prev, {
          kind: 'error',
          id: 'cut-' + Date.now(),
          text: t('The model hit its output limit, so this answer is cut off. Ask it to continue where it stopped.')
        }])
      } else if (e.reason === 'refusal') {
        setItems(prev => [...prev, {
          kind: 'error',
          id: 'refusal-' + Date.now(),
          text: t('The model declined to answer.')
        }])
      } else if (e.reason === 'stuck') {
        const text = e.stuckCategory === 'stream'
          ? t('Stopped: the model kept repeating itself after automatic recovery.')
          : e.stuckCategory === 'tool'
            ? (e.stuckTool
                ? t('Stopped: the model kept repeating the {tool} tool after automatic recovery.', { tool: e.stuckTool })
                : t('Stopped: the model kept repeating the same tool after automatic recovery.'))
            : t('The model could not make progress and the turn was stopped. Try rewording your request or sending a new message.')
        setItems(prev => [...prev, { kind: 'error', id: 'stuck-' + Date.now(), text }])
      }
      return
    }
    if (e.type === 'session-created') {
      resetView()
      return
    }
    if (e.type === 'turn-started') {
      clearRetry()
      turnOutputRef.current = false
      setTurnOutput(false)
      setRunning(true)
      return
    }
    if (e.type === 'prompt-request') {
      // The agent is blocked until this is answered, so the pet hops to get your attention.
      setPetEvent({ kind: 'notify', nonce: ++petSeqRef.current })
      setPendingPrompt({
        promptId: e.promptId,
        promptType: e.kind,
        call: e.call,
        question: e.question,
        options: e.options,
        multiple: e.multiple,
        custom: e.custom,
        submitLabel: e.submitLabel,
        skipLabel: e.skipLabel,
        customLabel: e.customLabel
      })
      setSelectedAction(0)
      setSelectedOptions([])
      setCustomInput(false)
      setQuestionText('')
      setQuestionIndex(0)
      setPromptCollapsed(false)
      return
    }
    if (e.type === 'step-start') {
      flushDeltas()
      newBubbleRef.current = true
      stepBubbleIdsRef.current = []
      stepBubbleIdRef.current = null
      return
    }
    if (e.type === 'step-discarded') {
      flushDeltas()
      const drop = new Set(stepBubbleIdsRef.current)
      stepBubbleIdsRef.current = []
      stepBubbleIdRef.current = null
      const id = 'n-' + Date.now()
      noticeIdRef.current = id
      setItems(prev => [
        ...prev.filter(i => !(i.kind === 'message' && drop.has(i.id))),
        {
          kind: 'notice',
          id,
          text: e.recovery
            ? t('[meow] Model started repeating itself — recovering ({level}/{of})', { level: e.recovery.level, of: e.recovery.of })
            : t('[meow] Model kept repeating itself — waiting for your answer')
        }
      ])
      return
    }
    if (e.type === 'text-delta' || e.type === 'reasoning-delta') {
      markTurnOutput()
      clearRetry()
      clearNotice()
      const buf = deltaBufRef.current
      if (e.type === 'text-delta') buf.text += e.delta
      else buf.reasoning += e.delta
      if (rafRef.current == null) {
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null
          flushDeltas()
        })
      }
      return
    }
    clearRetry()
    // Commit any buffered reasoning/text BEFORE the tool row. A tool call is
    // announced mid-stream, so without this flush the first half of the thought
    // is committed as a bubble, the tool row lands, and the rest of the SAME
    // thought opens a second bubble after it — one thought reads as two, the
    // second one cut. Flushing first keeps the thought whole and above its tool.
    flushDeltas()
    markTurnOutput()
    setItems(prev => {
      const next = [...prev]
      if (e.type === 'tool-start') {
        const idx = next.findIndex(i => i.kind === 'tool' && i.id === e.call.id)
        const row = { kind: 'tool' as const, id: e.call.id, call: { ...e.call } }
        if (idx >= 0) next[idx] = row
        else next.push(row)
      } else if (e.type === 'tool-result') {
        const idx = next.findIndex(i => i.kind === 'tool' && i.id === e.call.id)
        const row = { kind: 'tool' as const, id: e.call.id, call: { ...e.call } }
        if (idx >= 0) next[idx] = row
        else next.push(row)
      }
      return next
    })
  }, [agentId, flushDeltas, markTurnOutput, resetView, scroll.replaceActiveAnchorId, scroll.startTurnAnchor])

  const send = useCallback((text: string, images?: ImageAttachment[]) => {
    const trimmed = text.trim()
    if (!trimmed && (!images || images.length === 0)) return
    const isDraft = agentId === DRAFT_SESSION_ID && Boolean(onSendDraftMessage)
    const m = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(trimmed)
    const command = m ? commands.find(c => c.name === m[1]) : undefined
    // A system command (/new, /compact) emits no user-message/done pair, so an
    // optimistic row and running state would never be cleared.
    if (!isDraft && m && command?.type === 'system') {
      void window.api.runCommand(agentId, m[1], m[2] ?? '', images)
      return
    }
    // When a turn is already running the message is queued in main; the
    // user message row appears only once the queue drains and the turn starts.
    if (!running) {
      const optimisticId = 'u-' + Date.now()
      scroll.startTurnAnchor(optimisticId)
      setItems(prev => [...prev, {
        kind: 'message', id: optimisticId, role: 'user', text: trimmed, images
      }])
      setRunning(true)
    }
    if (isDraft && onSendDraftMessage) {
      onSendDraftMessage({ text: trimmed, images })
    } else {
      if (m && command) {
        void window.api.runCommand(agentId, m[1], m[2] ?? '', images)
      } else {
        void window.api.sendChat(agentId, trimmed, images)
      }
    }
  }, [agentId, commands, running, scroll.startTurnAnchor, onSendDraftMessage])

  const handleStop = useCallback(() => {
    void window.api.stopChat(agentId)
  }, [agentId])

  const handleVariantChange = useCallback((v: string) => {
    setCurrentVariant(v)
    onVariantChange?.(v === '' ? undefined : v)
  }, [onVariantChange])

  // Queue row actions: send now (interrupt the turn), edit, remove.
  const sendQueuedNow = useCallback((id: string) => {
    void window.api.sendQueuedNow(agentId, id)
  }, [agentId])

  const editQueuedMessage = useCallback((q: QueuedMessage) => {
    setEditTarget({ ...q, text: q.displayText ?? q.text })
  }, [])

  const removeQueuedMessage = useCallback((id: string) => {
    void window.api.removeQueued(agentId, id)
  }, [agentId])

  const openGitView = useCallback(() => {
    onOpenGit?.(cwd)
    // The Git pane may already be mounted on its History tab; ask it to show Changes.
    window.dispatchEvent(new CustomEvent('meow:git-changes'))
  }, [cwd, onOpenGit])

  const handleEditSubmit = useCallback((id: string, text: string) => {
    void window.api.editQueued(agentId, id, text)
    setEditTarget(null)
  }, [agentId])

  const handleEditCancel = useCallback(() => setEditTarget(null), [])

  // Alt+Enter in the composer: send the message at the head of the queue now.
  // Reads the ref so the callback stays stable for the memoized ChatInput.
  const handleSendQueuedNow = useCallback(() => {
    const first = queueRef.current[0]
    if (first) void window.api.sendQueuedNow(agentId, first.id)
  }, [agentId])

  // The workspace's display name, so the footer agrees with the sidebar and the
  // picker's own rows (it falls back to the folder basename for an unknown cwd).
  const currentProject = projects?.find(p => p.path === cwd)
  const isScratch = Boolean(currentProject?.scratch)
  const projectName = (isScratch ? t('Start from scratch') : currentProject?.name)
    ?? cwd.split(/[\\/]/).filter(Boolean).pop()
    ?? cwd
  // Only a session that has not started yet can move to another project: once the
  // first message materializes the agent, its cwd is fixed.
  const canPickProject = agentId === DRAFT_SESSION_ID && Boolean(projects && onSelectProject && onChooseFolder)

  const handleUndo = useCallback(() => {
    void window.api.undoChat(agentId).then(ok => {
      if (ok) {
        loadTranscript()
        loadTodos()
      }
    })
  }, [agentId, loadTranscript, loadTodos])

  const handleRedo = useCallback(() => {
    void window.api.redoChat(agentId).then(ok => {
      if (ok) {
        loadTranscript()
        loadTodos()
      }
    })
  }, [agentId, loadTranscript, loadTodos])

  // Retry on an error card: main drops the persisted error and resumes the turn
  // with a continuation instruction; the card disappears via `error-removed`.
  const handleRetry = useCallback((errorId: string) => {
    void window.api.retryChat(agentId, errorId)
  }, [agentId])

  const respond = useCallback((promptId: string, allow: boolean, text?: string, always = false) => {
    void window.api.respondPrompt(agentId, promptId, { allow, text, always })
    setPendingPrompt(null)
    setSelectedAction(0)
    setQuestionText('')
    setSelectedOptions([])
    setCustomInput(false)
    setQuestionIndex(0)
    setPromptCollapsed(false)
  }, [agentId])

  const toggleOption = useCallback((label: string) => {
    setSelectedOptions(prev => prev.includes(label) ? prev.filter(l => l !== label) : [...prev, label])
  }, [])

  const submitQuestion = useCallback(() => {
    if (!pendingPrompt || pendingPrompt.promptType !== 'question') return
    const text = buildQuestionAnswer({
      options: pendingPrompt.options,
      customInput,
      questionText,
      selectedOptions
    })
    if (!text.trim()) return
    respond(pendingPrompt.promptId, true, text)
  }, [pendingPrompt, customInput, questionText, selectedOptions, respond])

  // Skip is the composer's Stop: the user declines to answer and the turn ends
  // (the tool reports the question as unanswered, so the next turn still sees
  // it). The prompt is cleared here as well, so the card cannot linger when the
  // turn had already finished and no `done` event is coming.
  const skipQuestion = useCallback(() => {
    setPendingPrompt(null)
    void window.api.stopChat(agentId)
  }, [agentId])

  const startCustomInput = useCallback(() => {
    setCustomInput(v => !v)
    if (pendingPrompt && !pendingPrompt.multiple) setSelectedOptions([])
  }, [pendingPrompt])

  const switchMode = useCallback((m: AgentMode) => {
    setCurrentMode(m)
    onModeChange?.(m)
  }, [onModeChange])

  const cycleAction = useCallback((delta: number) => {
    setSelectedAction(prev => (prev + delta + 3) % 3)
  }, [])

  const runSelected = useCallback(() => {
    if (!pendingPrompt || pendingPrompt.promptType !== 'permission') return
    if (selectedAction === 0) respond(pendingPrompt.promptId, true)
    else if (selectedAction === 1) respond(pendingPrompt.promptId, true, undefined, true)
    else respond(pendingPrompt.promptId, false)
  }, [pendingPrompt, selectedAction, respond])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!pendingPrompt || pendingPrompt.promptType !== 'permission') return
      const target = e.target as HTMLElement
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return
      if (e.key === 'Tab') { e.preventDefault(); cycleAction(e.shiftKey ? -1 : 1) }
      else if (e.key === 'ArrowRight') { e.preventDefault(); cycleAction(1) }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); cycleAction(-1) }
      else if (e.key === 'Enter') { e.preventDefault(); runSelected() }
      else if (e.key === '1') { e.preventDefault(); respond(pendingPrompt.promptId, true) }
      else if (e.key === '2') { e.preventDefault(); respond(pendingPrompt.promptId, true, undefined, true) }
      else if (e.key === '3') { e.preventDefault(); respond(pendingPrompt.promptId, false) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pendingPrompt, cycleAction, runSelected, respond])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!pendingPrompt || pendingPrompt.promptType !== 'question') return
      const target = e.target as HTMLElement
      const inField = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
      const inPromptField = inField && target.classList.contains('chat-prompt-input')
      const optionCount = pendingPrompt.options?.length ?? 0
      // Esc closes the free-text field when it is an optional answer row; on a
      // text-only question (or with focus outside any field) it skips. Esc in
      // the composer must not kill the turn just because a prompt is pending.
      if (e.key === 'Escape') {
        if (inPromptField && customInput) {
          e.preventDefault()
          setCustomInput(false)
          setQuestionIndex(optionCount)
        } else if (inPromptField || !inField) {
          e.preventDefault()
          skipQuestion()
        }
        return
      }
      if (inField) return
      const custom = optionCount > 0 && pendingPrompt.custom !== false
      const submit = pendingPrompt.multiple && !customInput && optionCount > 0
      const total = optionCount + (custom ? 1 : 0) + (submit ? 1 : 0)
      if (total === 0) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        e.preventDefault()
        setQuestionIndex(prev => (prev + 1) % total)
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        e.preventDefault()
        setQuestionIndex(prev => (prev - 1 + total) % total)
      } else if (e.key === 'Enter') {
        e.preventDefault()
        if (questionIndex < optionCount) {
          const opt = pendingPrompt.options![questionIndex]
          if (pendingPrompt.multiple) {
            toggleOption(opt.label)
          } else {
            respond(pendingPrompt.promptId, true, opt.label)
          }
        } else if (custom && questionIndex === optionCount) {
          startCustomInput()
        } else if (submit) {
          submitQuestion()
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pendingPrompt, questionIndex, customInput, toggleOption, respond, startCustomInput, skipQuestion])

  const permissionActions = [
    { label: t('Allow'), key: '1', run: () => pendingPrompt && respond(pendingPrompt.promptId, true) },
    { label: t('Always'), key: '2', run: () => pendingPrompt && respond(pendingPrompt.promptId, true, undefined, true) },
    { label: t('Deny'), key: '3', run: () => pendingPrompt && respond(pendingPrompt.promptId, false) }
  ]

  // Question footer is driven by one state machine: the free-text field wins
  // whenever it is visible, otherwise the card shows exactly one action row
  // (Submit for multi-select + Skip). Labels come from the model with safe
  // defaults for older prompts.
  const questionOptions = pendingPrompt?.options ?? []
  const questionOptionCount = questionOptions.length
  const questionHasOptions = questionOptionCount > 0
  const questionAllowCustom = pendingPrompt?.custom !== false
  const questionInputVisible = pendingPrompt?.promptType === 'question' && (customInput || !questionHasOptions)
  const questionShowSubmit = questionHasOptions && pendingPrompt?.multiple === true && !questionInputVisible
  const questionShowSkip = questionHasOptions && !questionInputVisible
  const questionSubmitLabel = pendingPrompt?.submitLabel ?? t('Submit')
  const questionSkipLabel = pendingPrompt?.skipLabel ?? t('Skip')
  const questionCustomLabel = pendingPrompt?.customLabel ?? t('Type your own answer')
  const questionSubmitIndex = questionOptionCount + (questionAllowCustom ? 1 : 0)

  const feedRows = clusterToolRows(items)

  return (
    <div className="chat-panel" style={{ display: 'flex', flexDirection: 'row', flex: 1, minHeight: 0, position: 'relative' }}>
      <div className="chat-panel-main" style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, position: 'relative' }}>
        {lightboxUrl && (
          <ImageLightbox key={lightboxUrl} url={lightboxUrl} onClose={() => setLightboxUrl(null)} />
        )}
        <div className="chat-history-actions">
        <button className="btn small" title={t('Undo last turn')} onClick={handleUndo} disabled={running}>{t('Undo')}</button>
        <button className="btn small" title={t('Redo undone turn')} onClick={handleRedo} disabled={running}>{t('Redo')}</button>
      </div>
      <div className="chat-feed-wrap">

        <div
          className="chat-feed"
          ref={scroll.feedRef}
          tabIndex={0}
          onScroll={onFeedScroll}
          onWheel={onFeedWheel}
          onTouchMove={scroll.onTouchMove}
          onPointerDown={scroll.onPointerDown}
          onPointerUp={scroll.onPointerUp}
          onKeyDown={scroll.onKeyDown}
        >
        <div className="chat-feed-content" ref={scroll.contentRef}>
        {loadingOlder && (
          <div className="chat-loading-older">{t('Loading earlier messages…')}</div>
        )}
        {feedRows.map((item, index) => {
          if (item.kind === 'compaction') {
            return (
              <div key={item.id} className={`chat-compacted ${item.failed ? 'failed' : ''} ${item.running ? 'running' : ''}`}>
                {item.running ? t('Compacting context…') : (item.failed ? t('Context compaction failed') : t('Context compacted'))}
              </div>
            )
          }
          if (item.kind === 'retry') {
            return (
              <RetryCountdown key={item.id} id={item.id} attempt={item.attempt} maxAttempts={item.maxAttempts} delayMs={item.delayMs} unbounded={item.unbounded} />
            )
          }
          if (item.kind === 'notice') {
            return <div key={item.id} className="chat-compacted running">{item.text}</div>
          }
          if (item.kind === 'message') {
            // text can be absent on legacy/malformed stored messages; treat it
            // as empty so the feed never throws mid-render (that used to
            // unmount the whole app into a black window).
            const text = item.text ?? ''
            if (item.role === 'assistant' && text.trim() === '' && !item.reasoning) return null
            // The truncation-resume nudge is a persisted user message; keep it
            // out of the feed so the assistant bubble reads as one answer.
            if (item.role === 'user' && text.startsWith('<system-reminder>')) return null
            return (
              <FeedMessage
                key={item.id}
                messageId={item.id}
                role={item.role}
                text={text}
                reasoning={item.reasoning}
                images={item.images}
                delegation={item.delegation}
                commands={commands}
                cwd={cwd}
                onOpenImage={setLightboxUrl}
                onOpenFile={openFile}
                onRunCommand={onRunCommand}
              />
            )
          }
          if (item.kind === 'tool') {
            return <ToolCallCard key={item.id} call={item.call} />
          }
          if (item.kind === 'cluster') {
            return <ToolCluster
              key={item.id}
              firstId={item.id}
              steps={item.steps}
              live={running && index === feedRows.length - 1}
              cwd={cwd}
              onOpenChanges={openGitView}
              onOpenImage={setLightboxUrl}
            />
          }
          if (item.kind === 'subagent') {
            return (
              <SubagentFeedCard
                key={item.taskId}
                item={{ ...item, agentId }}
                onOpen={target => onOpenSubagent?.(target)}
              />
            )
          }
          return (
            <div key={item.id} className="chat-error-card">
              <div className="chat-error-card-icon" aria-hidden="true">
                <AlertCircle size={16} />
              </div>
              <div className="chat-error-card-body">
                <div className="chat-error-card-title">{t('Something went wrong')}</div>
                <div className="chat-error-card-text">{item.text}</div>
                <div className="chat-error-card-actions">
                  {item.retryable && (
                    <button
                      className="btn small chat-error-retry"
                      onClick={() => handleRetry(item.id)}
                      disabled={running}
                      title={t('Ask the agent to continue from where it stopped')}
                    >
                      <RotateCw size={13} aria-hidden="true" />
                      {t('Retry')}
                    </button>
                  )}
                  <button
                    className="btn small chat-error-copy"
                    onClick={() => void navigator.clipboard.writeText(item.text)}
                    title={t('Copy error text')}
                  >
                    {t('Copy')}
                  </button>
                </div>
              </div>
            </div>
          )
        })}
        {running && <div className="chat-running">{t('Meow is working…')}</div>}
        {onOpenTasks && <BackgroundTasksCard agentId={agentId} onOpenPane={onOpenTasks} />}
        {todos.length > 0 && <TodoCard todos={todos} />}
        {pendingPrompt && (
          <div className="chat-prompt" ref={pendingPrompt.promptType === 'permission' ? promptRef : undefined}
            tabIndex={pendingPrompt.promptType === 'permission' ? -1 : undefined}>
            <div className="chat-prompt-head">
              <span className={`chat-prompt-badge ${pendingPrompt.promptType}`}>
                {pendingPrompt.promptType.toUpperCase()}
              </span>
              <span className="chat-prompt-head-label">
                {pendingPrompt.promptType === 'permission' ? t('Permission Request') : t('Agent Question')}
              </span>
              <button
                className={`chat-prompt-toggle ${promptCollapsed ? 'collapsed' : ''}`}
                title={promptCollapsed ? t('Expand') : t('Collapse')}
                aria-label={promptCollapsed ? t('Expand prompt') : t('Collapse prompt')}
                onClick={() => setPromptCollapsed(v => !v)}
              >
                <ChevronDown size={12} aria-hidden="true" />
              </button>
              {pendingPrompt.promptType === 'question' && (
                <button
                  className="chat-prompt-close"
                  title={t('{label} — ends the turn', { label: questionSkipLabel })}
                  aria-label={t('Skip question')}
                  onClick={skipQuestion}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              )}
            </div>
            {promptCollapsed && (pendingPrompt.promptType === 'permission' ? (
              <div className="chat-prompt-collapsed-text">
                {rich('Meow wants to run {tool}', { tool: <code>{pendingPrompt.call?.tool}</code> })}
              </div>
            ) : (
              <div className="chat-prompt-collapsed-text"><MarkdownText text={pendingPrompt.question ?? ''} /></div>
            ))}
            {!promptCollapsed && (pendingPrompt.promptType === 'permission' ? (
              <>
                <div className="chat-prompt-text">
                  {rich('Meow wants to run {tool}:', { tool: <code>{pendingPrompt.call?.tool}</code> })}
                </div>
                <div className="chat-prompt-actions">
                  {permissionActions.map((a, i) => (
                    <button
                      key={a.label}
                      className={[
                        i === 0 ? 'allow' : '',
                        i === 1 ? 'always' : '',
                        selectedAction === i ? 'selected' : ''
                      ].filter(Boolean).join(' ')}
                      onClick={a.run}
                    >
                      {a.label} <kbd>{a.key}</kbd>
                    </button>
                  ))}
                </div>
                <div className="chat-prompt-hint">{t('←/→ or Tab to select, Enter to confirm')}</div>
              </>
            ) : (
              <>
                <div className="chat-prompt-text">
                  <MarkdownText text={pendingPrompt.question ?? ''} />
                  {pendingPrompt.multiple && <span className="chat-prompt-multi-hint"> {t('(select all that apply)')}</span>}
                </div>
                {questionHasOptions && (
                  <div className="chat-options">
                    {questionOptions.map((opt, i) => {
                      const selected = selectedOptions.includes(opt.label)
                      return (
                        <button
                          key={opt.label + i}
                          className={`chat-option ${selected ? 'selected' : ''} ${questionIndex === i ? 'focused' : ''}`}
                          aria-pressed={pendingPrompt.multiple ? selected : undefined}
                          onClick={() => (pendingPrompt.multiple
                            ? toggleOption(opt.label)
                            : respond(pendingPrompt.promptId, true, opt.label))}
                        >
                          {pendingPrompt.multiple
                            ? <span className="chat-check"><Check size={10} strokeWidth={3} aria-hidden="true" /></span>
                            : <span className="chat-option-mark">{i + 1}.</span>}
                          <span className="chat-option-text">
                            <span className="chat-option-label">{opt.label}</span>
                            {opt.description && <span className="chat-option-desc">{opt.description}</span>}
                          </span>
                        </button>
                      )
                    })}
                    {questionAllowCustom && (
                      <button
                        className={`chat-option custom ${customInput ? 'selected' : ''} ${questionIndex === questionOptionCount ? 'focused' : ''}`}
                        aria-pressed={pendingPrompt.multiple ? customInput : undefined}
                        onClick={startCustomInput}
                      >
                        {pendingPrompt.multiple
                          ? <span className="chat-check"><Check size={10} strokeWidth={3} aria-hidden="true" /></span>
                          : <span className="chat-option-mark">{questionOptionCount + 1}.</span>}
                        <span className="chat-option-text">
                          <span className="chat-option-label">{questionCustomLabel}</span>
                        </span>
                      </button>
                    )}
                  </div>
                )}
                {questionInputVisible ? (
                  <div className="chat-prompt-input-wrap">
                    <input
                      autoFocus
                      className="chat-prompt-input"
                      value={questionText}
                      placeholder={t('Answer...')}
                      onChange={e => setQuestionText(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          submitQuestion()
                        }
                      }}
                    />
                    <div className="chat-prompt-input-hint">
                      {customInput ? t('Enter to send · Esc to close the field') : t('Enter to send · Esc to skip')}
                    </div>
                  </div>
                ) : (
                  <div className="chat-prompt-actions">
                    <span className="chat-prompt-hint">
                      {pendingPrompt.multiple ? t('↑/↓ to navigate, Enter to toggle') : t('↑/↓ to navigate, Enter to select')}
                    </span>
                    {questionShowSubmit && (
                      <button
                        className={questionIndex === questionSubmitIndex ? 'focused' : ''}
                        onClick={submitQuestion}
                        disabled={selectedOptions.length === 0}
                      >
                        {questionSubmitLabel}
                      </button>
                    )}
                    {questionShowSkip && (
                      <button className="chat-prompt-skip" onClick={skipQuestion}>{questionSkipLabel}</button>
                    )}
                  </div>
                )}
              </>
            ))}
          </div>
        )}
        <div className="chat-latest-boundary" ref={scroll.latestRef} aria-hidden="true" />
        <div className="chat-turn-tail" ref={scroll.tailRef} aria-hidden="true" />
        <div ref={scroll.endRef} aria-hidden="true" />
        </div>
      </div>
      {scroll.showJumpToEnd && (
        <button className="chat-jump-to-end" onClick={scroll.jumpToEnd} title={t('Scroll to end')} aria-label={t('Scroll to end')}>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      )}
      </div>
      <div className="chat-composer">
        {queue.length > 0 && (
          <div className={`chat-queue ${queueCollapsed ? 'collapsed' : ''}`}>
            <button
              className="chat-queue-head"
              aria-expanded={!queueCollapsed}
              title={queueCollapsed ? t('Show queued messages') : t('Hide queued messages')}
              onClick={() => setQueueCollapsed(v => !v)}
            >
              <span className="chat-queue-title">{t('Queued Messages')}</span>
              <span className="chat-queue-count">{queue.length}</span>
              <span className="chat-queue-sub">{t('Sends after agent finishes working')}</span>
              <ChevronDown size={14} className="chat-queue-caret" aria-hidden="true" />
            </button>
            {!queueCollapsed && (
              <div className="chat-queue-rows">
                {queue.map(q => {
                  const label = q.displayText ?? q.text
                  return (
                    <div key={q.id} className="chat-queue-row">
                      <span className="chat-queue-row-text" title={label}>{label}</span>
                      <span className="chat-queue-actions">
                        <button
                          className="chat-queue-action send-now"
                          title={t('Send now — interrupts the running turn')}
                          aria-label={t('Send now: {label}', { label })}
                          onClick={() => sendQueuedNow(q.id)}
                        >
                          <ArrowRight size={14} aria-hidden="true" />
                        </button>
                        <button
                          className="chat-queue-action edit"
                          title={t('Edit')}
                          aria-label={t('Edit queued message: {label}', { label })}
                          onClick={() => editQueuedMessage(q)}
                        >
                          <Pencil size={13} aria-hidden="true" />
                        </button>
                        <button
                          className="chat-queue-action remove"
                          title={t('Remove')}
                          aria-label={t('Remove queued message: {label}', { label })}
                          onClick={() => removeQueuedMessage(q.id)}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}
        <ChatInput
          ref={chatInputRef}
          agentId={agentId}
          running={running}
          phase={turnOutput ? 'typing' : 'thinking'}
          petEvent={petEvent}
          mode={currentMode}
          commands={commands}
          variant={currentVariant}
          variants={availableVariants}
          editTarget={editTarget}
          queuedCount={queue.length}
          onSubmit={send}
          onEditSubmit={handleEditSubmit}
          onEditCancel={handleEditCancel}
          onStop={handleStop}
          onVariantChange={handleVariantChange}
          onModeChange={switchMode}
          onSendQueuedNow={handleSendQueuedNow}
        />
        <div className="chat-footer">
          <div className="chat-footer-project-group">
            {canPickProject ? (
              <BaseDropdown
                open={projectMenuOpen}
                onOpenChange={setProjectMenuOpen}
                placement="top-start"
                menuClassName="sidebar-menu-dropdown project-switch-dropdown"
                trigger={(
                  <button
                    type="button"
                    className="chat-footer-project pickable"
                    title={t('{cwd} — choose the project for this new session', { cwd })}
                    aria-label={t('Choose project for this new session')}
                    aria-expanded={projectMenuOpen}
                  >
                    {isScratch ? <MessageSquare size={13} aria-hidden="true" /> : <Folder size={13} aria-hidden="true" />}
                    <span className="chat-footer-project-name">{projectName}</span>
                    <ChevronDown size={12} className="dropdown-caret" aria-hidden="true" />
                  </button>
                )}
              >
                {onStartFromScratch && (
                  <>
                    <button
                      className="menu-item"
                      title={t('Chat without a project folder')}
                      onClick={() => {
                        setProjectMenuOpen(false)
                        if (!isScratch) onStartFromScratch()
                      }}
                    >
                      <MessageSquare size={16} aria-hidden="true" />
                      <span className="menu-item-label">{t('Start from scratch')}</span>
                      <span className="menu-item-check">
                        {isScratch && <Check size={14} aria-hidden="true" />}
                      </span>
                    </button>
                    <div className="menu-sep" />
                  </>
                )}
                {projects!.filter(p => !p.scratch).map(p => (
                  <button
                    key={p.path}
                    className="menu-item"
                    title={p.path}
                    onClick={() => {
                      setProjectMenuOpen(false)
                      if (p.path !== cwd) onSelectProject!(p.path)
                    }}
                  >
                    <Folder size={16} aria-hidden="true" />
                    <span className="menu-item-label">{p.name}</span>
                    <span className="menu-item-check">
                      {p.path === cwd && <Check size={14} aria-hidden="true" />}
                    </span>
                  </button>
                ))}
                <div className="menu-sep" />
                <button
                  className="menu-item"
                  onClick={() => {
                    setProjectMenuOpen(false)
                    onChooseFolder!()
                  }}
                >
                  <FolderPlus size={16} aria-hidden="true" />
                  <span className="menu-item-label">{t('Choose folder…')}</span>
                </button>
              </BaseDropdown>
            ) : (
              <span className="chat-footer-project" title={cwd}>
                {isScratch ? <MessageSquare size={13} aria-hidden="true" /> : <Folder size={13} aria-hidden="true" />}
                <span className="chat-footer-project-name">{projectName}</span>
              </span>
            )}
            {gitBranch && (
              <>
                <span className="chat-footer-sep" aria-hidden="true" />
                <button
                  className="chat-footer-branch"
                  title={t('On {branch} — open the Git view', { branch: gitBranch })}
                  onClick={openGitView}
                >
                  <GitBranch size={13} aria-hidden="true" />
                  <span className="chat-footer-branch-name">{gitBranch}</span>
                </button>
              </>
            )}
          </div>
          <div className="chat-footer-controls">
            <ContextFooter
              tokens={contextUsed}
              limit={contextLimit}
              compactThreshold={compactThreshold}
              cost={sessionCost}
              sessionTokens={sessionTokens}
              sections={contextSections}
              onOpen={loadContextInfo}
            />
          </div>
        </div>
      </div>
      </div>
    </div>
  )
}

export default memo(ChatPanel)
