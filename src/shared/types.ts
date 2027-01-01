export type AgentStatus = 'spawning' | 'running' | 'idle' | 'exited' | 'stopped' | 'error'
export const DRAFT_SESSION_ID = 'draft'

/** Colour themes the renderer and the Windows caption strip both know about. */
export type AppTheme =
  | 'dark'
  | 'light'
  | 'macos'
  | 'macos-dark'
  | 'bento-light'
  | 'bento-dark'

/** Languages the interface and the agent's replies are translated into. */
export type AppLanguage = 'en' | 'vi'

export type AlertLevel = 'normal' | 'attention' | 'error'
export type AgentKind = 'pty' | 'native'
export type LogLevel = 'INFO' | 'WARN' | 'ERROR'
export type LogSource = 'main' | 'render' | 'agent'
export type AgentMode = 'build' | 'plan'
export type ModelVariant = string
export type ChatRole = 'user' | 'assistant'

export interface AgentConfig {
  id: string
  name: string
  templateId: string
  cwd: string
  kind?: AgentKind
  mode?: AgentMode
  variant?: ModelVariant
  model?: string
  /** OAuth connection account for account-scoped providers (e.g. codex). */
  accountId?: string
  background?: boolean
  /** Parent session: a session that spawned this one through delegation, or forked from it. */
  parentAgentId?: string
  /** The user switched on remote control for this session. Never copied to a sub-session. */
  remote?: boolean
}

export interface Workspace {
  projectPath: string
  name: string
  agents: AgentConfig[]
}

export interface SessionMeta {
  id: string
  name: string
  /** Set on a child session (delegated or forked); the sidebar nests it under its parent. */
  parentAgentId?: string
  remote?: boolean
}

export interface WorkspaceSummary {
  projectPath: string
  name: string
  sessions: SessionMeta[]
}

export interface GitStatus {
  branch: string | null
  dirtyCount: number
  /** Tracking branch, e.g. "origin/main"; null when the branch is not published. */
  upstream: string | null
  /** Commits the local branch has that the upstream does not. */
  ahead: number
  /** Commits the upstream has that the local branch does not. */
  behind: number
}

export interface GitBranch {
  name: string
  isRemote: boolean
  isCurrent: boolean
}

export interface GitFileChange {
  path: string
  status: 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked' | 'typechange'
  staged: boolean
  unstaged: boolean
}

export interface GitStatusDetail {
  branch: string | null
  headOid: string | null
  /** Tracking branch, e.g. "origin/main"; null when the branch is not published. */
  upstream: string | null
  /** Commits the local branch has that the upstream does not (unpushed). */
  ahead: number
  /** Commits the upstream has that the local branch does not. */
  behind: number
  files: GitFileChange[]
  /**
   * Per-side diff stats, keyed `work:<path>` / `staged:<path>`. Untracked files have no
   * entry (there is no diff to count), so the list shows their status letter only.
   */
  stats?: Record<string, { additions: number; deletions: number }>
}

export interface GitCommit {
  hash: string
  shortHash: string
  author: string
  authorEmail: string
  date: number
  subject: string
  message: string
  /** Reachable from HEAD but not from the upstream (false when nothing tracks it). */
  unpushed: boolean
}

export interface GitDiffFile {
  path: string
  status: string
  additions: number
  deletions: number
  raw: string
}

export interface GitDiffResult {
  files: GitDiffFile[]
}

export interface GitBlameLine {
  finalLine: number
  origLine: number
  sha: string
  shortSha: string
  author: string
  authorTime: number
  summary: string
  code: string
}

export type GitActionResult = { ok: true } | { ok: false; error: string; command: string }

export interface AgentState {
  agentId: string
  status: AgentStatus
  exitCode: number | null
  lastOutputAt: number | null
  alert: AlertLevel
}

export interface WorkspaceRuntime {
  workspace: Workspace
  agents: AgentState[]
  git: GitStatus | null
}

