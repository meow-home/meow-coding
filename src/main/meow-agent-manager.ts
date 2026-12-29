import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import type { BackgroundProcInfo, ChatDelegationMeta, ChatErrorItem, ChatEvent, ChatMessage, ChatTranscriptItem, ContextInfo, ContextSection, FileSuggestion, ImageAttachment, McpServerStatus, MeowSettings, MessageTokens, ModelUsage, MonitorInfo, NotificationsSettings, PendingPromptInfo, PromptKind, PromptResponse, QueuedMessage, StatsSummary, TaskHistoryRow, TodoItem, TranscriptWindow, TranscriptWindowOpts, UsageSummary } from '../shared/types'
import { DRAFT_SESSION_ID, type AgentConfig, type AgentMode, type ArtifactEntry, type CatalogProviderSummary, ProviderSettings, ProviderTestResult, type ProviderUsageResult, type Command, type ModelRef } from '../shared/types'
import {
  configToSettings, loadMeowConfig, resolveAgentConfig, resolveApiKey, settingsToConfig, writeMeowConfig,
  resolveOutputTokens, resolveWireOutputTokens,
  DEFAULT_MAX_CONTEXT_TOKENS,
  DEFAULT_MAX_OUTPUT_TOKENS,
  OLLAMA_CLOUD_BASE_URL,
  type MeowConfig, type ResolvedAgentConfig
} from './agent/config'
import { SessionRunner } from './agent/loop'
import { BackgroundProcessStore, type BgExitInfo, type BgDataEvent, type BgExitEvent, type BgStartEvent } from './agent/background-process-store'
import { handleBackgroundExit } from './agent/background-exit'
import { MonitorStore, handleMonitorResolve, delegationWakeInstruction, type MonitorResolveInfo } from './agent/monitor-store'
import { PollMonitorStore } from './agent/poll-monitor-store'
import type { SubagentTranscriptStore } from './agent/subagent-transcript-store'
import type { TaskHistoryStore } from './agent/task-history-store'
import { foldSubagentEvent, type SubagentEvent, type SubagentMeta, type SubagentOverlayItem } from '../shared/subagent'
import { COMPACTION_MARKER, resolveCompactionSettings, usableContextTokens } from './agent/compact'
import { LimitsService, parseContextLimitFromError } from './agent/limits'
import { LearnedLimitsStore, normalizeLearnedKey } from './agent/learned-limits'
import { createLlm, sessionAffinity } from './agent/llm'
import type { LlmClient } from './agent/llm'
import type { RetryOptions } from './agent/llm'
import type { SamplingOverrides } from './agent/sampling'
import { decidePermission, isPreapproved } from './agent/permission'
import type { ToolPermissionContext } from './agent/permission'
import { collectSubagentRoles } from './agent/subagent-roles'
import { SessionStore } from './agent/session'
import type { SessionSummary } from './agent/session'
import { McpManager } from './agent/mcp/manager'
import { collectSkills, skillListText } from './agent/skill'
import { loadUserTools } from './agent/plugin'
import { instructionsText, loadInstructions } from './agent/instructions'
import { snapshotEnvironment } from './agent/env'
import { loadMemoryIndex, memoryDir, memoryRulesText } from './agent/memory'
import { buildSystemPrompt, languageNote, systemPromptSections, turnContextSections, type BrowserReminderState, type ComputerReminderState } from './agent/prompt'
import { t } from './i18n'
import { buildContextSections, sumTokens, type ToolLike } from './agent/context-report'
import { toLlmMessages } from './agent/message'
import { estimateUsage } from './agent/token'
import { referenceHints } from './agent/references'
import { suggestFiles } from './file-suggest'
import { ProviderUsageService, providerUsageKind } from './provider-usage'
import { SnapshotStore } from './agent/snapshot'
import type { SnapshotTurn } from './agent/snapshot'
import { TruncationStore } from './agent/truncation'
import { IMAGE_RETENTION_MS, type ToolImageStore } from './tool-images'
import { CommandStore, uniqueCommands, projectCommands, resolveCommand } from './agent/commands'
import { calcCost, EMPTY_USAGE } from './agent/usage'
import type { ModelPrice } from './agent/usage'
import { LspManager } from './agent/lsp/manager'
import { createLspTool } from './agent/tools/lsp'
import { SavedPermissions } from './agent/saved-permissions'
import { ModelsCatalog } from './models-catalog'
import { formatModelCandidates, modelLabel, resolveModelQuery } from './model-select'
import type { VariantBody, VariantDescriptor } from './model-variants'
import { revertTool } from './agent/tools/revert'
import { createTaskTool, DEFAULT_SUBAGENT, type TaskTool } from './agent/tools/task'
import { createDelegateSessionTool } from './agent/tools/delegate-session'
import { createDelegateCliTool } from './agent/tools/delegate-cli'
import { createDelegateResultTool } from './agent/tools/delegate-result'
import type { ResolvedSubagentModel } from './agent/tools/task'
import type { AgentRunContext } from './agent/run-context'
import type { SessionDelegation, TurnEndReason } from '../shared/types'
import type { DelegationAgent } from './session-delegation-service'
import type { DelegatedTurnInput, DelegationResultInput, AgentTurnResult } from './agent/run-context'
import type { AccountEndpointResolver } from './agent/config'
import { toolsForModel, type ToolContext, type ToolDefinition } from './agent/tools/types'
import type { NotificationService } from './notification-service'
import type { Vault } from './vault'
import { HooksExecutor, loadProjectHooks, mergeHooksConfig } from './agent/hooks'

const NO_API_KEY_MESSAGE = '[meow] No provider/API key configured. Open Settings, add a provider (id + API key + models) and try again.'
const COMPACTION_IN_PROGRESS = '[meow] Compaction already in progress.'

// Sent as the retry turn's prompt when the user clicks Retry on an error card.
// A <system-reminder> so it never renders as a user bubble (the renderer drops
// those), matching CONTINUE_TRUNCATED_PROMPT in agent/loop.ts.
const RETRY_TURN_PROMPT =
  '<system-reminder>\nThe previous turn failed with an error. Continue from where you stopped, ' +
  'without repeating what you already wrote.\n</system-reminder>'

// The plan-mode paragraph of the system prompt. Shared by the runner (which
// sends it) and the context readout (which measures it), so the two cannot drift.
function modeNoteFor(mode: AgentMode): string {
  return mode === 'plan'
    ? '\n\nYou are in PLAN MODE: read-only analysis. Do NOT create, edit, or delete files. ' +
      'write/edit/apply-patch/revert/git/todowrite tools are unavailable, and do NOT use the bash tool ' +
      'to modify the filesystem either. Produce a plan or analysis instead.'
    : ''
}

const TURN_END_REASONS: ReadonlySet<string> = new Set<TurnEndReason>(['max-steps', 'stuck', 'length', 'refusal'])

function isTurnEndReason(reason: string | undefined): reason is TurnEndReason {
  return reason !== undefined && TURN_END_REASONS.has(reason)
}

export interface MeowAgentManagerDeps {
  configPath: string
  vault?: Vault
  store: SessionStore
  tools: Map<string, ToolDefinition>
  createLlm?: (provider: string, apiKey: string, baseUrl?: string, retry?: RetryOptions, providerType?: string, sampling?: SamplingOverrides) => LlmClient
  learnedLimits?: LearnedLimitsStore
  env?: NodeJS.ProcessEnv
  userSkillsDir?: string
  userAgentsDir?: string
  userToolsDir?: string
  builtinSkillsDir?: string
  snapshots: SnapshotStore
  savedPermissions: SavedPermissions
  catalog?: ModelsCatalog
  connections?: AccountEndpointResolver & Partial<{
    getActiveCodexModels(): Promise<ModelRef[]>
    getCodexVariantOptions(accountId: string, model: string, selectedVariant: string | undefined): Promise<VariantDescriptor | undefined>
  }>
  truncation: TruncationStore
  /** Images returned by tools; absent = tools cannot return images. */
  toolImages?: ToolImageStore
  commands?: CommandStore
  prices?: Record<string, { input?: number; output?: number; cacheRead?: number; cacheWrite?: number }>
  projectPath?: string
  lsp?: LspManager
  notify?: NotificationService
  onActivateAgent?: (agentId: string) => void
  /** Fired when an agent starts (pending=true) or stops (pending=false) waiting on user input. */
  onPromptStateChange?: (agentId: string, pending: boolean) => void
  /** Fired when an idle /compact ends and leaves the running slot free. */
  onAgentAvailable?: (agentId: string) => void
  onBackgroundChange?: (agentId: string, background: boolean) => void
  onBackgroundProcData?: (e: { id: string; chunk: string }) => void
  /** A monitor started, resolved, was cancelled or dismissed — refresh the task card. */
  onMonitorsChanged?: (agentId: string) => void
  onBackgroundProcExit?: (e: { id: string; exitCode: number | null }) => void
  onVariantInvalidated?: (agentId: string) => void
  /** Fired for every user message sent to an agent (typed or slash command). */
  onUserMessage?: (agentId: string, message: ChatMessage) => void
  onArtifact?: (entry: Omit<ArtifactEntry, 'id' | 'ts'>) => void
  /** Per-session browser backend state for the turn reminder; omitted when no browser is wired. */
  browserState?: (ownerId: string) => BrowserReminderState | null
  /** Computer use; `tools` is empty while it is off and is read again after every settings save. */
  computer?: {
    tools(): ToolDefinition[]
    state(ownerId: string): ComputerReminderState
  }
  /** Stores each sub-agent's feed so the pane and the Tasks list keep history. */
  subagents?: SubagentTranscriptStore
  /** Stores each session's background shells and watches, so they outlive the process. */
  taskHistory?: TaskHistoryStore
  notifications?: NotificationsSettings
  /** Runtime adapter for durable session-to-session delegation (composed in main). */
  delegation?: {
    /** Queues `task` on a freshly created sub-session of the source session. */
    create(options: {
      sourceRun: AgentRunContext
      task: string
      /** Optional sidebar title for the sub-session (derived from the task when absent). */
      title?: string
      /** Optional model request; the manager resolves it before the session exists. */
      model?: string
    }): Promise<SessionDelegation>
    createCli?(options: { sourceRun: AgentRunContext; task: string; title?: string }): SessionDelegation
    checkCli?(): Promise<{ ready: boolean; error?: string }>
    /** Reads a stored delegation for the `delegate_result` tool. */
    get?(id: string): SessionDelegation | undefined
  }
}

interface ActiveRun {
  context: AgentRunContext
  finalText?: string
  error?: string
  aborted?: boolean
  endReason?: TurnEndReason
  touchedFiles: Set<string>
}

interface RunTurnOptions {
  images?: ImageAttachment[]
  displayText?: string
  sessionId?: string
  origin?: 'user' | 'delegation'
  messageId?: string
  delegation?: ChatDelegationMeta
  messageAlreadyPersisted?: boolean
  via?: 'remote'
}