export interface NewAgentInput {
  name: string
  templateId: string
  cwd: string
  kind?: AgentKind
  mode?: AgentMode
  model?: string
  accountId?: string
  parentAgentId?: string
}

export interface MessageTokens {
  input: number
  output: number
  total: number
  reasoning?: number
  cacheRead?: number
  cacheWrite?: number
}

/** Bucket a context section belongs to — the renderer colours by this. */
export type ContextSectionKind = 'system' | 'tools' | 'mcp' | 'messages'

export interface ContextSection {
  kind: ContextSectionKind
  label: string
  tokens: number
}

export interface ContextInfo {
  limit: number | null
  compactThreshold: number | null
  sessionCost: number
  /** Estimated composition of the next request; absent for a draft session. */
  sections?: ContextSection[]
  /** Sum of `sections`, i.e. what the whole request is estimated to cost. */
  estimatedTotal?: number | null
}

/** A composer attachment. Images carry their bytes in `dataUrl`; any other
 *  file (PDF, Office, archives, …) carries an absolute `path` on disk instead,
 *  and `dataUrl` stays empty — the model is told the path and reads it with its
 *  tools. */
export interface ImageAttachment {
  id: string
  name: string
  mimeType: string
  dataUrl: string
  size: number
  path?: string
  width?: number
  height?: number
}

/** Why a turn ended short of a normal finish; absent for a normal end. */
export type TurnEndReason = 'max-steps' | 'stuck' | 'length' | 'refusal'

export type DelegationStatus =
  | 'queued'
  | 'running'
  | 'waiting_for_input'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted'

export interface ChatDelegationMeta {
  id: string
  direction: 'incoming' | 'result'
  peerAgentId: string
  peerName: string
  peerKind?: 'session' | 'cli'
}

export interface SessionDelegation {
  id: string
  projectPath: string
  sourceAgentId: string
  sourceSessionId: string
  targetAgentId: string
  targetSessionId: string
  /** Display name of the target session at creation time (survives its removal). */
  targetName?: string
  /** Short task title the delegating session gave it; labels the task row and pane. */
  title?: string
  task: string
  status: DelegationStatus
  revision: number
  targetBusyAtCreation: boolean
  createdAt: number
  updatedAt: number
  startedAt?: number
  finishedAt?: number
  result?: string
  resultTruncated?: boolean
  error?: string
  touchedFiles?: string[]
  deliveredAt?: number
  wakeAt?: number
  endReason?: TurnEndReason
  sourceKind?: 'session' | 'external'
  externalClient?: 'claude'
  planKey?: string
  targetKind?: 'session' | 'cli'
}

export type SessionDelegationSummary = SessionDelegation

export interface DelegationChangedEvent {
  delegation: SessionDelegationSummary
}

export interface ChatTurnContext {
  /** Text sent to the model in front of the message text. Never re-rendered. */
  note: string
  /** Every section as of this message, used to compute the next update. */
  state: Record<string, string>
}

/**
 * Structured system notice carried by a message. The model still reads the
 * message `text` (it names the shell id and the tool to call), while the feed
 * renders this instead of the raw sentence — see `BackgroundShellCard`.
 */
export interface ChatNotice {
  kind: 'background-shell'
  shellId: string
  command: string
  /** `null` when the shell was stopped instead of exiting on its own. */
  exitCode: number | null
}

export interface ChatMessage {
  id: string
  role: ChatRole
  text: string
  // Raw user input when `text` was resolved before sending (e.g. a slash
  // command expanded into its template); the UI shows this instead of `text`.
  displayText?: string
  reasoning?: string
  tokens?: MessageTokens
  images?: ImageAttachment[]
  delegation?: ChatDelegationMeta
  /** Dynamic turn context sent in front of `text`; never shown in the UI. */
  context?: ChatTurnContext
  /** System notice the feed renders as a compact row instead of prose. */
  notice?: ChatNotice
  /** Sent from a linked web page instead of this computer. */
  via?: 'remote'
  createdAt: number
}

/** What a session may do with an approved desktop app. */
export type ComputerTier = 'view' | 'click' | 'full'

export interface ComputerSettings {
  enabled: boolean
  /** App ids (`ComputerAccessApp.id`) no session may use. */
  deniedApps: string[]
  /** Draw a frame and Meow's own pointer over the window in use. */
  showPointer: boolean
  /** How the model should work unless the user says otherwise. Full control still asks every time. */
  mode: 'background' | 'full'
  /** Minimize the apps that are not approved while Meow has full control. */
  hideOtherApps: boolean
}

/** What a session is using right now. */
export interface ComputerState {
  /** Desktop apps whose windows it uses in the background. */
  apps: string[]
  /** It has the pointer and the keyboard. */
  fullControl: boolean
}

/** Apps the user can deny. `error` tells why the helper does not work. */
export interface ComputerAppList {
  apps: { id: string; name: string }[]
  error?: string
}

export interface ComputerAccessApp {
  /** Executable path or Store app id. */
  id: string
  name: string
  tier: ComputerTier
  warning?: string
  /** Data URL. */
  icon?: string
}

/** Asks the user whether a session may use desktop apps. */
export interface ComputerAccessRequest {
  /** Written by the model; to be shown as plain text and marked as such. */
  reason: string
  /** Can be empty when only full control is asked for. */
  apps: ComputerAccessApp[]
  /** Also asks for the pointer and the keyboard, until the end of the turn. */
  fullControl?: boolean
}

/** An image a tool returned. The bytes stay in a file; only this reference is stored. */
export interface ToolImage {
  path: string
  mimeType: string
  width: number
  height: number
  /** No longer sent to the model, to keep the request small. The chat still shows it. */
  dropped?: boolean
}

export interface ToolCallData {
  id: string
  tool: string
  input: Record<string, unknown>
  output?: string
  error?: string
  permission: 'pending' | 'allowed' | 'denied'
  metadata?: Record<string, unknown>
  images?: ToolImage[]
}

/**
 * A turn that ended in an error, persisted so the feed keeps the error card
 * (and its Retry button) across a reload. Never sent to the model — see
 * `toLlmMessages` in `src/main/agent/message.ts`.
 */
export interface ChatErrorItem {
  id: string
  message: string
  createdAt: number
  /** Whether the failed turn can be resumed with the Retry button. */
  retryable: boolean
}

export type ChatTranscriptItem =
  | { kind: 'message'; message: ChatMessage }
  | { kind: 'tool'; tool: ToolCallData }
  | { kind: 'error'; error: ChatErrorItem }

export interface TranscriptWindowOpts {
  limit?: number
  beforeId?: string
}

export interface TranscriptWindow {
  items: ChatTranscriptItem[]
  hasMore: boolean
}

export interface SessionSummary {
  id: string
  agentId: string
  title: string
  messageCount: number
  createdAt: number
  updatedAt: number
}