export class MeowAgentManager {
  private runners = new Map<string, SessionRunner>()
  private agents = new Map<string, AgentConfig>()
  private resolved = new Map<string, ResolvedAgentConfig>()
  private controllers = new Map<string, AbortController>()
  // Background subagents outlive the turn that spawned them, so the turn's
  // controller can't stop them. Keyed by agentId -> taskId -> cancel handle.
  private backgroundTasks = new Map<string, Map<string, { sessionId: string; cancel: () => void }>>()
  // The latest `task` tool per agent, so the pane can steer a running
  // sub-agent or resume a finished one (its session map lives on the tool).
  private taskTools = new Map<string, TaskTool>()
  // A delegation that finishes while its source is mid-turn cannot wake it
  // (a wake would be steered into the running turn). It is parked here and
  // drained when that turn settles, so "you are woken when it finishes" is
  // never silently dropped.
  private pendingDelegationWakes = new Map<string, Map<string, { sessionId: string; reason: string }>>()
  private pendingPrompts = new Map<string, {
    agentId: string
    tool?: string
    info: PendingPromptInfo
    resolve: (resp: PromptResponse | null) => void
  }>()
  private running = new Set<string>()
  private activeSessions = new Map<string, string>()
  // Fixed identity and correlated output of the run currently executing for
  // each agent, installed by runTurn and removed when the turn settles. Lets
  // the delegate_session tool correlate origin and lets runDelegatedTurn /
  // wakeDelegationSource correlate final text and touched files.
  private activeRuns = new Map<string, ActiveRun>()
  private tools: Map<string, ToolDefinition>
  // The tool map last handed to each agent's runner (built-in + user + MCP plus
  // the per-runner task/delegate_session/revert/lsp tools), kept so the context
  // readout measures exactly what the next request carries.
  private runnerTools = new Map<string, Map<string, ToolDefinition>>()
  private modes = new Map<string, AgentMode>()
  private mcp!: McpManager
  private cachedMcpOutputMaxTokens: number | undefined = undefined
  private learnedLimits: LearnedLimitsStore
  private limitsService: LimitsService
  private readonly providerUsage = new ProviderUsageService()
  private modelVariants = new Map<string, Record<string, VariantBody>>()
  private modelImages = new Map<string, boolean>()
  private redoStacks = new Map<string, Array<{ items: ChatTranscriptItem[]; turn: SnapshotTurn }>>()
  private backgrounds = new Map<string, boolean>()
  private backgroundProcs = new BackgroundProcessStore({
    getSessionId: (agentId) => this.activeSessionId(agentId),
    onExit: (info) => this.onBackgroundBashExit(info)
  })
  private monitors = new MonitorStore({
    procs: this.backgroundProcs,
    getSessionId: (agentId) => this.activeSessionId(agentId),
    onResolve: (info) => this.onMonitorResolve(info),
    onChange: (agentId) => this.onTasksChanged(agentId)
  })
  private pollMonitors = new PollMonitorStore({
    getSessionId: (agentId) => this.activeSessionId(agentId),
    onResolve: (info) => this.onMonitorResolve(info),
    onChange: (agentId) => this.onTasksChanged(agentId)
  })
  private procSubscriptions = new Set<string>()
  private queues = new Map<string, QueuedMessage[]>()
  // In-flight turn per agent. A turn aborted mid-tool is still winding down
  // after `running` is cleared (process-tree kill takes time, and its tool
  // result is appended to the transcript only when the kill settles), so the
  // next turn must wait for it — see runTurn.
  private turnPromises = new Map<string, Promise<void>>()
  private onEvent: (e: ChatEvent) => void = () => {}
  private turnCounters = new Map<string, number>()
  // Per-agent hooks factory (built in register) so lifecycle events can fire
  // outside the tool loop; and which sessions have already fired SessionStart.
  private agentHooks = new Map<string, () => HooksExecutor>()
  private startedSessions = new Set<string>()
  private lastUsageByAgent = new Map<string, MessageTokens>()
  private compacting = new Set<string>()
  private lastCompactionAt = new Map<string, number>()
  private registrationVersion = new Map<string, number>()
  private draftModel: ModelRef | null = null
  private idleCompactTimer: ReturnType<typeof setInterval> | null = null
  // The folded feed of every sub-agent this process has seen, so each event
  // extends the record the store already holds instead of replacing it with
  // the newest event alone (the pane used to lose everything but the last step
  // when its parent panel remounted). Keyed `agentId\0taskId`.
  private subagentRecords = new Map<string, SubagentOverlayItem>()
  private subagentWrites = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(private deps: MeowAgentManagerDeps) {
    this.learnedLimits = deps.learnedLimits ?? new LearnedLimitsStore({ load: () => [], save: () => {} })
    this.limitsService = new LimitsService({
      learned: this.learnedLimits,
      getCatalogLimit: (providerId, modelId) => this.deps.catalog
        ? this.deps.catalog.getModelLimit(providerId, modelId)
        : Promise.resolve(undefined),
      fetchLiveModels: (baseUrl, apiKey) => this.deps.catalog
        ? this.deps.catalog.fetchLiveModelsInfo(baseUrl, apiKey)
        : Promise.resolve(null)
    })
    this.tools = new Map(deps.tools)
    this.mcp = new McpManager({
      truncation: deps.truncation,
      getMcpOutputMaxTokens: () => this.cachedMcpOutputMaxTokens
    })
    const cfg = loadMeowConfig(deps.configPath)
    this.deps = { ...deps, notifications: cfg.notifications }
    // Auto-compact when a session sits over its context limit while idle
    // (compaction otherwise only runs at the start of a turn step).
    this.idleCompactTimer = setInterval(() => void this.maybeCompactIdle(), 20_000)
    this.idleCompactTimer.unref?.()
    // Bridge background-shell output to the renderer, but only for shells the
    // Processes panel has subscribed to (avoids flooding the renderer).
    this.backgroundProcs.on('data', (e: BgDataEvent) => {
      if (this.procSubscriptions.has(e.id)) this.deps.onBackgroundProcData?.(e)
    })
    this.backgroundProcs.on('exit', (e: BgExitEvent) => {
      if (this.procSubscriptions.has(e.id)) this.deps.onBackgroundProcExit?.(e)
    })
    // A background shell is a background task: tell the chat's tasks card and
    // the Tasks pane to refetch the list when one starts (the exit path does it
    // from `onBackgroundBashExit`, which already knows the agent).
    this.backgroundProcs.on('start', (e: BgStartEvent) => this.onTasksChanged(e.agentId))
  }

  setOnEvent(cb: (e: ChatEvent) => void): void {
    this.onEvent = (e) => {
      if (e.type === 'subagent-event') this.recordSubagentEvent(e)
      if (e.type === 'done' || e.type === 'error') this.running.delete(e.agentId)
      if (e.type === 'done' && isTurnEndReason(e.reason)) {
        const active = this.activeRuns.get(e.agentId)
        if (active) active.endReason = e.reason
      }
      cb(e)
      if (e.type === 'done' && this.deps.notifications?.onDone !== false) {
        const cost = e.cost !== undefined ? ` · ${e.cost.toFixed(4)}` : ''
        this.deps.notify?.notify({
          title: t('[meow] Done'),
          body: `${this.agents.get(e.agentId)?.name ?? e.agentId}${e.reason ? ` (${e.reason})` : ''}${cost}`,
          agentId: e.agentId,
          kind: 'done',
          onActivate: () => this.deps.onActivateAgent?.(e.agentId)
        })
      } else if (e.type === 'error' && this.deps.notifications?.onDone !== false) {
        this.deps.notify?.notify({
          title: t('[meow] Error'),
          body: `${this.agents.get(e.agentId)?.name ?? e.agentId}: ${e.message}`,
          agentId: e.agentId,
          kind: 'error',
          onActivate: () => this.deps.onActivateAgent?.(e.agentId)
        })
      }
    }
  }

  setProjectPath(projectPath: string): void {
    this.deps = { ...this.deps, projectPath }
  }

  isNative(agentId: string): boolean {
    return this.agents.has(agentId)
  }

  isRunning(agentId: string): boolean {
    return this.running.has(agentId)
  }

  isBackground(agentId: string): boolean {
    return this.backgrounds.get(agentId) ?? false
  }

  isBusy(agentId: string): boolean {
    return this.running.has(agentId)
  }

  resolveDelegationAgent(agentId: string): DelegationAgent | undefined {
    const agent = this.agents.get(agentId)
    if (!agent) return undefined
    // The delegatable session is the latest concrete session for the agent.
    // If a run is active, prefer its fixed run session so a delegated turn
    // targeting "this agent" correlates to the same conversation.
    const sessionId = this.runSessionId(agentId)
    return { agentId, name: agent.name, projectPath: agent.cwd, sessionId }
  }

  async runDelegatedTurn(input: DelegatedTurnInput): Promise<AgentTurnResult | undefined> {
    const target = this.agents.get(input.targetAgentId)
    if (!target) return undefined
    // The result wake is keyed by the same delegation id so a redelivery /
    // double dispatch is idempotent. The incoming message is deterministic so
    // recovery never duplicates the prompt.
    const delegationId = input.delegationId
    this.deps.store.ensure(input.targetSessionId, target.id, target.cwd)
    const incoming: ChatMessage = {
      id: `delegation-incoming:${delegationId}`,
      role: 'user',
      text: input.task,
      delegation: {
        id: delegationId,
        direction: 'incoming',
        peerAgentId: input.sourceAgentId,
        peerName: input.sourceName
      },
      createdAt: Date.now()
    }
    // The target pane must show the delegated task while the turn runs, but a
    // recovery redelivery must not duplicate it: emit only on a real write.
    // onUserMessage is deliberately not called, so a delegated task does not
    // drive the sidebar auto-name hook (the store's session-title derivation still applies).
    const wrote = await this.deps.store.appendMessageIfMissing(input.targetSessionId, incoming)
    if (wrote) this.emit({ type: 'user-message', agentId: input.targetAgentId, message: incoming })
    const run = await this.runTurn(input.targetAgentId, input.task, {
      sessionId: input.targetSessionId,
      origin: 'delegation',
      messageId: `delegation-incoming:${delegationId}`,
      messageAlreadyPersisted: true,
      delegation: {
        id: delegationId,
        direction: 'incoming',
        peerAgentId: input.sourceAgentId,
        peerName: input.sourceName
      }
    })
    if (!run) return { runId: '', reason: 'failed', touchedFiles: [], error: 'target resolved to no run' }
    return run
  }

  async appendDelegationResult(input: DelegationResultInput): Promise<void> {
    // Deterministic idempotent delivery: the result message appears exactly
    // once on the source transcript even if the service retries.
    const header = `### \u{1F9DF} Delegation result — ${input.targetName}`
    const body = input.status === 'failed'
      ? `\n\n**Status:** failed\n\n${input.error ?? 'No error reported.'}`
      : input.result
    const text = `${header}\n\n${body ?? ''}`
    const source = this.agents.get(input.sourceAgentId)
    this.deps.store.ensure(input.sourceSessionId, input.sourceAgentId, source?.cwd ?? this.deps.projectPath ?? '')
    const isCli = input.targetKind === 'cli'
    await this.deps.store.appendMessageIfMissing(input.sourceSessionId, {
      id: `delegation-result:${input.delegationId}`,
      role: 'user',
      text,
      delegation: {
        id: input.delegationId,
        direction: 'result',
        peerAgentId: input.targetAgentId,
        peerName: input.targetName,
        ...(isCli ? { peerKind: input.targetKind } : {})
      },
      createdAt: Date.now()
    })
  }

  /**
   * Wakes the delegating session when a delegated run reaches a terminal status.
   * The result itself was already appended to the transcript by
   * `appendDelegationResult`; the wake only carries a fixed instruction that
   * points at `delegate_result`, so a sub-session's output never enters the
   * source model as user text, and a busy source is never steered mid-turn (the
   * appended note shows up on its next step because the prompt is rebuilt from
   * the transcript).
   */
  async wakeDelegationSource(input: DelegationResultInput): Promise<void> {
    if (!this.agents.get(input.sourceAgentId)) return
    // Resolving the delegation monitor (when one is registered) goes through the
    // monitor path: notification, `monitor.wait` consumption and the idle wake.
    if (this.monitors.resolveExternal(
      input.sourceAgentId,
      input.delegationId,
      input.status === 'completed' ? 'succeeded' : 'exited',
      input.status
    )) return
    await this.wakeDelegationIdle(input.sourceAgentId, input.sourceSessionId, input.delegationId, input.status)
  }

  /** Registers a monitor for a fresh delegation so the source can watch the
   *  sub-session with `monitor.wait` like a background shell. Best-effort: the
   *  per-agent monitor cap must not fail the delegation itself. */
  watchDelegation(input: { agentId: string; delegationId: string; sessionId: string; label?: string; cliAgentId?: string }): void {
    this.monitors.registerExternal({
      agentId: input.agentId,
      targetId: input.delegationId,
      until: 'delegation finishes',
      id: input.delegationId,
      ...(input.label !== undefined ? { label: input.label } : {}),
      ...(input.cliAgentId !== undefined ? { cliAgentId: input.cliAgentId } : {}),
      // Pinned so the wake runs on the delegating session even after a UI switch.
      sessionId: input.sessionId
    })
  }

  private async wakeDelegationIdle(agentId: string, sessionId: string, delegationId: string, reason: string): Promise<void> {
    if (this.running.has(agentId)) {
      const parked = this.pendingDelegationWakes.get(agentId) ?? new Map()
      parked.set(delegationId, { sessionId, reason })
      this.pendingDelegationWakes.set(agentId, parked)
      return
    }
    await this.runTurn(agentId, delegationWakeInstruction(delegationId, reason), {
      origin: 'delegation',
      // The wake always runs on the session that holds the result note, even if
      // the UI switched to another session in the meantime.
      sessionId,
      // Nothing to persist: the result note is already in the transcript.
      messageAlreadyPersisted: true
    })
  }

  private async drainPendingDelegationWakes(agentId: string): Promise<void> {
    const parked = this.pendingDelegationWakes.get(agentId)
    if (!parked || parked.size === 0) return
    this.pendingDelegationWakes.delete(agentId)
    for (const [delegationId, wake] of parked) {
      await this.wakeDelegationIdle(agentId, wake.sessionId, delegationId, wake.reason)
    }
  }

  async suggestFiles(agentId: string, prefix: string): Promise<FileSuggestion[]> {
    // A draft session has no backend agent until its first prompt, so it has no
    // cwd of its own; suggestions come from the active project, which is where
    // the draft is materialized.
    const cwd = agentId === DRAFT_SESSION_ID
      ? this.deps.projectPath
      : this.agents.get(agentId)?.cwd
    if (!cwd) return []
    return suggestFiles(cwd, prefix)
  }

  setBackground(agentId: string, background: boolean): void {
    this.backgrounds.set(agentId, background)
    this.deps.onBackgroundChange?.(agentId, background)
  }

  async init(agents: AgentConfig[]): Promise<void> {
    await this.syncTools()
    await this.refreshModelLimits()
    for (const agent of agents) {
      if (agent.kind === 'native') await this.register(agent, true)
    }
  }

  addAgent(agent: AgentConfig): void {
    if (agent.kind === 'native') {
      if (!agent.model && this.draftModel) {
        agent.model = `${this.draftModel.provider}/${this.draftModel.model}`
        agent.accountId = this.draftModel.accountId
      }
      this.draftModel = null
      void this.register(agent)
    }
  }

  async ensureAgent(agent: AgentConfig): Promise<void> {
    if (agent.kind !== 'native' || this.agents.has(agent.id)) return
    await this.register(agent)
  }

  /** Whether the user's rules let a session of this project run shell commands without asking. */
  runsBashUnasked(cwd: string): boolean {
    return decidePermission('build', this.getSettings().permission, tool => this.deps.savedPermissions.isAllowed(cwd, tool), 'bash') === 'allow'
  }

  hasAgent(agentId: string): boolean {
    return this.agents.has(agentId)
  }

  listAgents(): AgentConfig[] {
    return [...this.agents.values()]
  }