export type ChatEvent =
  | { type: 'text-delta'; agentId: string; delta: string }
  | { type: 'reasoning-delta'; agentId: string; delta: string }
  | { type: 'step-start'; agentId: string; step: number }
  | { type: 'step-discarded'; agentId: string; reason: 'repetition'; recovery?: { level: 1 | 2 | 3; of: 3 } }
  /** The stream broke midway; the step runs again. `toolCallIds`: calls already announced that never ran. */
  | { type: 'step-discarded'; agentId: string; reason: 'interrupted'; retry: { attempt: number; of: number }; toolCallIds?: string[] }
  | { type: 'tool-start'; agentId: string; call: ToolCallData }
  | { type: 'tool-result'; agentId: string; call: ToolCallData }
  | { type: 'prompt-request'; agentId: string; promptId: string
      kind: PromptKind; call?: ToolCallData; question?: string
      access?: ComputerAccessRequest
      options?: QuestionOption[]; multiple?: boolean; custom?: boolean
      submitLabel?: string; skipLabel?: string; customLabel?: string
      taskId?: string; subagentType?: string }
  /** The prompt was answered (here or remotely) or dropped with its turn; every open card for it closes. */
  | { type: 'prompt-resolved'; agentId: string; promptId: string }
  | { type: 'turn-started'; agentId: string }
  | { type: 'done'; agentId: string; reason: string; tokens?: TokenUsage; cost?: number; stuckCategory?: 'stream' | 'tool' | 'monitor'; stuckTool?: string; recoveryCount?: number }
  | { type: 'error'; agentId: string; message: string; errorId?: string; retryable?: boolean }
  | { type: 'error-removed'; agentId: string; errorId: string }
  | { type: 'compaction-start'; agentId: string }
  | { type: 'compacted'; agentId: string; summary: string }
  | { type: 'compaction-failed'; agentId: string }
  | { type: 'notice'; agentId: string; text: string }
  | { type: 'retry'; agentId: string; attempt: number; maxAttempts: number; delayMs: number; unbounded?: boolean }
  // `outsideContext`: spent by a subagent or a compaction, so `tokens` is not the chat's context size.
  | { type: 'usage'; agentId: string; tokens: MessageTokens; outsideContext?: true; sessionCost: number; sessionTokens: { input: number; output: number } }
  | { type: 'todo-updated'; agentId: string; todos: TodoItem[] }
  | { type: 'queue-updated'; agentId: string; queue: QueuedMessage[] }
  | { type: 'subagent-event'; agentId: string; taskId: string
      parentTaskId?: string
      sub: 'start' | 'delta' | 'tool' | 'tool-end' | 'done' | 'user' | 'queue'
      subagentType?: string; model?: string; text?: string; tool?: string
      /** Task description the parent asked for — the sub-agent's title. */
      description?: string
      /** Full task prompt (first run) or the follow-up that resumes the session. */
      prompt?: string
      /** Tool call the step belongs to, so start/end upsert one step row. */
      toolId?: string
      /** One-line summary of the tool input (command, path, pattern, …). */
      toolDetail?: string
      /** The call's input, so the pane renders the chat's own tool cards/summaries. */
      toolInput?: Record<string, unknown>
      toolOutput?: string
      toolImages?: ToolImage[]
      toolError?: string
      toolPermission?: ToolCallData['permission']
      reasoning?: string; background?: boolean; result?: string
      /** Steered messages waiting for the sub-agent's next step boundary (`sub: 'queue'`). */
      queue?: QueuedMessage[]
      state?: 'running' | 'completed' | 'cancelled' | 'error' }
  | { type: 'user-message'; agentId: string; message: ChatMessage }
  /** An assistant-side message appended outside the turn (a background shell's
   *  exit notice), pushed so the feed shows the row without a reload. */
  | { type: 'message-appended'; agentId: string; message: ChatMessage }
  /** The running step's assistant message was saved: the id its streamed bubble goes by in the transcript. */
  | { type: 'assistant-stored'; agentId: string; messageId: string }
  | { type: 'message-removed'; agentId: string; messageId: string }
  | { type: 'session-created'; agentId: string }

export interface QueuedMessage {
  id: string
  text: string
  displayText?: string
  images?: ImageAttachment[]
  delegation?: ChatDelegationMeta
  via?: 'remote'
}

export interface TokenUsage {
  input: number
  output: number
  total: number
}

export interface QuestionOption {
  label: string
  description?: string
}

export interface QuestionPrompt {
  question: string
  header?: string
  options?: QuestionOption[]
  multiple?: boolean
  custom?: boolean
  /** Confirm-button label (1-3 words, max 24 chars). Default: "Submit". */
  submitLabel?: string
  /** Skip-button label (1-3 words, max 24 chars). Default: "Skip". */
  skipLabel?: string
  /** Free-text row label (1-4 words, max 24 chars). Default: "Type your own answer". */
  customLabel?: string
}