  removeAgent(agentId: string): void {
    void this.agentHooks.get(agentId)?.().runSessionEnd('delete')
    this.startedSessions.delete(this.activeSessionId(agentId))
    this.agentHooks.delete(agentId)
    this.registrationVersion.set(agentId, (this.registrationVersion.get(agentId) ?? 0) + 1)
    this.stop(agentId)
    this.runners.delete(agentId)
    this.runnerTools.delete(agentId)
    this.agents.delete(agentId)
    this.resolved.delete(agentId)
    this.activeSessions.delete(agentId)
    this.backgrounds.delete(agentId)
    this.queues.delete(agentId)
    this.deps.snapshots.clear(agentId)
    this.flushSubagentRecords(agentId)
    this.deps.subagents?.deleteForAgent(agentId)
    this.deps.taskHistory?.deleteForAgent(agentId)
    // Capture session ids before deleteForAgent purges them from the store.
    const sessionIds = this.deps.store.list(agentId).map(s => s.id)
    this.deps.store.deleteForAgent(agentId)
    for (const id of sessionIds) this.deps.toolImages?.removeSession(id)
  }

  private activeSessionId(agentId: string): string {
    const existing = this.activeSessions.get(agentId)
    if (existing && this.deps.store.has(existing)) return existing
    const id = this.deps.store.latestId(agentId) ?? this.deps.store.create(agentId, this.agents.get(agentId)?.cwd ?? '').id
    this.activeSessions.set(agentId, id)
    return id
  }

  private activeRunCtx(agentId: string): AgentRunContext | undefined {
    return this.activeRuns.get(agentId)?.context
  }

  private imageSaver(agentId: string): ToolContext['saveImage'] {
    const images = this.deps.toolImages
    if (!images) return undefined
    const sessionId = this.runSessionId(agentId)
    return (bytes, mimeType) => images.save(sessionId, bytes, mimeType)
  }

  private runSessionId(agentId: string): string {
    return this.activeRuns.get(agentId)?.context.sessionId ?? this.activeSessionId(agentId)
  }

  listSessions(agentId: string): SessionSummary[] {
    return this.deps.store.list(agentId)
  }

  createSession(agentId: string): SessionSummary {
    this.stop(agentId)
    const session = this.deps.store.create(agentId, this.agents.get(agentId)?.cwd ?? '')
    this.activeSessions.set(agentId, session.id)
    return this.deps.store.summary(session.id)!
  }

  /**
   * Gives a new agent a copy of this agent's active session, whole or up to one message. Must run
   * before the agent is used, or it starts on an empty session. False when there is nothing to copy.
   */
  forkSession(sourceAgentId: string, agentId: string, throughMessageId?: string): boolean {
    const active = this.activeSessions.get(sourceAgentId)
    const sourceId = active && this.deps.store.has(active) ? active : this.deps.store.latestId(sourceAgentId)
    if (!sourceId) return false
    const images = this.deps.toolImages
    const forked = this.deps.store.fork(sourceId, agentId, {
      throughMessageId,
      mapItem: (item, sessionId) => images && item.kind === 'tool' && item.tool.images
        ? { kind: 'tool', tool: { ...item.tool, images: item.tool.images.map(i => (i.dropped ? i : images.copyTo(sessionId, i))) } }
        : item
    })
    if (!forked) return false
    this.activeSessions.set(agentId, forked.id)
    return true
  }

  switchSession(agentId: string, sessionId: string): SessionSummary | null {
    if (this.deps.store.summary(sessionId)?.agentId !== agentId) return null
    this.stop(agentId)
    this.activeSessions.set(agentId, sessionId)
    this.deps.store.touch(sessionId)
    return this.deps.store.summary(sessionId)
  }

  private MAX_QUEUE = 5

  emitQueue(agentId: string): void {
    this.emit({ type: 'queue-updated', agentId, queue: this.queues.get(agentId) ?? [] })
  }

  listQueued(agentId: string): QueuedMessage[] {
    return this.queues.get(agentId) ?? []
  }

  queueFull(agentId: string): boolean {
    return this.listQueued(agentId).length >= this.MAX_QUEUE
  }

  removeQueued(agentId: string, id: string): void {
    const q = this.queues.get(agentId) ?? []
    const next = q.filter(m => m.id !== id)
    if (next.length !== q.length) {
      if (next.length === 0) this.queues.delete(agentId)
      else this.queues.set(agentId, next)
      this.emitQueue(agentId)
    }
    // If the message was already injected into the running turn, drop it from
    // the transcript too so the bubble disappears everywhere.
    this.deps.store.removeMessage(this.activeSessionId(agentId), id)
    this.emit({ type: 'message-removed', agentId, messageId: id })
  }

  /**
   * "Send now" on a queued message: promote it to the head of the queue and
   * start it immediately, aborting the running turn — the same path as Stop
   * followed by a send, so the aborted turn's tool results still settle before
   * the next turn appends its user message (see `runTurn`). Without this, a
   * queued message only steers into the running turn at its next loop step, or
   * starts once the turn ends.
   */
  async sendQueuedNow(agentId: string, id: string): Promise<void> {
    const q = this.queues.get(agentId)
    if (!q) return
    const idx = q.findIndex(m => m.id === id)
    if (idx < 0) return
    if (idx > 0) {
      const [msg] = q.splice(idx, 1)
      q.unshift(msg)
      this.queues.set(agentId, q)
      this.emitQueue(agentId)
    }
    if (this.running.has(agentId)) await this.stopAndDrain(agentId)
    else await this.drainQueue(agentId)
  }

  editQueued(agentId: string, id: string, text: string): void {
    const q = this.queues.get(agentId) ?? []
    const idx = q.findIndex(m => m.id === id)
    if (idx < 0 || !text.trim()) return
    q[idx] = { ...q[idx], text, displayText: undefined }
    this.queues.set(agentId, q)
    this.emitQueue(agentId)
  }

  backgroundProcsList(agentId: string): BackgroundProcInfo[] {
    return this.backgroundProcs.list(agentId)
  }

  monitorsList(agentId: string): MonitorInfo[] {
    return [...this.monitors.snapshot(agentId), ...this.pollMonitors.snapshot(agentId)]
  }

  /** Stops a watching monitor, or dismisses a resolved monitor from the task card. */
  monitorsCancel(id: string): void {
    if (this.monitors.cancel(id)) return
    this.pollMonitors.cancel(id)
  }

  /**
   * Stops one background subagent from the tasks list. A foreground subagent is
   * part of the parent's turn, so it is not in `backgroundTasks` and only the
   * turn's own Stop can end it — the caller gets `false` for those.
   */
  cancelBackgroundSubagent(agentId: string, taskId: string): boolean {
    const entry = this.backgroundTasks.get(agentId)?.get(taskId)
    if (!entry) return false
    entry.cancel()
    return true
  }