export type TodoStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled'
export type TodoPriority = 'high' | 'medium' | 'low'

export interface TodoItem {
  content: string
  status: TodoStatus
  priority?: TodoPriority
}

export interface PromptResponse {
  allow: boolean
  text?: string
  always?: boolean
}

/** Content of a prompt the agent is currently waiting on, so a remounted
 *  chat panel can restore the popup instead of leaving the agent hanging. */
/** `computer-access` asks for desktop apps; saved always-allows do not answer it. */
export type PromptKind = 'permission' | 'question' | 'computer-access'

export interface PendingPromptInfo {
  promptId: string
  kind: PromptKind
  call?: ToolCallData
  access?: ComputerAccessRequest
  question?: string
  options?: QuestionOption[]
  multiple?: boolean
  custom?: boolean
  submitLabel?: string
  skipLabel?: string
  customLabel?: string
  taskId?: string
  subagentType?: string
}

export interface ProviderSettings {
  id: string
  apiKey: string
  /** Reference into the encrypted vault; prefer over apiKey. */
  keyRef?: string
  baseUrl?: string
  models: string[]
  /** Provider type for API compatibility (e.g. 'deepseek', 'openai'). Used to handle provider-specific requirements like reasoning_content echo. */
  providerType?: string
  /** The user's own answer to "does this model read images?", over the catalog's. */
  imageModels?: Record<string, boolean>
}

export type PermissionRule = 'allow' | 'ask' | 'deny'

export interface McpServerConfig {
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
  transportType?: 'auto' | 'sse' | 'streamable-http'
}

export interface CompactionSettings {
  auto: boolean
  /** Undefined = auto (ratio × context window, with floor). */
  buffer?: number
  /** Undefined = auto. */
  keepTokens?: number
  tailTurns: number
  /** Undefined = auto. */
  toolOutputMaxChars?: number
}

export interface ToolOutputSettings {
  maxBytes: number
  maxLines: number
}

export interface LspSettings {
  enabled: boolean
  diagnosticsTimeoutMs: number
}

export interface AgentSettings {
  name: string
  systemPrompt: string
  provider?: string
  model?: string
  accountId?: string
  /** Set to false to disable the per-project memory system for this agent. */
  memory?: boolean
}

export interface MeowSettings {
  providers: ProviderSettings[]
  defaultProvider: string
  agents: AgentSettings[]
  permission: Record<string, PermissionRule>
  mcp: Record<string, McpServerConfig>
  maxContextTokens?: number
  /** Max tokens per answer; fallback when the model's catalog limit is unknown. */
  maxOutputTokens?: number
  maxSteps: number
  compaction: CompactionSettings
  toolOutput: ToolOutputSettings
  /** Cap on MCP tool output entering context; unset = DEFAULT_MCP_OUTPUT_TOKENS. */
  mcpOutput?: { maxTokens?: number }
  lsp: LspSettings
  notifications?: NotificationsSettings
  /** Last model selected by the user across sessions. */
  lastUsedModel?: ModelRef
  /** Browser backend and site-approval policy (meow.json `browser`). */
  browser?: { backend: 'builtin' | 'chrome'; siteApproval: 'ask' | 'off' }
  /** Computer use (meow.json `computer`). */
  computer?: ComputerSettings
  /** Interface + agent reply language (meow.json `language`); unset = English. */
  language?: AppLanguage
}

export interface ModelRef {
  provider: string
  model: string
  /** Codex (or future provider) OAuth account the model belongs to. */
  accountId?: string
  /** Non-secret label of the owning account, for UI display. */
  accountLabel?: string
  /** Non-secret provider-declared model variant IDs. */
  variants?: string[]
}

export type ConnectionProviderId = 'codex'

export interface ConnectionAccount {
  id: string
  provider: ConnectionProviderId
  email?: string
  displayName: string
  active: boolean
  createdAt: string
  lastUsedAt?: string
  status: 'ready' | 'refreshing' | 'expired' | 'error'
  error?: string
}

export interface ProviderUsageLimit {
  /** `rolling` is the 5-hour window. */
  kind: 'rolling' | 'weekly' | 'monthly'
  /** Share of the limit already used, 0-100. */
  percent: number
  limited: boolean
  resetsAt: string | null
}

/** Prepaid credit of the OpenCode workspace that owns the key. */
export type ProviderBalance =
  /** `spentUsd`: what the workspace was charged in the last 30 days; null when the key may not read usage. */
  | { status: 'ok'; usd: number; spentUsd: number | null }
  /** The key may not read billing. */
  | { status: 'forbidden' }
  | { status: 'unavailable' }

/** Plan limits (OpenCode Go) and balance (OpenCode Go and Zen); Zen has no limits. */
export type ProviderUsageResult =
  | { status: 'ok'; limits: ProviderUsageLimit[]; balance: ProviderBalance }
  | { status: 'unsupported' }
  | { status: 'no-key' }
  | { status: 'rejected' }
  /** 403: the key is valid but no active plan covers it. */
  | { status: 'no-plan' }
  | { status: 'http'; code: number }
  | { status: 'unreachable' }

/** Outcome of asking a provider's `/models` endpoint with the key and URL being edited. */
export type ProviderTestResult =
  | { status: 'ok'; models: number }
  | { status: 'no-key' }
  /** 401/403: the server rejected the key. */
  | { status: 'rejected' }
  /** The server answered with another error, e.g. 404 where it has no model list. */
  | { status: 'http'; code: number }
  | { status: 'unreachable' }

export interface CatalogProviderSummary {
  id: string
  name: string
  api?: string
  modelCount: number
  /** Models that read images according to the catalog. */
  imageModels: string[]
}

export interface McpServerStatus {
  name: string
  status: 'connected' | 'error'
  error?: string
  tools: string[]
}

export interface Command {
  name: string
  description: string
  template: string
  type?: 'prompt' | 'system'
  agent?: string
  model?: string
  builtIn?: boolean
}

export interface UsageSummary {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  cost: number
}

export interface ModelUsage {
  messages: number
  tokens: number
  cost: number
}

export interface StatsSummary {
  totalCost: number
  totalTokens: number
  perModel: Record<string, ModelUsage>
  perSession: Array<{ id: string; title: string; model: string; usage: UsageSummary }>
}

export interface ContextChangedEvent {
  projectPath: string
  files: string[]
}

export interface DirEntry {
  name: string
  path: string
  isDirectory: boolean
}

export interface ProjectSearchHit {
  /** Path relative to the searched root, POSIX separators. */
  path: string
  /** 1-based line number. */
  line: number
  /** Trimmed line content, capped at SEARCH_MAX_LINE_CHARS. */
  text: string
}

export interface ArtifactEntry {
  id: string
  path: string
  absPath: string
  kind: 'create' | 'edit'
  agentId: string
  agentName: string
  ts: number
}

export type UpdaterStatusEvent =
  | { type: 'checking' }
  | { type: 'update-available'; version: string; releaseNotes?: string; releaseDate?: string; currentVersion: string }
  | { type: 'up-to-date'; currentVersion: string }
  /**
   * `restartWhenReady` is set once the user asked to restart: the installer runs
   * as soon as the background download finishes, so the UI must not keep asking.
   */
  | { type: 'download-progress'; percent: number; version?: string; restartWhenReady: boolean }
  | { type: 'downloaded'; version: string }
  | { type: 'error'; message: string }
  | { type: 'not-supported'; message: string }

export type BackgroundState = 'foreground' | 'background'

export interface FileSuggestion {
  path: string
  name: string
  isDirectory: boolean
}

export interface FileViewerPayload {
  /** raw path from chat (relative or absolute) */
  path: string
  /** agent cwd used to resolve relative paths */
  root: string
  /** session that asked; the preview panel keeps its tabs per session */
  agentId?: string
}