  /**
   * A message from the sub-agent pane. While the sub-agent runs it is queued
   * as a steer and injected at the next step boundary (the runner's
   * takeSteers); once the run is over the same message resumes the session
   * through the `task` tool's `task_id` path and keeps streaming into the
   * same pane.
   */
  subagentMessage(agentId: string, taskId: string, text: string): void {
    const handle = this.taskTools.get(agentId)
    const agent = this.agents.get(agentId)
    const trimmed = text.trim()
    if (!handle || !agent || !trimmed) return
    if (handle.isRunning(taskId)) {
      const queue = handle.enqueueSteer(taskId, trimmed)
      this.emit({ type: 'subagent-event', agentId, taskId, sub: 'queue', queue })
      return
    }
    const controller = new AbortController()
    const background = Boolean(handle.taskMeta(taskId)?.background)
    // A resumed background run registers its own cancel handle inside the
    // tool; a resumed foreground one would otherwise be unstoppable, so the
    // manager owns the controller for it until the run settles.
    if (!background) {
      const forAgent = this.backgroundTasks.get(agentId) ?? new Map()
      forAgent.set(taskId, { sessionId: this.activeSessionId(agentId), cancel: () => controller.abort() })
      this.backgroundTasks.set(agentId, forAgent)
    }
    const ctx: ToolContext = {
      cwd: agent.cwd,
      ask: async () => null,
      agentId,
      signal: controller.signal,
      saveImage: this.imageSaver(agentId),
      emitSubagent: (id, e) => this.emit({ type: 'subagent-event', agentId, taskId: id, ...e })
    }
    void handle.resume(taskId, trimmed, ctx)
      .then((result) => {
        if (result.error) this.emit({ type: 'subagent-event', agentId, taskId, sub: 'done', state: 'error', text: result.error })
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err)
        this.emit({ type: 'subagent-event', agentId, taskId, sub: 'done', state: 'error', text: message })
      })
      .finally(() => {
        if (!background) this.backgroundTasks.get(agentId)?.delete(taskId)
      })
  }

  /** Drops a message still waiting in a running sub-agent's steer queue. */
  removeSubagentQueued(agentId: string, taskId: string, id: string): void {
    const handle = this.taskTools.get(agentId)
    if (!handle) return
    const queue = handle.removeSteer(taskId, id)
    this.emit({ type: 'subagent-event', agentId, taskId, sub: 'queue', queue })
  }

  killBackgroundProc(id: string): void {
    this.backgroundProcs.kill(id)
  }

  subscribeBackgroundProc(id: string): { backlog: string; status: 'running' | 'exited'; exitCode: number | null } | null {
    const info = this.backgroundProcs.inspect(id)
    if (!info) return null
    this.procSubscriptions.add(id)
    return { backlog: info.buffer, status: info.status, exitCode: info.exitCode }
  }

  unsubscribeBackgroundProc(id: string): void {
    this.procSubscriptions.delete(id)
  }

  private onMonitorResolve(info: MonitorResolveInfo): void {
    // A foreground monitor.wait consumes the resolution as its tool result;
    // do not also enqueue a synthetic wakeup for the same condition.
    const consumedByWait = this.monitors.wasWaitConsumed(info.id) || this.pollMonitors.wasWaitConsumed(info.id)
    if (consumedByWait) return
    // A delegation already appended its result note when the run terminated, so
    // this path only wakes — and never persists an instruction as a user turn.
    if (info.kind === 'delegation') {
      void this.wakeDelegationIdle(info.agentId, info.sessionId, info.targetId, info.reason)
      return
    }
    handleMonitorResolve(info, {
      appendMessage: (sessionId, text) => this.deps.store.appendMessage(sessionId, {
        id: randomUUID(),
        role: 'assistant',
        text,
        createdAt: Date.now()
      }),
      notify: (i) => {
        if (this.deps.notifications?.onDone === false) return
        this.deps.notify?.notify({
          title: t('[meow] Monitor resolved'),
          body: `${this.agents.get(i.agentId)?.name ?? i.agentId}: ${i.reason} — ${i.detail}`,
          agentId: i.agentId,
          kind: 'done',
          onActivate: () => this.deps.onActivateAgent?.(i.agentId)
        })
      },
      isRunning: (agentId) => this.running.has(agentId),
      wake: (agentId, text) => {
        this.enqueueMessage(agentId, text)
        void this.drainQueue(agentId)
      }
    })
  }

  private onBackgroundBashExit(info: BgExitInfo): void {
    this.onTasksChanged(info.agentId)
    handleBackgroundExit(info, {
      appendMessage: (sessionId, text, notice) => {
        const message: ChatMessage = { id: randomUUID(), role: 'assistant', text, notice, createdAt: Date.now() }
        this.deps.store.appendMessage(sessionId, message)
        return message
      },
      appended: (agentId, message) => this.emit({ type: 'message-appended', agentId, message }),
      notify: (i) => {
        if (this.deps.notifications?.onDone === false) return
        const status = i.exitCode === null ? t('stopped') : t('code {code}', { code: i.exitCode })
        this.deps.notify?.notify({
          title: t('[meow] Background task finished'),
          body: `${this.agents.get(i.agentId)?.name ?? i.agentId}: ${i.command} (${status})`,
          agentId: i.agentId,
          kind: 'done',
          onActivate: () => this.deps.onActivateAgent?.(i.agentId)
        })
      },
      isRunning: (agentId) => this.running.has(agentId),
      wake: (agentId, text) => {
        this.enqueueMessage(agentId, text)
        void this.drainQueue(agentId)
      }
    })
  }

  private enqueueMessage(agentId: string, text: string, images?: ImageAttachment[], displayText?: string, delegation?: ChatDelegationMeta, via?: 'remote'): void {
    const q = this.queues.get(agentId) ?? []
    if (this.queueFull(agentId)) {
      this.emit({ type: 'error', agentId, message: t('[meow] Queue is full (max 5 messages). Wait for the current turn to finish or remove a queued message.') })
      return
    }
    const id = randomUUID()
    if (q.some(m => m.id === id)) return
    q.push({ id, text, images, displayText, delegation, ...(via ? { via } : {}) })
    this.queues.set(agentId, q)
    this.emitQueue(agentId)
  }

  async send(agentId: string, text: string, images?: ImageAttachment[], displayText?: string, via?: 'remote'): Promise<void> {
    const agent = this.agents.get(agentId)
    if (!agent) return
    if (this.running.has(agentId)) {
      this.enqueueMessage(agentId, text, images, displayText, undefined, via)
      return
    }
    await this.runTurn(agentId, text, { images, displayText, via })
    await this.drainQueue(agentId)
  }

  private async drainQueue(agentId: string): Promise<void> {
    if (this.running.has(agentId)) return
    const next = this.takeNextQueuedTurn(agentId)
    if (!next) return
    await this.runTurn(agentId, next.text, {
      images: next.images,
      displayText: next.displayText,
      messageId: next.id,
      delegation: next.delegation,
      via: next.via
    })
    await this.drainQueue(agentId)
  }

  /** Returns the queued steers for the running turn (open-loop steering). */
  private takeSteers(agentId: string): QueuedMessage[] {
    const q = this.queues.get(agentId)
    if (!q || q.length === 0) return []
    this.queues.delete(agentId)
    this.emitQueue(agentId)
    return q
  }

  /** Pops the oldest queued turn. Delegation results never queue: they are
   *  appended to the transcript and picked up from there. */
  private takeNextQueuedTurn(agentId: string): QueuedMessage | undefined {
    const q = this.queues.get(agentId)
    if (!q || q.length === 0) return undefined
    const next = q.shift()!
    if (q.length === 0) this.queues.delete(agentId)
    else this.queues.set(agentId, q)
    this.emitQueue(agentId)
    return next
  }

  private async runTurn(agentId: string, content: string, options?: RunTurnOptions): Promise<AgentTurnResult | undefined> {
    options ??= {}
    const agent = this.agents.get(agentId)
    if (!agent) return undefined
    // A turn aborted mid-tool is still winding down after `running` was
    // cleared: killing the process tree takes time, and the tool's result is
    // appended to the transcript only when the kill settles. If this turn's
    // user message is appended first, the transcript gets an orphan tool item
    // and the LLM rejects the whole conversation (400 "tool message without a
    // preceding tool_calls"). Wait for the previous turn to finish before
    // starting this one.
    const prev = this.turnPromises.get(agentId)
    if (prev) {
      await prev
      // A concurrent send() grabbed the slot while we waited — queue instead
      // so the caller's drainQueue picks it up once the current turn ends. A
      // message already in the transcript (delegation wake) needs no queueing:
      // the active turn rebuilds its prompt from that transcript anyway.
      if (this.running.has(agentId)) {
        if (options.messageAlreadyPersisted) return undefined
        this.enqueueMessage(agentId, content, options.images, options.displayText, options.delegation, options.via)
        return undefined
      }
    }
    const runId = randomUUID()
    const sessionId = options.sessionId ?? this.activeSessionId(agentId)
    const run: ActiveRun = {
      context: { runId, agentId, sessionId, origin: options.origin ?? 'user' },
      touchedFiles: new Set()
    }
    const turn = this.runTurnInner(agent, run, content, options, runId)
    this.turnPromises.set(agentId, turn)
    try {
      await turn
    } finally {
      if (this.turnPromises.get(agentId) === turn) this.turnPromises.delete(agentId)
    }
    // Outside the finally: a wake turn awaits `turnPromises`, so starting one
    // while the finished turn's promise is still pending would deadlock.
    void this.drainPendingDelegationWakes(agentId)
    if (run.error) {
      this.emitError(agentId, run.error, true)
      return { runId, reason: 'failed', touchedFiles: [...run.touchedFiles], error: run.error }
    }
    // A turn the harness cut short (stuck, step cap, …) can end with no
    // assistant text; it still completed, so only an abort or a textless normal
    // end counts as cancelled.
    if (run.aborted || (!run.finalText && !run.endReason)) {
      return { runId, reason: 'cancelled', touchedFiles: [...run.touchedFiles], error: run.error }
    }
    return {
      runId,
      reason: 'completed',
      ...(run.endReason ? { endReason: run.endReason } : {}),
      ...(run.finalText ? { finalText: run.finalText } : {}),
      touchedFiles: [...run.touchedFiles]
    }
  }

  private async runTurnInner(
    agent: AgentConfig,
    run: ActiveRun,
    content: string,
    options: RunTurnOptions,
    runId: string
  ): Promise<void> {
    const agentId = agent.id
    // No await when the runner exists: callers rely on the running slot being
    // claimed synchronously.
    const runner = this.runners.get(agentId) ?? await this.ensureRunner(agent)
    if (!runner) return
    // Sync contract: send()/drainQueue() expect the running slot to flip on
    // the same call that starts the turn, so claim it here, before any await
    // from the lifecycle hooks below.
    this.running.add(agentId)
    let sessionId = options.sessionId ?? this.activeSessionId(agentId)
    // A delegated turn targets a fixed session; ensure it exists so writes
    // (transcript, usage, todos, artifacts) land on the correct session even
    // if the user switched the UI elsewhere.
    if (options.sessionId) {
      this.deps.store.ensure(sessionId, agentId, agent.cwd)
    }
    this.activeRuns.set(agentId, run)

    // UserPromptSubmit/SessionStart run at the moment a genuine prompt's turn
    // begins. Lifecycle hooks are async, so they must run after the runner is
    // captured and `running` is claimed, or a mid-turn mutation (setMode/register)
    // would swap the runner the in-flight turn is about to use.
    let injected = ''
    const hooks = this.agentHooks.get(agentId)?.()
    if (hooks) {
      if (!this.startedSessions.has(sessionId)) {
        this.startedSessions.add(sessionId)
        const source = (this.deps.store.get(sessionId)?.items?.length ?? 0) > 0 ? 'resume' : 'startup'
        const start = await hooks.runSessionStart(source)
        if (start.additionalContext) injected += `${start.additionalContext}
`
      }
      const ups = await hooks.runUserPromptSubmit(content)
      if (ups.block) {
        this.running.delete(agentId)
        this.activeRuns.delete(agentId)
        this.emitError(agentId, `[hook] prompt blocked${ups.reason ? `: ${ups.reason}` : ''}`, false)
        return
      }
      if (ups.additionalContext) injected += `${ups.additionalContext}
`
    }
    const finalText = injected ? `<system-reminder>
${injected.trim()}
</system-reminder>
${content}` : content
    const finalDisplay = injected ? (options.displayText ?? content) : options.displayText
    if (!options.messageAlreadyPersisted) {
      const message: ChatMessage = {
        id: options.messageId ?? randomUUID(),
        role: 'user',
        text: referenceHints(agent.cwd, finalText),
        displayText: finalDisplay ?? finalText,
        images: options.images,
        delegation: options.delegation,
        ...(options.via ? { via: options.via } : {}),
        createdAt: Date.now()
      }
      this.deps.store.appendMessageIfMissing(sessionId, message)
      this.emit({ type: 'user-message', agentId, message })
      this.deps.onUserMessage?.(agentId, message)
    }
    const config = this.resolved.get(agentId)
    if (!config?.apiKey) {
      this.running.delete(agentId)
      this.activeRuns.delete(agentId)
      run.error = NO_API_KEY_MESSAGE
      return
    }

    const controller = new AbortController()
    this.controllers.set(agentId, controller)
    this.nextTurnFor(sessionId)
    this.emit({ type: 'turn-started', agentId })
    this.redoStacks.delete(agentId)
    this.deps.snapshots.beginTurn(agentId)
    // Only an assistant message this turn produced is its answer; ids (not a
    // transcript length) survive a mid-turn compaction rewriting the items.
    const priorMessageIds = new Set(
      (this.deps.store.get(sessionId)?.items ?? []).flatMap(i => (i.kind === 'message' ? [i.message.id] : []))
    )
    try {
      await runner.run(controller.signal)
      run.aborted = controller.signal.aborted
      // Capture touched files from the snapshot buffer committed this turn.
      const touched = this.deps.snapshots.commitTurn(agentId)
      for (const f of touched) run.touchedFiles.add(f)
      const session = this.deps.store.get(sessionId)
      const msgs = (session?.items ?? [])
        .filter((i): i is { kind: 'message'; message: ChatMessage } => i.kind === 'message')
        .map(i => i.message)
      const lastAssistant = [...msgs]
        .reverse()
        .find((m, idx, rev) => m.role === 'assistant' && !priorMessageIds.has(m.id) && rev[idx + 1]?.text !== COMPACTION_MARKER)
      if (lastAssistant) run.finalText = lastAssistant.text
    } finally {
      this.deps.snapshots.abortTurn(agentId)
      this.activeRuns.delete(agentId)
      this.running.delete(agentId)
      this.controllers.delete(agentId)
      this.resolvePendingFor(agentId, null)
    }
  }

  // Undoes the last completed turn: restores pre-turn file contents and drops
  // the turn's transcript items. Returns true if a turn was undone.
  async undo(agentId: string): Promise<boolean> {
    const agent = this.agents.get(agentId)
    if (!agent) return false
    this.stop(agentId)
    // Wait for the aborted turn to fully wind down (its tool results are
    // appended asynchronously) so truncation doesn't leave an orphan tool
    // item behind.
    const prev = this.turnPromises.get(agentId)
    if (prev) await prev
    const turn = this.deps.snapshots.undo(agentId)
    if (!turn) return false
    const sessionId = this.activeSessionId(agentId)
    const removed = this.deps.store.truncateFromLastUser(sessionId)
    if (removed.length > 0) {
      const stack = this.redoStacks.get(agentId) ?? []
      stack.push({ items: removed, turn })
      this.redoStacks.set(agentId, stack)
    }
    return true
  }

  // Re-applies a previously undone turn: restores the post-turn file contents
  // and re-inserts the removed transcript items.
  redo(agentId: string): boolean {
    const stack = this.redoStacks.get(agentId)
    const entry = stack?.pop()
    if (!entry) return false
    if (stack && stack.length === 0) this.redoStacks.delete(agentId)
    const { items, turn } = entry
    for (const [filePath, content] of Object.entries(turn.after)) {
      try {
        writeFileSync(filePath, content)
      } catch {
        /* file may be missing */
      }
    }
    this.deps.snapshots.pushTurn(turn)
    const sessionId = this.activeSessionId(agentId)
    for (const item of items) {
      if (item.kind === 'message') this.deps.store.appendMessage(sessionId, item.message)
      else if (item.kind === 'tool') this.deps.store.appendTool(sessionId, item.tool)
      else this.deps.store.appendError(sessionId, item.error)
    }
    return true
  }

  renameSession(agentId: string, sessionId: string, title: string): SessionSummary | null {
    if (this.deps.store.summary(sessionId)?.agentId !== agentId) return null
    this.deps.store.setTitle(sessionId, title)
    return this.deps.store.summary(sessionId)
  }

  stop(agentId: string): void {
    this.controllers.get(agentId)?.abort()
    this.controllers.delete(agentId)
    // Background subagents outlive the turn's controller; cancel them too.
    // The entries stay so onBackgroundResult can still deliver the result to
    // the session that spawned each one; it deletes them as they settle.
    for (const entry of this.backgroundTasks.get(agentId)?.values() ?? []) entry.cancel()
    this.running.delete(agentId)
    this.monitors.cancelAllForAgent(agentId)
    this.pollMonitors.cancelAllForAgent(agentId)
    this.backgroundProcs.killAllForAgent(agentId)
    this.resolvePendingFor(agentId, null)
    // Cancelled sub-agents keep their feed; write what is still coalesced.
    this.flushPendingSubagentWrites(agentId)
  }

  // User-facing stop: aborts the active turn, keeps the queue, and immediately
  // starts the next queued message (if any).
  async stopAndDrain(agentId: string): Promise<void> {
    this.stop(agentId)
    await this.drainQueue(agentId)
  }

  /**
   * Retry button on a persisted error card: drop the card and resume the turn
   * as a new one carrying a continuation instruction. The failed turn's partial
   * answer stays in the transcript, so the model continues from where it stopped
   * (the same shape Claude Code / Codex use for an interrupted turn). A no-op
   * while a turn is already running, or when the error is no longer present.
   */
  async retryTurn(agentId: string, errorId: string): Promise<void> {
    if (!this.agents.has(agentId) || this.running.has(agentId)) return
    const sessionId = this.activeSessionId(agentId)
    if (!this.deps.store.removeError(sessionId, errorId)) return
    this.emit({ type: 'error-removed', agentId, errorId })
    await this.runTurn(agentId, RETRY_TURN_PROMPT, { displayText: 'Retry' })
    await this.drainQueue(agentId)
  }

  stopAll(): void {
    for (const id of new Set([...this.controllers.keys(), ...this.backgroundTasks.keys()])) this.stop(id)
  }

  newSession(agentId: string): SessionSummary {
    return this.createSession(agentId)
  }

  listMessages(agentId: string): ChatMessage[] {
    const session = this.deps.store.get(this.activeSessionId(agentId))
    if (!session) return []
    return session.items
      .filter((i): i is { kind: 'message'; message: ChatMessage } => i.kind === 'message')
      .map(i => i.message)
  }

  listTranscript(agentId: string): ChatTranscriptItem[] {
    return this.deps.store.transcript(this.activeSessionId(agentId))
  }

  listTranscriptWindow(agentId: string, opts?: TranscriptWindowOpts): TranscriptWindow {
    return this.deps.store.transcriptWindow(this.activeSessionId(agentId), opts)
  }

  getTodos(agentId: string): TodoItem[] {
    return this.deps.store.todos(this.activeSessionId(agentId))
  }

  getPendingPrompt(agentId: string): PendingPromptInfo | null {
    for (const entry of this.pendingPrompts.values()) {
      if (entry.agentId === agentId) return entry.info
    }
    return null
  }

  /** Agent ids currently waiting on a permission/question prompt (any project). */
  listPendingPrompts(): Array<{ agentId: string }> {
    const seen = new Set<string>()
    for (const entry of this.pendingPrompts.values()) {
      if (!seen.has(entry.agentId)) {
        seen.add(entry.agentId)
      }
    }
    return [...seen].map(agentId => ({ agentId }))
  }

  /** Returns false when the prompt is not (or no longer) waiting, e.g. another screen answered first. */
  respondPrompt(agentId: string, promptId: string, resp: PromptResponse): boolean {
    const entry = this.pendingPrompts.get(promptId)
    if (!entry || entry.agentId !== agentId) return false
    if (resp.always && resp.allow && entry.tool) {
      const agent = this.agents.get(agentId)
      if (agent) this.deps.savedPermissions.save(agent.cwd, entry.tool)
    }
    this.settlePrompt(promptId, resp)
    // Parallel sub-agents can ask at the same time, but a screen shows one card: bring back the next.
    const next = this.getPendingPrompt(agentId)
    if (next) this.emit({ type: 'prompt-request', agentId, ...next })
    return true
  }

  /** Null when this prompt is not waiting. */
  promptKind(agentId: string, promptId: string): PromptKind | null {
    const entry = this.pendingPrompts.get(promptId)
    return entry?.agentId === agentId ? entry.info.kind : null
  }

  /** The only way a pending prompt ends, so every screen showing it hears about it. */
  private settlePrompt(promptId: string, resp: PromptResponse | null): void {
    const entry = this.pendingPrompts.get(promptId)
    if (!entry) return
    this.pendingPrompts.delete(promptId)
    this.deps.onPromptStateChange?.(entry.agentId, false)
    this.emit({ type: 'prompt-resolved', agentId: entry.agentId, promptId })
    entry.resolve(resp)
  }

  getMode(agentId: string): AgentMode {
    return this.modes.get(agentId) ?? this.agents.get(agentId)?.mode ?? 'build'
  }

  setMode(agentId: string, mode: AgentMode): void {
    this.modes.set(agentId, mode)
    const agent = this.agents.get(agentId)
    if (agent) {
      agent.mode = mode
      this.agents.set(agentId, agent)
      // Rebuild even while a turn is running: the in-flight runner keeps its
      // own reference, but the next turn must see the new mode in its system
      // prompt instead of the one baked when the session's first turn ran.
      this.runners.delete(agentId)
      this.resolved.delete(agentId)
      void this.register(agent)
    }
  }

  setVariant(agentId: string, variant: string | undefined): void {
    const agent = this.agents.get(agentId)
    if (!agent) return
    const resolved = this.resolveAgentConfig(loadMeowConfig(this.deps.configPath), agent.name, agent.model, agent.accountId)
    agent.variant = resolved.provider === 'codex' && agent.accountId
      ? variant
      : variant && this.allowedVariantsFor(agent).includes(variant) ? variant : undefined
    this.agents.set(agentId, agent)
    this.runners.delete(agentId)
    this.resolved.delete(agentId)
    void this.register(agent)
  }

  setModel(agentId: string, model: ModelRef): void {
    if (agentId === DRAFT_SESSION_ID) {
      this.draftModel = model
    } else {
      const agent = this.agents.get(agentId)
      if (agent) {
        agent.model = `${model.provider}/${model.model}`
        agent.accountId = model.accountId
        this.agents.set(agentId, agent)
        this.runners.delete(agentId)
        this.resolved.delete(agentId)
        void this.register(agent)
      }
    }
    const cfg = loadMeowConfig(this.deps.configPath)
    writeMeowConfig(this.deps.configPath, { ...cfg, lastUsedModel: model })
  }

  defaultSessionModel(): ModelRef | null {
    const cfg = loadMeowConfig(this.deps.configPath)
    if (cfg.lastUsedModel) {
      const last = cfg.lastUsedModel
      const resolvedLast = this.resolveAgentConfig(cfg, 'New session', `${last.provider}/${last.model}`, last.accountId)
      if (resolvedLast.provider && resolvedLast.model && (last.provider !== 'codex' || resolvedLast.apiKey !== null)) {
        return {
          provider: resolvedLast.provider,
          model: resolvedLast.model,
          ...(last.accountId ? { accountId: last.accountId } : {})
        }
      }
    }
    const resolved = this.resolveAgentConfig(cfg, 'New session')
    if (!resolved.provider || !resolved.model) return null
    return {
      provider: resolved.provider,
      model: resolved.model
    }
  }

  getAgentModel(agentId: string): ModelRef | null {
    if (agentId === DRAFT_SESSION_ID) return this.draftModel ?? this.defaultSessionModel()
    const agent = this.agents.get(agentId)
    if (!agent) return null
    const cfg = loadMeowConfig(this.deps.configPath)
    const resolved = this.resolveAgentConfig(cfg, agent.name, agent.model, agent.accountId)
    if (!resolved.provider || !resolved.model) return null
    return {
      provider: resolved.provider,
      model: resolved.model,
      ...(agent.accountId ? { accountId: agent.accountId } : {})
    }
  }

  async getContextInfo(agentId: string): Promise<ContextInfo> {
    const agent = this.agents.get(agentId)
    if (!agent) return { limit: null, compactThreshold: null, sessionCost: 0 }
    const cfg = loadMeowConfig(this.deps.configPath)
    const resolved = this.resolveAgentConfig(cfg, agent.name, agent.model, agent.accountId)
    const limits = await this.limitsService.resolveLimits({
      provider: resolved.provider,
      model: resolved.model,
      baseUrl: resolved.baseUrl,
      apiKey: resolved.apiKey ?? '',
      overrides: { context: cfg.maxContextTokens, output: cfg.maxOutputTokens }
    })
    const limit = limits.context
    const outputTokens = resolveOutputTokens({ output: limits.output ?? undefined }, limit, DEFAULT_MAX_OUTPUT_TOKENS)
    const compaction = resolveCompactionSettings(cfg.compaction, limit ?? DEFAULT_MAX_CONTEXT_TOKENS, outputTokens)
    const compactThreshold = cfg.compaction.auto && limit
      ? usableContextTokens(limit, compaction.buffer, outputTokens)
      : null
    const sections = await this.buildContextSections(agent, resolved, cfg)
    return {
      limit,
      compactThreshold,
      sessionCost: this.deps.store.getUsage(this.activeSessionId(agentId)).cost,
      sections,
      estimatedTotal: sumTokens(sections)
    }
  }

  // Estimated composition of the next request — the system prompt it is built
  // from, the tool definitions it carries, and the transcript it replays. Mirrors
  // what the runner assembles (same prompt sections, same tool map, same
  // toLlmMessages options), so the readout can attribute the context to buckets.
  private async buildContextSections(
    agent: AgentConfig,
    resolved: ResolvedAgentConfig,
    cfg: MeowConfig
  ): Promise<ContextSection[]> {
    const mode = this.modes.get(agent.id) ?? agent.mode ?? 'build'
    const instructions = loadInstructions(agent.cwd)
    const skills = collectSkills(agent.cwd, this.deps.userSkillsDir, this.deps.builtinSkillsDir)
    const memoryEnabled = cfg.agents[agent.name]?.memory !== false
    const system = systemPromptSections({
      baseSystemPrompt: resolved.systemPrompt,
      modeNote: modeNoteFor(mode),
      instructionText: instructionsText(instructions),
      skillsText: skillListText(skills),
      memoryRules: memoryEnabled ? memoryRulesText(agent.cwd) : '',
      languageNote: languageNote(cfg.language)
    })
    const memoryIndex = memoryEnabled ? await loadMemoryIndex(agent.cwd) : undefined
    const toolMap = this.runnerTools.get(agent.id) ?? this.tools
    const acceptsImages = this.modelAcceptsImages(cfg, resolved.provider, resolved.model)
    const tools: ToolLike[] = toolsForModel(toolMap.values(), acceptsImages).map(t => ({
      name: t.name,
      description: t.description,
      schema: t.schema
    }))
    const items = this.deps.store.get(this.runSessionId(agent.id))?.items ?? []
    const messagesTokens = items.length === 0 ? null : estimateUsage(toLlmMessages(items))
    return buildContextSections({
      system,
      memoryIndex: memoryIndex?.lines.join('\n'),
      tools,
      messagesTokens
    })
  }

  getProviderModels(): ModelRef[] {
    const cfg = loadMeowConfig(this.deps.configPath)
    const refs: ModelRef[] = []
    for (const [provider, p] of Object.entries(cfg.provider)) {
      for (const model of p.models) refs.push({ provider, model })
    }
    return refs
  }

  /** Every model the user can actually run right now: configured providers plus connected accounts. */
  async availableModels(): Promise<ModelRef[]> {
    const refs = this.getProviderModels()
    const codex = await this.deps.connections?.getActiveCodexModels?.() ?? []
    const seen = new Set(refs.map(modelLabel))
    for (const ref of codex) {
      const label = modelLabel(ref)
      if (seen.has(label)) continue
      seen.add(label)
      refs.push({
        provider: ref.provider,
        model: ref.model,
        ...(ref.accountId ? { accountId: ref.accountId } : {}),
        ...(ref.accountLabel ? { accountLabel: ref.accountLabel } : {})
      })
    }
    return refs
  }

  /**
   * Model for a session created by `delegate_session`: the source session's
   * model by default, or the user-requested one resolved by
   * `resolveRequestedModel`.
   */
  async resolveDelegationModel(sourceAgentId: string, query?: string): Promise<ModelRef> {
    const requested = query?.trim()
    if (!requested) {
      const own = this.getAgentModel(sourceAgentId) ?? this.defaultSessionModel()
      if (!own) {
        throw new Error('[meow] No model is configured. Add a provider in Settings before delegating.')
      }
      return own
    }
    return this.resolveRequestedModel(requested)
  }

  /**
   * Resolves a user-requested model against the models that are actually
   * configured (a fuzzy name is accepted; ambiguity is an error listing the
   * alternatives so the model can retry precisely).
   */
  async resolveRequestedModel(query: string): Promise<ModelRef> {
    const requested = query.trim()
    const candidates = await this.availableModels()
    if (candidates.length === 0) {
      throw new Error('[meow] No models are configured. Add a provider in Settings.')
    }
    const resolved = resolveModelQuery(requested, candidates)
    if (resolved.match) return resolved.match
    if (resolved.candidates.length > 0) {
      throw new Error(
        `[meow] Model "${requested}" is ambiguous. Pass one of: ${formatModelCandidates(resolved.candidates)}.`
      )
    }
    throw new Error(
      `[meow] Model "${requested}" is not configured. Available: ${formatModelCandidates(candidates)}.`
    )
  }

  async getAvailableVariants(agentId: string): Promise<string[]> {
    const agent = this.agents.get(agentId)
    if (!agent) return []
    const resolved = this.resolveAgentConfig(loadMeowConfig(this.deps.configPath), agent.name, agent.model, agent.accountId)
    if (resolved.provider === 'codex' && agent.accountId) {
      const models = await this.deps.connections?.getActiveCodexModels?.() ?? []
      const variants = models.find(model => model.provider === 'codex' && model.accountId === agent.accountId && model.model === resolved.model)?.variants ?? []
      return variants
    }
    return this.allowedVariantsFor(agent)
  }

  getVariant(agentId: string): string | undefined {
    return this.agents.get(agentId)?.variant
  }

  private allowedVariantsFor(agent: AgentConfig): string[] {
    if (!this.deps.catalog) return []
    const cfg = loadMeowConfig(this.deps.configPath)
    const resolved = this.resolveAgentConfig(cfg, agent.name, agent.model, agent.accountId)
    if (!resolved.provider || !resolved.model) return []
    return Object.keys(this.modelVariants.get(`${resolved.provider}/${resolved.model}`) ?? {})
  }

  async fetchProviderModels(providerId: string): Promise<string[]> {
    if (!this.deps.catalog) return []
    const providers = await this.deps.catalog.fetch()
    const p = this.getSettings().providers.find(x => x.id === providerId)
    // Any provider with a baseUrl + key can be live-synced from its OpenAI
    // compatible /models endpoint — including user-added OpenAI-compatible
    // providers that aren't in the models.dev catalog. Falls back to the
    // catalog, then the stored list.
    const key = p ? resolveApiKey(p, this.deps.env, this.deps.vault ? ref => this.deps.vault!.getSecret(ref) : undefined) : null
    const base = p?.baseUrl || providers[providerId]?.api
    if (key && base) {
      const live = await this.deps.catalog.fetchLiveModels(base, key)
      if (live && live.length > 0) return live
    }
    return providers[providerId]?.models ?? []
  }

  async testProvider(providerId: string, apiKey: string, baseUrl: string): Promise<ProviderTestResult> {
    if (!this.deps.catalog) return { status: 'unreachable' }
    const stored = this.getSettings().providers.find(p => p.id === providerId)
    const key = apiKey.trim() || (stored
      ? resolveApiKey(stored, this.deps.env, this.deps.vault ? ref => this.deps.vault!.getSecret(ref) : undefined)
      : null)
    if (!key) return { status: 'no-key' }
    const catalog = await this.deps.catalog.fetch()
    return this.deps.catalog.probe(providerId, baseUrl.trim() || catalog[providerId]?.api, key)
  }

  async getProviderUsage(providerId: string, force = false): Promise<ProviderUsageResult> {
    const stored = this.getSettings().providers.find(p => p.id === providerId)
    const kind = stored ? providerUsageKind(providerId, stored.baseUrl) : null
    if (!stored || !kind) return { status: 'unsupported' }
    const key = resolveApiKey(stored, this.deps.env, this.deps.vault ? ref => this.deps.vault!.getSecret(ref) : undefined)
    return key ? this.providerUsage.get(kind, key, force) : { status: 'no-key' }
  }

  async listProviderCatalog(): Promise<CatalogProviderSummary[]> {
    if (!this.deps.catalog) return []
    return this.deps.catalog.list()
  }

  async connectProvider(providerId: string, apiKey: string, baseUrl?: string, models?: string[], providerType?: string): Promise<MeowSettings> {
    const catalog = await this.deps.catalog?.fetch() ?? {}
    const catalogModels = catalog[providerId]?.models ?? []
    const settings = this.getSettings()
    const existing = settings.providers.find(p => p.id === providerId)
    // API keys are sent as the Authorization header value, which the HTTP
    // stack converts to a Latin-1 byte string: a stray non-ASCII character
    // (e.g. Vietnamese text pasted by accident) blows up at request time with
    // a cryptic "Cannot convert argument to a ByteString" TypeError. Reject it
    // here so the user gets an actionable message instead.
    if (apiKey && !/^[\x21-\x7E]+$/.test(apiKey)) {
      throw new Error('[meow] Invalid API key: the key may only contain ASCII characters (a-z, A-Z, 0-9 and symbols). Please paste the correct key.')
    }
    // Empty apiKey on an existing provider keeps the stored secret, so edits
    // that only change baseUrl don't require re-entering the key.
    let keyRef = existing?.keyRef
    let plainKey = existing ? existing.apiKey : ''
    if (apiKey) {
      if (this.deps.vault?.isAvailable()) {
        keyRef = `provider:${providerId}`
        this.deps.vault.saveSecret(keyRef, apiKey)
        plainKey = ''
      } else {
        keyRef = undefined
        plainKey = apiKey
      }
    }
    // Providers absent from the catalog (manual ones, or providers renamed in
    // models.dev) keep the previously synced model list instead of wiping it.
    let base = baseUrl || catalog[providerId]?.api || existing?.baseUrl
    // ollama-cloud serves the OpenAI-compatible API under /v1; a baseUrl like
    // https://ollama.com/api (native REST root, from Ollama's docs) or
    // https://ollama.com 404s on /chat/completions, so normalize it.
    if (providerId === 'ollama-cloud' && base && /ollama\.com/.test(base) && !/\/v\d+\/?$/.test(base)) {
      base = catalog[providerId]?.api || OLLAMA_CLOUD_BASE_URL
    }
    // Explicit manual models (typed into the Providers UI) always win — that
    // is how a user adds an OpenAI-compatible endpoint that isn't in models.dev
    // with a hand-typed model list. Otherwise try the endpoint's live /models,
    // then the models.dev catalog, then the previously stored list.
    const explicitModels = (models ?? []).map(m => m.trim()).filter(Boolean)
    let finalModels: string[]
    if (explicitModels.length > 0) {
      finalModels = explicitModels
    } else {
      let live: string[] | null = null
      if (apiKey && base && this.deps.catalog) {
        live = await this.deps.catalog.fetchLiveModels(base, apiKey)
      }
      finalModels = live && live.length > 0
        ? live
        : (catalogModels.length > 0 ? catalogModels : (existing?.models ?? []))
    }
    const next: ProviderSettings = {
      id: providerId, apiKey: plainKey, keyRef, baseUrl: base, models: finalModels,
      // '' picks auto-detect again; undefined keeps the stored type.
      providerType: providerType === undefined ? existing?.providerType : providerType || undefined,
      imageModels: existing?.imageModels
    }
    // An edit keeps the provider's place in the list.
    const nextProviders = existing
      ? settings.providers.map(p => p.id === providerId ? next : p)
      : [...settings.providers, next]
    const defaultProvider = settings.providers.some(p => p.id === settings.defaultProvider)
      ? settings.defaultProvider
      : providerId
    return this.writeSettingsAndReload({ ...settings, providers: nextProviders, defaultProvider })
  }

  async disconnectProvider(providerId: string): Promise<MeowSettings> {
    const settings = this.getSettings()
    this.deps.vault?.deleteSecret(`provider:${providerId}`)
    const nextProviders = settings.providers.filter(p => p.id !== providerId)
    const defaultProvider = nextProviders.some(p => p.id === settings.defaultProvider)
      ? settings.defaultProvider
      : (nextProviders[0]?.id ?? '')
    return this.writeSettingsAndReload({ ...settings, providers: nextProviders, defaultProvider })
  }

  getSettings(): MeowSettings {
    return configToSettings(loadMeowConfig(this.deps.configPath))
  }

  getMcpStatus(): McpServerStatus[] {
    return this.mcp.status()
  }

  async reconnectMcp(): Promise<McpServerStatus[]> {
    await this.syncTools()
    for (const agent of this.agents.values()) {
      if (agent.kind === 'native') await this.register(agent, true)
    }
    return this.mcp.status()
  }

  truncationCleanup(): void {
    this.deps.truncation.cleanup(7)
    this.deps.toolImages?.purgeOlderThan(Date.now() - IMAGE_RETENTION_MS)
  }

  listCommands(projectPath: string): Command[] {
    const user = this.deps.commands?.list() ?? []
    return uniqueCommands(user, projectCommands(projectPath))
  }

  saveCommand(command: Command): Command {
    if (!this.deps.commands) throw new Error('commands store unavailable')
    return this.deps.commands.save(command)
  }

  removeCommand(name: string): void {
    if (!this.deps.commands) throw new Error('commands store unavailable')
    this.deps.commands.remove(name)
  }

  async runCommand(agentId: string, name: string, args: string, images?: ImageAttachment[]): Promise<void> {
    const agent = this.agents.get(agentId)
    if (!agent) return
    const all = this.listCommands(agent.cwd)
    const command = all.find(c => c.name === name || `/${c.name}` === name)
    if (!command) {
      this.emit({ type: 'error', agentId, message: t('[meow] Command "{name}" not found.', { name }) })
      return
    }
    // System commands act on state (e.g. creating a session) instead of
    // dispatching a prompt to the LLM.
    if (command.type === 'system') {
      if (command.name === 'new') {
        this.newSession(agentId)
        this.emit({ type: 'session-created', agentId })
      } else if (command.name === 'compact') {
        await this.compactSession(agentId, args.trim())
      }
      return
    }
    const text = await resolveCommand(command, args, { cwd: agent.cwd, commands: all })
    // Keep the raw "/cmd …" input for the UI; the LLM receives the resolved prompt.
    const displayText = args.trim() ? `/${command.name} ${args.trim()}` : `/${command.name}`
    await this.send(agentId, text, images, displayText)
  }

  // /compact: mid-turn it is honored at the next step boundary; idle it claims
  // the running slot so prompts sent meanwhile queue behind it and stop() aborts it.
  async compactSession(agentId: string, focus: string): Promise<void> {
    const agent = this.agents.get(agentId)
    if (!agent) return
    // No await when the runner exists: callers rely on the running slot being
    // claimed synchronously.
    const runner = this.runners.get(agentId) ?? await this.ensureRunner(agent)
    if (!runner) return
    if (this.compacting.has(agentId)) {
      this.emit({ type: 'notice', agentId, text: t(COMPACTION_IN_PROGRESS) })
      return
    }
    if (this.running.has(agentId)) {
      runner.requestCompact(focus || undefined)
      return
    }
    if (!this.resolved.get(agentId)?.apiKey) {
      this.emitError(agentId, NO_API_KEY_MESSAGE, false)
      return
    }
    const controller = new AbortController()
    this.running.add(agentId)
    this.compacting.add(agentId)
    this.controllers.set(agentId, controller)
    try {
      await runner.compactNow(focus || undefined, controller.signal)
    } finally {
      this.compacting.delete(agentId)
      // Only release the running slot / controller if they are still ours: stop()
      // may have already cleared them, or a newer turn may have since claimed them
      // (send() saw running=false the moment stop() cleared it) — clobbering either
      // would report isRunning() false while that newer turn is genuinely running.
      if (this.controllers.get(agentId) === controller) {
        this.controllers.delete(agentId)
        this.running.delete(agentId)
      }
    }
    // Idle compaction emits no done/error, which is what normally wakes parked delegations.
    if (!this.running.has(agentId)) this.deps.onAgentAvailable?.(agentId)
    await this.drainQueue(agentId)
  }

  getStats(): StatsSummary {
    const sessions = this.deps.store.listAll()
    const perModel: Record<string, ModelUsage> = {}
    let totalCost = 0
    let totalTokens = 0
    const perSession: Array<{ id: string; title: string; model: string; usage: UsageSummary }> = []
    for (const s of sessions) {
      const model = this.resolved.get(s.agentId)?.model ?? ''
      const u = s.usage
      totalCost += u.cost
      // Provider dashboards count cache-read/write tokens in the input total,
      // so include them here to keep Meow's numbers comparable.
      totalTokens += u.input + u.output + u.cacheRead + u.cacheWrite
      perModel[model] = {
        messages: (perModel[model]?.messages ?? 0) + 1,
        tokens: (perModel[model]?.tokens ?? 0) + u.input + u.output + u.cacheRead + u.cacheWrite,
        cost: (perModel[model]?.cost ?? 0) + u.cost
      }
      perSession.push({ id: s.id, title: s.title, model, usage: u })
    }
    return { totalCost, totalTokens, perModel, perSession }
  }

  async saveSettings(settings: MeowSettings): Promise<MeowSettings> {
    this.writeSettings(settings)
    await this.reload()
    return configToSettings(settingsToConfig(settings, loadMeowConfig(this.deps.configPath)))
  }

  /**
   * Write settings to disk and kick off reload() in the background without
   * awaiting it. Used by provider connect/disconnect so the IPC call returns
   * immediately (closing the UI modal) instead of blocking on MCP server
   * reconnection inside reload(), which can take up to 60s per server.
   */
  private writeSettingsAndReload(settings: MeowSettings): MeowSettings {
    this.writeSettings(settings)
    void this.reload()
    return configToSettings(settingsToConfig(settings, loadMeowConfig(this.deps.configPath)))
  }

  private writeSettings(settings: MeowSettings): void {
    const current = loadMeowConfig(this.deps.configPath)
    const cfg = settingsToConfig(settings, current)
    writeMeowConfig(this.deps.configPath, cfg)
    this.deps = { ...this.deps, notifications: cfg.notifications }
  }

  async reload(): Promise<void> {
    const agents = [...this.agents.values()]
    for (const id of [...this.runners.keys()]) {
      this.stop(id)
      this.runners.delete(id)
      this.resolved.delete(id)
    }
    await this.syncTools()
    await this.refreshModelLimits()
    for (const agent of agents) await this.register(agent)
  }

  async dispose(): Promise<void> {
    if (this.idleCompactTimer) { clearInterval(this.idleCompactTimer); this.idleCompactTimer = null }
    for (const factory of this.agentHooks.values()) void factory().runSessionEnd('exit')
    this.stopAll()
    this.pendingDelegationWakes.clear()
    this.monitors.cancelAll()
    this.pollMonitors.cancelAll()
    this.backgroundProcs.killAll()
    this.procSubscriptions.clear()
    await this.mcp.closeAll()
    this.deps.lsp?.dispose()
  }

  // Runs compaction for agents sitting over the context limit while no turn
  // is in flight. Cheap threshold check first; only then spend an LLM call.
  private async maybeCompactIdle(): Promise<void> {
    const cfg = loadMeowConfig(this.deps.configPath)
    for (const agentId of this.runners.keys()) {
      if (this.running.has(agentId) || this.compacting.has(agentId)) continue
      const now = Date.now()
      const lastAttempt = this.lastCompactionAt.get(agentId) ?? 0
      if (now - lastAttempt < 60_000) continue
      const resolved = this.resolved.get(agentId)
      if (!resolved?.provider || !resolved.model) continue
      const limits = await this.limitsService.resolveLimits({
        provider: resolved.provider,
        model: resolved.model,
        baseUrl: resolved.baseUrl,
        apiKey: resolved.apiKey ?? '',
        overrides: { context: cfg.maxContextTokens, output: cfg.maxOutputTokens }
      })
      const limit = limits.context
      if (!cfg.compaction?.auto || !limit || limit <= 0) continue
      const used = this.lastUsageByAgent.get(agentId)
      if (!used) continue
      const usedTokens = used.total > 0
        ? used.total
        : used.input + used.output + (used.cacheRead ?? 0) + (used.cacheWrite ?? 0)
      const outputTokens = resolveOutputTokens({ output: limits.output ?? undefined }, limit, DEFAULT_MAX_OUTPUT_TOKENS)
      const compaction = resolveCompactionSettings(cfg.compaction ?? { auto: false, tailTurns: 2 }, limit, outputTokens)
      if (usedTokens < usableContextTokens(limit, compaction.buffer, outputTokens)) continue
      const runner = this.runners.get(agentId)
      if (!runner) continue
      if (this.running.has(agentId) || this.compacting.has(agentId)) continue
      this.compacting.add(agentId)
      this.lastCompactionAt.set(agentId, now)
      try {
        await runner.compactIdle()
      } catch {
        /* compactIdle never throws; safety net only */
      } finally {
        this.compacting.delete(agentId)
      }
    }
  }

  private async refreshModelLimits(): Promise<void> {
    if (!this.deps.catalog) return
    try {
      const providers = await this.deps.catalog.fetch()
      this.modelVariants.clear()
      this.modelImages.clear()
      for (const [providerId, p] of Object.entries(providers)) {
        for (const [model, accepts] of Object.entries(p.images ?? {})) this.modelImages.set(`${providerId}/${model}`, accepts)
        for (const model of p.models) {
          const variants = p.variants?.[model]
          if (variants && Object.keys(variants).length > 0) {
            this.modelVariants.set(`${providerId}/${model}`, variants)
          }
        }
      }
    } catch {
      /* offline: giới hạn phân giải lúc call time từ learned/live/catalog/default */
    }
  }

  private async syncTools(): Promise<void> {
    const cfg = loadMeowConfig(this.deps.configPath)
    this.cachedMcpOutputMaxTokens = cfg.mcpOutput?.maxTokens
    await this.mcp.connect(cfg.mcp ?? {}, this.deps.projectPath)
    const userTools = await loadUserTools(
      [this.deps.userToolsDir].filter((d): d is string => Boolean(d))
    )
    this.tools = new Map([
      ...this.deps.tools,
      ...(this.deps.computer?.tools() ?? []).map(t => [t.name, t] as const),
      ...userTools.map(t => [t.name, t] as const),
      ...this.mcp.getTools()
    ])
  }

  /**
   * The agent's runner, building it when needed. A mode/model change or a
   * settings reload can supersede this registration while it awaits, which
   * leaves no runner behind; try again then instead of silently dropping the
   * user's turn.
   */
  private async ensureRunner(agent: AgentConfig): Promise<SessionRunner | undefined> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const runner = this.runners.get(agent.id)
      if (runner) return runner
      if (attempt > 0 && !this.agents.has(agent.id)) return undefined
      await this.register(agent)
    }
    return this.runners.get(agent.id)
  }

  private async register(agent: AgentConfig, force = false): Promise<void> {
    const registrationVersion = (this.registrationVersion.get(agent.id) ?? 0) + 1
    this.registrationVersion.set(agent.id, registrationVersion)
    this.agents.set(agent.id, agent)
    if (agent.background !== undefined) this.backgrounds.set(agent.id, agent.background)
    if (this.runners.has(agent.id)) {
      // Rebuild with freshly synced tools (MCP/user) unless a turn is running.
      if (!force || this.running.has(agent.id)) return
      this.runners.delete(agent.id)
      this.resolved.delete(agent.id)
    }
    const cfg = loadMeowConfig(this.deps.configPath)
    const resolved = this.resolveAgentConfig(cfg, agent.name, agent.model, agent.accountId)
    this.resolved.set(agent.id, resolved)
    const limits = await this.limitsService.resolveLimits({
      provider: resolved.provider,
      model: resolved.model,
      baseUrl: resolved.baseUrl,
      apiKey: resolved.apiKey ?? '',
      overrides: { context: cfg.maxContextTokens, output: cfg.maxOutputTokens }
    })
    const contextTokens = limits.context
    const outputWire = resolveWireOutputTokens(limits.output, cfg.maxOutputTokens)
    // The reserve (compaction budget + footer) is also what is sent: capping it
    // at half the context keeps prompt + max_tokens within servers like vLLM.
    const outputReserve = resolveOutputTokens({ output: outputWire }, contextTokens, DEFAULT_MAX_OUTPUT_TOKENS)
    const skills = collectSkills(agent.cwd, this.deps.userSkillsDir, this.deps.builtinSkillsDir)
    // AGENTS.md/CLAUDE.md walking up from cwd are inlined into the system
    // prompt (opencode-style); module-level ones attach on read via loop.ts.
    const instructionFiles = loadInstructions(agent.cwd)
    const instructions = instructionsText(instructionFiles)
    const learnedKey = normalizeLearnedKey(resolved.baseUrl, resolved.model)
    const llmClient = (this.deps.createLlm ?? createLlm)(
      resolved.provider,
      resolved.apiKey ?? '',
      resolved.baseUrl,
      {
        onReducedBudget: (realLimit) => this.learnedLimits.recordMaxTokensLimit(learnedKey, realLimit),
        onRetry: ({ attempt, maxAttempts, delayMs, unbounded }) =>
          this.emit({ type: 'retry', agentId: agent.id, attempt, maxAttempts, delayMs, unbounded })
      },
      resolved.providerType,
      cfg.sampling
    )
    const acceptsImages = (): boolean => this.modelAcceptsImages(cfg, resolved.provider, resolved.model)
    const loadImage = this.deps.toolImages && ((file: string) => this.deps.toolImages!.load(file))
    const resolveSubagentModel = async (query: string): Promise<ResolvedSubagentModel> => {
      const ref = await this.resolveRequestedModel(query)
      if (
        ref.provider === resolved.provider &&
        ref.model === resolved.model &&
        (ref.accountId ?? undefined) === (agent.accountId ?? undefined)
      ) {
        return { provider: ref.provider, model: resolved.model, llm: llmClient, acceptsImages }
      }
      const subResolved = this.resolveAgentConfig(cfg, agent.name, `${ref.provider}/${ref.model}`, ref.accountId)
      if (!subResolved.apiKey) {
        throw new Error(`[meow] Model "${modelLabel(ref)}" has no API key configured.`)
      }
      const subLlm = (this.deps.createLlm ?? createLlm)(subResolved.provider, subResolved.apiKey, subResolved.baseUrl, undefined, subResolved.providerType, cfg.sampling)
      return {
        provider: subResolved.provider,
        model: subResolved.model,
        llm: subLlm,
        acceptsImages: () => this.modelAcceptsImages(cfg, subResolved.provider, subResolved.model)
      }
    }
    // Subagents spend real tokens, so their usage is billed to the session too,
    // but it must not overwrite lastUsageByAgent: that drives the parent's
    // context-overflow check and a subagent runs in a separate context.
    // The same goes for the summary call of a compaction.
    // `used` names the subagent's own model so its tokens are priced correctly.
    const reportUsage = (tokens: MessageTokens, isMainContext: boolean, used?: { provider: string; model: string }): void => {
      const price = this.priceFor(used?.provider ?? resolved.provider, used?.model ?? resolved.model)
      const sessionId = this.runSessionId(agent.id)
      const usage: UsageSummary = {
        input: tokens.input,
        output: tokens.output,
        cacheRead: tokens.cacheRead ?? 0,
        cacheWrite: tokens.cacheWrite ?? 0,
        cost: calcCost({
          input: tokens.input,
          output: tokens.output,
          cacheRead: tokens.cacheRead ?? 0,
          cacheWrite: tokens.cacheWrite ?? 0
        }, price)
      }
      if (isMainContext) this.lastUsageByAgent.set(agent.id, tokens)
      this.deps.store.addUsage(sessionId, usage)
      const sessionUsage = this.deps.store.getUsage(sessionId)
      this.emit({
        type: 'usage',
        agentId: agent.id,
        tokens,
        ...(isMainContext ? {} : { outsideContext: true as const }),
        sessionCost: sessionUsage.cost,
        // "in" counts cached tokens too, matching provider dashboards (e.g.
        // DeepSeek's prompt_tokens = cache hit + miss).
        sessionTokens: { input: sessionUsage.input + sessionUsage.cacheRead + sessionUsage.cacheWrite, output: sessionUsage.output }
      })
    }

    // Re-read on every turn (SessionRunner resolves this once per run), so an
    // edit to meow.json or .meow/hooks.json lands on the next turn without a
    // reload. Subagents get the same provider: same cwd, same merged config.
    const hooks = (): HooksExecutor => new HooksExecutor(
      mergeHooksConfig(loadMeowConfig(this.deps.configPath).hooks, loadProjectHooks(agent.cwd)),
      {
        cwd: agent.cwd,
        callMcpTool: (server, tool, input) => this.mcp.callTool(server, tool, input),
        getModel: () => ({ llm: llmClient, model: resolved.model })
      }
    )
    this.agentHooks.set(agent.id, hooks)

    const taskTool = createTaskTool({
      llm: llmClient,
      model: resolved.model,
      tools: this.tools,
      resolveModel: resolveSubagentModel,
      acceptsImages,
      loadImage,
      hooks,
      affinity: () => sessionAffinity(this.activeSessionId(agent.id)),
      maxContextTokens: contextTokens,
      maxOutputTokens: outputReserve,
      maxOutputTokensWire: outputReserve,
      compaction: cfg.compaction,
      toolOutput: cfg.toolOutput,
      truncation: this.deps.truncation,
      // The subagent inherits the parent's permission context, re-resolved on
      // every call so a mode switch or a newly saved always-allow reaches a
      // subagent already running. Absent, task.ts falls back to NO_PERMISSION.
      permission: (): ToolPermissionContext => ({
        mode: this.modes.get(agent.id) ?? 'build',
        rules: cfg.permission,
        isSavedAllow: (tool) => this.deps.savedPermissions.isAllowed(agent.cwd, tool),
        canPrompt: true
      }),
      ask: (promptId, tool, info) => this.awaitPrompt(agent.id, promptId, tool, info),
      saveAlwaysAllow: (tool) => this.deps.savedPermissions.save(agent.cwd, tool),
      onPromptRequest: (e, meta) => this.emit({
        ...e,
        agentId: agent.id,
        taskId: meta.taskId,
        subagentType: meta.subagentType
      }),
      snapshots: this.deps.snapshots,
      parentAgentId: agent.id,
      userAgentsDir: this.deps.userAgentsDir,
      customAgents: collectSubagentRoles(agent.cwd, new Set(this.tools.keys()), this.deps.userAgentsDir)
        .filter(r => r.name !== DEFAULT_SUBAGENT)
        .map(r => ({ name: r.name, description: r.description })),
      maxSteps: cfg.subagentMaxSteps,
      onUsage: (tokens, used) => reportUsage(tokens, false, used),
      onBackgroundStart: (taskId, cancel) => {
        const forAgent = this.backgroundTasks.get(agent.id) ?? new Map()
        forAgent.set(taskId, { sessionId: this.activeSessionId(agent.id), cancel })
        this.backgroundTasks.set(agent.id, forAgent)
      },
      onBackgroundResult: (taskId, text, error) => {
        // Deliver to the session that spawned the subagent, not whichever is
        // active now (the user may have switched sessions while it ran).
        const entry = this.backgroundTasks.get(agent.id)?.get(taskId)
        this.backgroundTasks.get(agent.id)?.delete(taskId)
        const sessionId = entry?.sessionId ?? this.activeSessionId(agent.id)
        this.deps.store.appendMessage(sessionId, {
          id: randomUUID(),
          role: 'assistant',
          text: error
            ? `[subagent ${taskId} failed]\n${error}`
            : `[subagent ${taskId} result]\n${text}`,
          createdAt: Date.now()
        })
        this.emit({
          type: 'subagent-event',
          agentId: agent.id,
          taskId,
          sub: 'done',
          state: error ? 'error' : 'completed',
          result: error ? undefined : text
        })
      }
    })
    const delegateTool = createDelegateSessionTool({
      createDelegation: async (input) => {
        if (!this.deps.delegation) {
          throw new Error('delegate_session: session delegation is not enabled.')
        }
        const record = await this.deps.delegation.create(input)
        this.watchDelegation({
          agentId: record.sourceAgentId, delegationId: record.id, sessionId: record.sourceSessionId,
          label: record.title ?? record.targetName
        })
        return record
      },
      runContext: () => this.activeRunCtx(agent.id)
    })
    this.taskTools.set(agent.id, taskTool)
    const runnerTools = new Map<string, ToolDefinition>([...this.tools])
    runnerTools.set('task', taskTool)
    runnerTools.set('delegate_session', delegateTool)
    if (this.deps.delegation?.get) {
      runnerTools.set('delegate_result', createDelegateResultTool({
        getDelegation: (id) => this.deps.delegation?.get?.(id)
      }))
    }
    if (this.deps.delegation?.createCli) {
      const delegateCliTool = createDelegateCliTool({
        createDelegation: (input) => {
          if (!this.deps.delegation?.createCli) {
            throw new Error('delegate_cli: CLI delegation is not enabled.')
          }
          const record = this.deps.delegation.createCli(input)
          this.watchDelegation({
            agentId: record.sourceAgentId, delegationId: record.id, sessionId: record.sourceSessionId,
            label: record.title ?? record.targetName,
            cliAgentId: record.targetAgentId
          })
          return Promise.resolve(record)
        },
        checkCli: this.deps.delegation.checkCli,
        runContext: () => this.activeRunCtx(agent.id)
      })
      runnerTools.set('delegate_cli', delegateCliTool)
    }
    runnerTools.set('revert', revertTool)
    if (cfg.lsp.enabled && this.deps.lsp) runnerTools.set('lsp', createLspTool(this.deps.lsp))
    this.runnerTools.set(agent.id, runnerTools)
    const mode = agent.mode ?? 'build'
    this.modes.set(agent.id, mode)
    const modeNote = modeNoteFor(mode)
    const memoryEnabled = cfg.agents[agent.name]?.memory !== false
    const agentMemoryDir = memoryEnabled ? memoryDir(agent.cwd) : undefined
    const isCodex = resolved.provider === 'codex' && Boolean(agent.accountId)
    const modelKey = `${resolved.provider}/${resolved.model}`
    const variantOptions = isCodex
      ? await this.deps.connections?.getCodexVariantOptions?.(agent.accountId!, resolved.model, agent.variant)
      : agent.variant ? this.modelVariants.get(modelKey)?.[agent.variant] : undefined
    if (this.registrationVersion.get(agent.id) !== registrationVersion) return
    if (isCodex && agent.variant && !variantOptions) {
      agent.variant = undefined
      this.agents.set(agent.id, agent)
      this.deps.onVariantInvalidated?.(agent.id)
    }
    if (!isCodex && agent.variant && !variantOptions) {
      agent.variant = undefined
      this.agents.set(agent.id, agent)
    }
    const runner = new SessionRunner({
      agentId: agent.id,
      turn: this.turnCounters.get(this.activeSessionId(agent.id)) ?? 1,
      model: resolved.model,
      // Rebuilt per turn so a skill added or an AGENTS.md edited mid-session
      // takes effect without a reload. `instructions`/`skills` above are still
      // used for the registration-time systemInstructionPaths set.
      system: () => buildSystemPrompt({
        baseSystemPrompt: resolved.systemPrompt,
        modeNote,
        instructionText: instructionsText(loadInstructions(agent.cwd)),
        skillsText: skillListText(collectSkills(agent.cwd, this.deps.userSkillsDir, this.deps.builtinSkillsDir)),
        memoryRules: memoryEnabled ? memoryRulesText(agent.cwd) : '',
        languageNote: languageNote(cfg.language)
      }),
      systemInstructionPaths: new Set(instructionFiles.map(f => f.path)),
      cwd: agent.cwd,
      turnContext: async () => {
        const [env, memory] = await Promise.all([
          snapshotEnvironment(agent.cwd),
          memoryEnabled
            ? loadMemoryIndex(agent.cwd)
            : Promise.resolve({ path: memoryDir(agent.cwd), lines: [] as string[], truncated: false })
        ])
        const browser = runnerTools.has('browser_start') ? this.deps.browserState?.(agent.id) ?? null : null
        const computer = runnerTools.has('computer_status') ? this.deps.computer?.state(agent.id) ?? null : null
        return turnContextSections(env, memory, browser, computer && { ...computer, images: acceptsImages() })
      },
      runContext: () => this.activeRunCtx(agent.id),
      memoryDir: agentMemoryDir,
      llm: llmClient,
      acceptsImages,
      loadImage,
      imageSaver: () => this.imageSaver(agent.id),
      tools: runnerTools,
      hooks,
      affinity: () => sessionAffinity(this.activeSessionId(agent.id)),
      decidePermission: (tool, input) => decidePermission(
        this.modes.get(agent.id) ?? 'build',
        cfg.permission,
        (t) => this.deps.savedPermissions.isAllowed(agent.cwd, t),
        tool,
        input
      ),
      isPreapproved: (tool) => isPreapproved({
        mode: this.modes.get(agent.id) ?? 'build',
        rules: cfg.permission,
        isSavedAllow: (t) => this.deps.savedPermissions.isAllowed(agent.cwd, t),
        canPrompt: true
      }, tool),
      saveAlwaysAllow: (tool) => this.deps.savedPermissions.save(agent.cwd, tool),
      ask: (promptId, tool, info) => this.awaitPrompt(agent.id, promptId, tool, info),
      pauseOnStuck: true,
      maxSteps: cfg.maxSteps,
      maxContextTokens: contextTokens,
      maxOutputTokens: outputReserve,
      maxOutputTokensWire: outputReserve,
      onContextOverflow: (promptTokens, message) => this.learnedLimits.recordContextOverflow(
        learnedKey,
        parseContextLimitFromError(message) ?? promptTokens
      ),
      compaction: cfg.compaction,
      toolOutput: cfg.toolOutput,
      truncation: this.deps.truncation,
      replaceItems: (items) => this.deps.store.replaceItems(this.runSessionId(agent.id), items),
      snapshots: this.deps.snapshots,
      // The runner's own error event (a stream/LLM failure that ended the turn)
      // goes through emitError so it is persisted like every other turn error.
      onEvent: (e) => {
        if (e.type === 'error') this.emitError(agent.id, e.message, true)
        else this.emit(e)
      },
      onArtifact: (entry) => this.deps.onArtifact?.(entry),
      getItems: () => this.deps.store.get(this.runSessionId(agent.id))?.items ?? [],
      appendMessage: (msg) => {
        this.deps.store.appendMessage(this.runSessionId(agent.id), msg)
        if (msg.role === 'assistant') this.emit({ type: 'assistant-stored', agentId: agent.id, messageId: msg.id })
      },
      appendTool: (tool) => this.deps.store.appendTool(this.runSessionId(agent.id), tool),
      setMessageContext: (messageId, context) =>
        this.deps.store.setMessageContext(this.runSessionId(agent.id), messageId, context),
      dropImages: (toolIds) => this.deps.store.markImagesDropped(this.runSessionId(agent.id), toolIds),
      backgroundProcs: this.backgroundProcs,
      monitors: this.monitors,
      pollMonitors: this.pollMonitors,
      takeSteers: () => this.takeSteers(agent.id),
      setTodos: (todos) => {
        this.deps.store.setTodos(this.runSessionId(agent.id), todos)
        this.emit({ type: 'todo-updated', agentId: agent.id, todos })
      },
      getTodos: () => this.deps.store.todos(this.runSessionId(agent.id)),
      variantOptions,
      diagnostics: cfg.lsp.enabled && this.deps.lsp
        ? (filePath, text) => this.deps.lsp!.diagnosticsText(filePath, text)
        : undefined,
      computeCost: (tokens) => calcCost({
        input: tokens.input,
        output: tokens.output,
        cacheRead: tokens.cacheRead ?? 0,
        cacheWrite: tokens.cacheWrite ?? 0
      }, this.priceFor(resolved.provider, resolved.model)),
      onUsage: (tokens, outsideContext) => reportUsage(tokens, !outsideContext)
    })
    this.runners.set(agent.id, runner)
  }

  private resolveAgentConfig(cfg: MeowConfig, agentName: string, agentModel?: string, accountId?: string): ResolvedAgentConfig {
    return resolveAgentConfig(
      cfg,
      agentName,
      this.deps.env,
      agentModel,
      this.deps.vault ? (ref: string) => this.deps.vault!.getSecret(ref) : undefined,
      { accountId, resolveEndpoint: (id) => this.deps.connections?.getChatEndpoint(id) ?? null }
    )
  }

  /** The user's setting wins over the catalog; a model nobody knows about counts as text only. */
  private modelAcceptsImages(cfg: MeowConfig, provider: string, model: string): boolean {
    // Codex accounts serve OpenAI models, which the catalog lists under `openai`.
    const catalogId = provider === 'codex' ? 'openai' : provider
    return cfg.provider[provider]?.imageModels?.[model] ?? this.modelImages.get(`${catalogId}/${model}`) ?? false
  }

  private priceFor(provider: string, model: string): ModelPrice | undefined {
    const p = this.deps.prices?.[`${provider}/${model}`]
    if (!p) return undefined
    return { input: p.input ?? 0, output: p.output ?? 0, cacheRead: p.cacheRead, cacheWrite: p.cacheWrite }
  }

  /** The same "input needed" notification a pending prompt raises; also used by browser handoff. */
  notifyInputNeeded(agentId: string, reason?: string): void {
    if (this.deps.notifications?.needsInput === false) return
    const name = this.agents.get(agentId)?.name ?? agentId
    this.deps.notify?.notify({
      title: t('[meow] Input needed'),
      body: reason ? t('{name} needs you: {reason}', { name, reason }) : t('{name} is waiting...', { name }),
      agentId,
      kind: 'input',
      onActivate: () => this.deps.onActivateAgent?.(agentId)
    })
  }

  private awaitPrompt(agentId: string, promptId: string, tool: string | undefined, info: PendingPromptInfo): Promise<PromptResponse | null> {
    return new Promise(resolve => {
      this.pendingPrompts.set(promptId, { agentId, tool, info, resolve })
      this.deps.onPromptStateChange?.(agentId, true)
      if (this.controllers.get(agentId)?.signal.aborted) this.settlePrompt(promptId, null)
      this.notifyInputNeeded(agentId)
    })
  }

  private resolvePendingFor(agentId: string, resp: PromptResponse | null): void {
    for (const [id, entry] of [...this.pendingPrompts]) {
      if (entry.agentId === agentId) this.settlePrompt(id, resp)
    }
  }

  private nextTurnFor(sessionId: string): number {
    const next = (this.turnCounters.get(sessionId) ?? 0) + 1
    this.turnCounters.set(sessionId, next)
    return next
  }

  private nextTurn(agentId: string): number {
    return this.nextTurnFor(this.activeSessionId(agentId))
  }

  /**
   * Persists a failed turn's error to the transcript (so the feed keeps its
   * error card + Retry button across a reload) and emits the event carrying
   * the stored id. The single choke point for every error that ends a turn.
   */
  private emitError(agentId: string, message: string, retryable: boolean): void {
    const error: ChatErrorItem = { id: randomUUID(), message, createdAt: Date.now(), retryable }
    this.deps.store.appendError(this.runSessionId(agentId), error)
    this.emit({ type: 'error', agentId, message, errorId: error.id, retryable })
  }

  private emit(e: ChatEvent): void {
    this.onEvent(e)
  }

  /**
   * Mirrors the live background tasks of a session into the history store, then
   * tells the UI to refresh. Called whenever a shell or watch starts, ends or is
   * cancelled, so a row is already stored before the process is gone.
   */
  private onTasksChanged(agentId: string): void {
    this.syncTaskHistory(agentId)
    this.deps.onMonitorsChanged?.(agentId)
  }

  private syncTaskHistory(agentId: string): void {
    const store = this.deps.taskHistory
    if (!store) return
    const projectPath = this.agents.get(agentId)?.cwd ?? this.deps.projectPath ?? ''
    for (const shell of this.backgroundProcs.list(agentId)) {
      store.upsert({
        agentId,
        id: shell.id,
        kind: 'shell',
        projectPath,
        label: `bash · ${shell.command}`,
        status: shell.status,
        startedAt: shell.startedAt,
        ...(shell.endedAt !== undefined ? { endedAt: shell.endedAt } : {}),
        detail: { command: shell.command, cwd: shell.cwd, exitCode: shell.exitCode }
      })
    }
    for (const monitor of [...this.monitors.snapshot(agentId), ...this.pollMonitors.snapshot(agentId)]) {
      store.upsert({
        agentId,
        id: monitor.id,
        kind: 'monitor',
        projectPath,
        label: monitor.label,
        status: monitor.status,
        startedAt: monitor.startedAt,
        ...(monitor.resolvedAt !== undefined ? { endedAt: monitor.resolvedAt } : {}),
        detail: {
          monitorKind: monitor.kind,
          targetId: monitor.targetId,
          until: monitor.until,
          ...(monitor.reason !== undefined ? { reason: monitor.reason } : {}),
          ...(monitor.detail !== undefined ? { result: monitor.detail } : {}),
          ...(monitor.cliAgentId !== undefined ? { cliAgentId: monitor.cliAgentId } : {})
        }
      })
    }
  }

  /** The session's stored background tasks (shells and watches), oldest first. */
  listTasksHistory(agentId: string): TaskHistoryRow[] {
    return this.deps.taskHistory?.list(agentId) ?? []
  }

  purgeStaleTaskHistory(): void {
    this.deps.taskHistory?.purgeOlderThan(Date.now() - 30 * 86_400_000)
  }

  private subagentKey(agentId: string, taskId: string): string {
    return `${agentId}\0${taskId}`
  }

  /**
   * Folds one sub-agent event into the task's stored record. Structural events
   * (start, a tool call, a steer, the end) write immediately; streamed deltas
   * are coalesced to one write per second, so a long answer does not turn into
   * one database write per token.
   */
  private recordSubagentEvent(e: SubagentEvent): void {
    const store = this.deps.subagents
    if (!store) return
    const key = this.subagentKey(e.agentId, e.taskId)
    const projectPath = this.agents.get(e.agentId)?.cwd
    const at = Date.now()
    // A resumed run (a follow-up from the pane) starts from the stored record,
    // so the earlier turns of the same sub-agent stay in the feed.
    const base = this.subagentRecords.get(key)
      ?? (e.sub === 'start' ? store.get(e.agentId, e.taskId) : undefined)
      ?? {
        taskId: e.taskId,
        agentId: e.agentId,
        ...(projectPath ? { projectPath } : {}),
        state: 'running' as const,
        startedAt: at,
        tools: []
      }
    const next = foldSubagentEvent(base, e, at)
    next.agentId = e.agentId
    if (projectPath) next.projectPath = projectPath
    this.subagentRecords.set(key, next)
    this.trimSubagentRecords()
    if (e.sub !== 'delta') {
      this.flushSubagentRecord(key, e.agentId, next)
      return
    }
    if (this.subagentWrites.has(key)) return
    const timer = setTimeout(() => {
      this.subagentWrites.delete(key)
      const record = this.subagentRecords.get(key)
      if (record) this.flushSubagentRecord(key, e.agentId, record)
    }, 1000)
    timer.unref?.()
    this.subagentWrites.set(key, timer)
  }

  private flushSubagentRecord(key: string, agentId: string, record: SubagentOverlayItem): void {
    const timer = this.subagentWrites.get(key)
    if (timer) {
      clearTimeout(timer)
      this.subagentWrites.delete(key)
    }
    this.deps.subagents?.save(agentId, record, this.agents.get(agentId)?.cwd)
  }

  /** Bounds memory: finished records go first, oldest first. */
  private trimSubagentRecords(): void {
    const MAX = 60
    if (this.subagentRecords.size <= MAX) return
    for (const [key, record] of this.subagentRecords) {
      if (this.subagentRecords.size <= MAX) break
      if (record.state === 'running') continue
      this.subagentRecords.delete(key)
    }
  }

  /** Writes the coalesced deltas of one session (its turn ended or was stopped). */
  private flushPendingSubagentWrites(agentId: string): void {
    for (const [key, timer] of this.subagentWrites) {
      const record = this.subagentRecords.get(key)
      if (!record || record.agentId !== agentId) continue
      clearTimeout(timer)
      this.subagentWrites.delete(key)
      this.deps.subagents?.save(agentId, record, this.agents.get(agentId)?.cwd)
    }
  }

  /** Persists every pending write (shutdown, agent removal). */
  private flushSubagentRecords(agentId?: string): void {
    for (const [key, record] of this.subagentRecords) {
      if (agentId && record.agentId !== agentId) continue
      this.flushSubagentRecord(key, record.agentId ?? '', record)
      if (agentId) this.subagentRecords.delete(key)
    }
  }

  /** Startup housekeeping: drop sub-agent history past the retention window. */
  purgeStaleSubagents(): void {
    this.deps.subagents?.purgeOlderThan(Date.now() - 30 * 86_400_000)
  }

  /** Sub-agent list rows of one session, newest last (persisted history). */
  listSubagents(agentId: string): SubagentMeta[] {
    return this.deps.subagents?.list(agentId) ?? []
  }

  /** One stored sub-agent feed, for a pane opened on a finished task. */
  getSubagent(agentId: string, taskId: string): SubagentOverlayItem | undefined {
    return this.subagentRecords.get(this.subagentKey(agentId, taskId)) ?? this.deps.subagents?.get(agentId, taskId)
  }
}