/** What `file:open` decided: preview in the panel, OS app, or the file is gone. */
export type FileOpenResult =
  | { kind: 'viewer'; path: string; root: string }
  | { kind: 'system' }
  | { kind: 'missing' }

export interface FileContentResult {
  path: string
  ext: string
  content: string
}

export interface ImageContentResult {
  path: string
  ext: string
  mime: string
  dataUrl: string
  sizeBytes: number
}

export interface NotificationsSettings {
  needsInput: boolean
  onDone: boolean
}

export interface BackgroundProcInfo {
  id: string
  command: string
  /** Working directory the shell was started in (shown in the Tasks list). */
  cwd: string
  /** Epoch ms the shell was spawned; drives the row's elapsed time. */
  startedAt: number
  /** Epoch ms the shell ended; absent while it runs. */
  endedAt?: number
  status: 'running' | 'exited'
  exitCode: number | null
}

export type MonitorKind = 'shell' | 'poll' | 'delegation'
export type MonitorStatus = 'watching' | 'resolved'
export type MonitorReason = 'matched' | 'exited' | 'timeout' | 'succeeded'

/** One row of the background tasks surface: an async watch (shell, polled
 *  command, or delegation) that is either still waiting or already resolved. */
export interface MonitorInfo {
  id: string
  kind: MonitorKind
  /** Human label of the watched thing: shell command, polled command, sub-session title. */
  label: string
  targetId: string
  /** Set when the watched delegation runs a CLI agent (Antigravity). */
  cliAgentId?: string
  until: string
  status: MonitorStatus
  /** Why a resolved monitor stopped watching. */
  reason?: MonitorReason
  /** Resolve detail (matched line, exit code, status). */
  detail?: string
  startedAt: number
  resolvedAt?: number
  sessionId: string
}

/**
 * One stored background task of a session — a shell or a watch — kept after the
 * process is gone, so the Tasks pane still lists what the session ran once the
 * app restarts. Sub-agents have their own stored feed (`@shared/subagent`).
 */
export interface TaskHistoryRow {
  id: string
  kind: 'shell' | 'monitor'
  label: string
  /** `running`/`exited` for a shell, `watching`/`resolved` for a watch. */
  status: string
  startedAt: number
  endedAt?: number
  /** Command, cwd, exit code, watch target, resolve detail — as available. */
  detail?: Record<string, unknown>
}

export type TerminalStatus = 'running' | 'exited'

export interface TerminalInfo {
  id: string
  agentId: string
  title: string
  userTitle?: string
  cwd: string
  status: TerminalStatus
  exitCode?: number
  restored?: boolean
  createdAt: number
}

export interface TerminalCreateOptions { cwd?: string; command?: string; title?: string }

export const ANTIGRAVITY_AGENT_ID = 'antigravity'
export const ANTIGRAVITY_AGENT_NAME = 'Antigravity'

export type CliTaskStatus =
  | 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'timeout' | 'interrupted'

export type CliTranscriptItem =
  | { kind: 'user'; text: string; at: number }
  | { kind: 'assistant'; text: string; at: number }
  | { kind: 'tool'; tool: string; input?: Record<string, unknown>; output?: string; error?: string; at: number }
  | { kind: 'notice'; level: 'info' | 'warn' | 'error'; text: string; at: number }
  | { kind: 'result'; status: CliTaskStatus; text: string; usage?: TokenUsage
      touchedFiles?: string[]; deniedActions?: string[]; at: number }

export interface CliInstallDescriptor {
  command: string
  args: string[]
  docUrl?: string
}

/** Whether the local Antigravity CLI (`agy`) can be used for delegation. */
export interface CliCheckResult {
  installed: boolean
  binaryPath: string | null
  version: string | null
  minVersion: string
  ready: boolean
  error?: string
  install: CliInstallDescriptor
}

export interface CliTestResult {
  ok: boolean
  text: string
  error?: string
  durationMs: number
}
