import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { AgentSettings, AppLanguage, CompactionSettings, ComputerSettings, MeowSettings, ModelRef, NotificationsSettings, PermissionRule } from '../../shared/types'
import type { McpServerConfig } from './mcp/manager'
import { normalizeHooks } from './hooks'
import type { HooksConfig } from './hooks'
import type { SamplingOverrides, SamplingParams } from './sampling'

export type { PermissionRule }
export type { McpServerConfig }

export interface MeowProviderConfig {
  apiKeyEnv?: string
  apiKey?: string
  /** Reference into the encrypted vault (safeStorage) — preferred over apiKey. */
  keyRef?: string
  baseUrl?: string
  models: string[]
  /** Provider type for API compatibility (e.g. 'deepseek', 'openai'). */
  providerType?: string
  /** Per-model override of the catalog's image support. */
  imageModels?: Record<string, boolean>
}

export interface MeowAgentConfig {
  provider?: string
  model?: string
  accountId?: string
  systemPrompt: string
  /** false disables the per-project memory system (default: enabled). */
  memory?: boolean
}

export type MeowCompactionConfig = CompactionSettings

export interface ToolOutputConfig {
  maxBytes: number
  maxLines: number
}

export interface LspConfig {
  enabled: boolean
  diagnosticsTimeoutMs: number
}

export type NotificationsConfig = NotificationsSettings

export interface MeowConfig {
  provider: Record<string, MeowProviderConfig>
  model: string
  agents: Record<string, MeowAgentConfig>
  permission: Record<string, PermissionRule>
  mcp: Record<string, McpServerConfig>
  maxContextTokens?: number
  maxOutputTokens?: number
  maxSteps: number
  subagentMaxSteps: number
  compaction: MeowCompactionConfig
  toolOutput: ToolOutputConfig
  mcpOutput?: { maxTokens?: number }
  lsp: LspConfig
  notifications?: NotificationsConfig
  lastUsedModel?: ModelRef
  hooks?: HooksConfig
  /** Per-model sampling overrides, keyed by model-id pattern (see agent/sampling.ts). */
  sampling?: SamplingOverrides
  terminal?: { shell?: string; args?: string[] }
  browser?: { backend?: 'builtin' | 'chrome'; siteApproval?: 'ask' | 'off' }
  computer?: ComputerSettings
  /** Interface + agent reply language; unset = English. */
  language?: AppLanguage
}

export interface BrowserConfig {
  backend: 'builtin' | 'chrome'
  siteApproval: 'ask' | 'off'
}

export interface ResolvedAgentConfig {
  provider: string
  model: string
  apiKey: string | null
  baseUrl?: string
  providerType?: string
  systemPrompt: string
}

export interface AccountEndpointResolver {
  getChatEndpoint(accountId: string): { baseUrl: string; apiKey: string } | null
}

// Fallback only when the model is absent from the models.dev catalog; most
// uncatalogued OpenAI-compatible models cap at 128k, so assuming 200k would
// delay compaction past the real limit.
export const DEFAULT_MAX_CONTEXT_TOKENS = 128000
// 0 = no step cap, like Claude Code and Codex: runaway loops are caught by the
// response guard and the tool-loop detector (done('stuck')), so a fixed count
// would only cut legitimate long runs short. A positive value is an opt-in cap.
export const DEFAULT_MAX_STEPS = 0
export const DEFAULT_SUBAGENT_MAX_STEPS = 0
// Budgets that older builds wrote into meow.json as defaults; migrateUnlimitedSteps
// treats them as "never chosen" and turns them into 0.
const LEGACY_MAX_STEPS = 100
const LEGACY_SUBAGENT_MAX_STEPS = 30
// Reserved from the context budget and sent as the provider's output cap.
// Fallback for models whose limit is unknown from the catalog: kept well
// under the 64k some models allow, a coding answer never needs that much.
export const DEFAULT_MAX_OUTPUT_TOKENS = 32000
// Ceiling on the per-answer output budget even when the catalog claims more
// (e.g. deepseek-v4-flash:0731 lists 1M output): reserving that much from the
// context budget would push the auto-compact threshold to zero.
export const MAX_OUTPUT_HARD_CAP = 131072

/**
 * Effective per-answer output budget. A model with a catalog limit uses it
 * (capped so a huge claim can't starve the context budget); unknown models
 * fall back to the user setting. Never reserves more than half the context
 * window so compaction always keeps room to work.
 */
export function resolveOutputTokens(
  modelLimit: { output?: number } | undefined,
  contextLimit: number | null | undefined,
  fallback: number
): number {
  const base = modelLimit?.output ?? fallback
  if (!contextLimit || contextLimit <= 0) return Math.min(base, MAX_OUTPUT_HARD_CAP)
  return Math.min(base, MAX_OUTPUT_HARD_CAP, Math.floor(contextLimit / 2))
}

// Sent as max_tokens on every request. Without a bound, a model that falls into
// a repetition loop keeps generating until the context window is full.
export const DEFAULT_OUTPUT_WIRE_CAP = 32000

export function resolveWireOutputTokens(limitOutput: number | null | undefined, override?: number): number {
  if (override !== undefined) return override
  return Math.min(limitOutput ?? DEFAULT_OUTPUT_WIRE_CAP, DEFAULT_OUTPUT_WIRE_CAP)
}
export const DEFAULT_COMPACTION: MeowCompactionConfig = {
  auto: true,
  tailTurns: 2
}
export const DEFAULT_TOOL_OUTPUT: ToolOutputConfig = {
  maxBytes: 51200,
  maxLines: 2000
}
/** Default cap for MCP tool output entering context when mcpOutput.maxTokens is unset. */
export const DEFAULT_MCP_OUTPUT_TOKENS = 25000
export const DEFAULT_LSP: LspConfig = {
  enabled: true,
  diagnosticsTimeoutMs: 3000
}
export const DEFAULT_NOTIFICATIONS: NotificationsConfig = {
  needsInput: true,
  onDone: true
}
export const DEFAULT_BROWSER_CONFIG: BrowserConfig = {
  backend: 'builtin',
  siteApproval: 'ask'
}
export const DEFAULT_COMPUTER_CONFIG: ComputerSettings = {
  enabled: false,
  deniedApps: [],
  showPointer: true,
  mode: 'full',
  hideOtherApps: true
}
export const DEFAULT_LANGUAGE: AppLanguage = 'en'

export const DEFAULT_MEOW_CONFIG: MeowConfig = {
  provider: {},
  model: '',
  agents: {
    meow: {
      systemPrompt: 'You are Meow, a coding agent running inside the Meow Coding desktop app. ' +
        'You help the user build and maintain their codebase. You have access to tools like ' +
        'bash, read, write, edit, glob, grep, apply-patch and todowrite. Read files before ' +
        'editing them, run tests after changes, and keep answers concise. Whenever you need ' +
        'input or a decision from the user, use the question tool to show an interactive form ' +
        'instead of writing questions as plain text. For commands that do not finish quickly ' +
        '(dev servers, watchers, long builds), run them with bash run_in_background and read output ' +
        'with bash_output; use monitor to wait for a condition instead of polling.'
    }
  },
  permission: {
    read: 'allow',
    write: 'allow',
    edit: 'allow',
    glob: 'allow',
    grep: 'allow',
    'apply-patch': 'allow',
    todowrite: 'allow',
    task: 'allow',
    'delegate_session': 'allow',
    'delegate_result': 'allow',
    'delegate_cli': 'allow',
    revert: 'allow',
    skill: 'allow',
    bash: 'ask',
    monitor: 'allow',
    office: 'ask',
    question: 'allow',
    'browser_*': 'allow',
    // Every app needs the user's approval on a card of its own.
    'computer_*': 'allow'
  },
  mcp: {},
  maxSteps: DEFAULT_MAX_STEPS,
  subagentMaxSteps: DEFAULT_SUBAGENT_MAX_STEPS,
  compaction: DEFAULT_COMPACTION,
  toolOutput: DEFAULT_TOOL_OUTPUT,
  lsp: DEFAULT_LSP,
  notifications: DEFAULT_NOTIFICATIONS
}

type RawProvider = Partial<MeowProviderConfig> & Record<string, unknown>

/**
 * ollama-cloud serves the OpenAI-compatible API under /v1. Ollama's docs list
 * https://ollama.com/api as the cloud base URL, but that is the native REST API
 * (/api/chat, /api/generate) which has no /chat/completions endpoint — requests
 * to /api/chat/completions 404. Meow connects via the OpenAI-compatible SDK, so
 * the base URL is normalized to /v1.
 */
export const OLLAMA_CLOUD_BASE_URL = 'https://ollama.com/v1'

function normalizeImageModels(raw: unknown): Record<string, boolean> | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const entries = Object.entries(raw).filter((e): e is [string, boolean] => typeof e[1] === 'boolean')
  return entries.length > 0 ? Object.fromEntries(entries) : undefined
}

function normalizeProvider(raw: RawProvider): MeowProviderConfig {
  const models = Array.isArray(raw.models)
    ? (raw.models as string[]).filter(m => typeof m === 'string' && m.trim() !== '')
    : typeof raw.model === 'string' && raw.model
      ? [raw.model]
      : []
  return {
    apiKeyEnv: raw.apiKeyEnv,
    apiKey: raw.apiKey,
    keyRef: raw.keyRef,
    baseUrl: raw.baseUrl,
    models,
    // Must be preserved: the runtime uses it to pick provider-specific LLM
    // handling (e.g. DeepSeek reasoning_content echo) and the settings UI
    // shows it in the provider edit modal.
    providerType: typeof raw.providerType === 'string' ? raw.providerType : undefined,
    imageModels: normalizeImageModels(raw.imageModels)
  }
}

function normalizeAgents(raw: Record<string, unknown> | undefined): Record<string, MeowAgentConfig> {
  const base = DEFAULT_MEOW_CONFIG.agents
  if (!raw) return { ...base }
  const out: Record<string, MeowAgentConfig> = {}
  for (const [name, value] of Object.entries(raw)) {
    if (typeof value !== 'object' || value === null) continue
    const v = value as Partial<MeowAgentConfig> & Record<string, unknown>
    const legacyModel = typeof v.model === 'string' ? v.model : undefined
    const isProviderRef = legacyModel !== undefined && !legacyModel.includes('/')
    out[name] = {
      provider: typeof v.provider === 'string' ? v.provider : (isProviderRef ? legacyModel : undefined),
      model: typeof v.model === 'string' && !isProviderRef ? v.model : undefined,
      accountId: typeof v.accountId === 'string' ? v.accountId : undefined,
      systemPrompt: typeof v.systemPrompt === 'string' ? v.systemPrompt : (base[name]?.systemPrompt ?? base.meow.systemPrompt),
      memory: v.memory === false ? false : undefined
    }
  }
  return { ...base, ...out }
}

export function normalizeCompaction(raw: Partial<MeowCompactionConfig> | undefined): MeowCompactionConfig {
  return {
    auto: raw?.auto ?? DEFAULT_COMPACTION.auto,
    buffer: raw?.buffer,
    keepTokens: raw?.keepTokens,
    tailTurns: raw?.tailTurns ?? DEFAULT_COMPACTION.tailTurns,
    toolOutputMaxChars: raw?.toolOutputMaxChars
  }
}

function normalizeToolOutput(raw: Partial<ToolOutputConfig> | undefined): ToolOutputConfig {
  return {
    maxBytes: raw?.maxBytes ?? DEFAULT_TOOL_OUTPUT.maxBytes,
    maxLines: raw?.maxLines ?? DEFAULT_TOOL_OUTPUT.maxLines
  }
}

function normalizeMcpOutput(raw: { maxTokens?: number } | undefined): { maxTokens?: number } | undefined {
  if (!raw) return undefined
  const maxTokens = typeof raw.maxTokens === 'number' && Number.isFinite(raw.maxTokens) && raw.maxTokens > 0
    ? raw.maxTokens
    : undefined
  return maxTokens === undefined ? undefined : { maxTokens }
}


function normalizeSampling(raw: unknown): SamplingOverrides | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out: SamplingOverrides = {}
  for (const [pattern, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const source = value as Record<string, unknown>
    const params: SamplingParams = {}
    for (const key of ['temperature', 'topP', 'frequencyPenalty', 'presencePenalty'] as const) {
      const n = source[key]
      if (typeof n === 'number' && Number.isFinite(n)) params[key] = n
    }
    if (Object.keys(params).length > 0) out[pattern] = params
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function normalizeTerminal(raw: unknown): { shell?: string; args?: string[] } | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const source = raw as Record<string, unknown>
  const shell = typeof source.shell === 'string' ? source.shell : undefined
  const args =
    Array.isArray(source.args) && source.args.every((a) => typeof a === 'string')
      ? (source.args as string[])
      : undefined
  if (shell === undefined && args === undefined) return undefined
  return {
    ...(shell !== undefined ? { shell } : {}),
    ...(args !== undefined ? { args } : {})
  }
}

function normalizeLsp(raw: Partial<LspConfig> | undefined): LspConfig {
  return {
    enabled: raw?.enabled ?? DEFAULT_LSP.enabled,
    diagnosticsTimeoutMs: raw?.diagnosticsTimeoutMs ?? DEFAULT_LSP.diagnosticsTimeoutMs
  }
}

function normalizeNotifications(raw: Partial<NotificationsConfig> | undefined): NotificationsConfig {
  return {
    needsInput: raw?.needsInput ?? DEFAULT_NOTIFICATIONS.needsInput,
    onDone: raw?.onDone ?? DEFAULT_NOTIFICATIONS.onDone
  }
}

export function normalizeComputer(raw: { enabled?: unknown; deniedApps?: unknown; showPointer?: unknown; mode?: unknown; hideOtherApps?: unknown } | undefined): ComputerSettings {
  const denied = Array.isArray(raw?.deniedApps) ? raw.deniedApps.filter((id): id is string => typeof id === 'string' && id !== '') : []
  return {
    enabled: raw?.enabled === true,
    deniedApps: [...new Set(denied.map(id => id.toLowerCase()))],
    showPointer: raw?.showPointer !== false,
    mode: raw?.mode === 'background' ? 'background' : 'full',
    hideOtherApps: raw?.hideOtherApps !== false
  }
}

/** What applies on this computer: the helper exists for Windows only. */
export function activeComputerSettings(cfg: MeowConfig, platform: NodeJS.Platform = process.platform): ComputerSettings {
  const settings = normalizeComputer(cfg.computer)
  return { ...settings, enabled: settings.enabled && platform === 'win32' }
}

export function normalizeBrowser(raw: { backend?: unknown; siteApproval?: unknown } | undefined): BrowserConfig {
  const backend = raw?.backend === 'builtin' || raw?.backend === 'chrome'
    ? raw.backend
    : DEFAULT_BROWSER_CONFIG.backend
  const siteApproval = raw?.siteApproval === 'ask' || raw?.siteApproval === 'off'
    ? raw.siteApproval
    : DEFAULT_BROWSER_CONFIG.siteApproval
  return { backend, siteApproval }
}

export function normalizeLanguage(raw: unknown): AppLanguage {
  return raw === 'vi' || raw === 'en' ? raw : DEFAULT_LANGUAGE
}

function normalizeMcp(raw: Record<string, McpServerConfig> | undefined): Record<string, McpServerConfig> {
  const out: Record<string, McpServerConfig> = {}
  for (const [name, cfg] of Object.entries(raw ?? {})) {
    const next: McpServerConfig = { ...cfg }
    if (next.command) {
      const parts = next.command.trim().split(/\s+/).filter(Boolean)
      if (parts.length > 1 && (!next.args || next.args.length === 0)) {
        next.command = parts[0]
        next.args = parts.slice(1)
      }
    }
    if (next.headers && typeof next.headers === 'object') {
      const cleanHeaders: Record<string, string> = {}
      for (const [k, v] of Object.entries(next.headers)) {
        const key = k.trim()
        const val = typeof v === 'string' ? v.trim() : ''
        if (key && val) cleanHeaders[key] = val
      }
      if (Object.keys(cleanHeaders).length > 0) {
        next.headers = cleanHeaders
      } else {
        delete next.headers
      }
    }
    if (next.transportType && ['auto', 'sse', 'streamable-http'].includes(next.transportType)) {
      // valid transportType preserved
    } else {
      delete next.transportType
    }
    out[name] = next
  }
  return out
}

function mergeDefaults(raw: Partial<MeowConfig>): MeowConfig {
  const providers: Record<string, MeowProviderConfig> = {}
  for (const [id, p] of Object.entries(raw.provider ?? {})) {
    const normalized = normalizeProvider(p as RawProvider)
    // Normalize on read so hand-edited meow.json (or a baseUrl saved before
    // this rule existed) can't 404 on /api/chat/completions. Self-hosted
    // Ollama under a different host is preserved.
    if (id === 'ollama-cloud' && (!normalized.baseUrl || /ollama\.com/.test(normalized.baseUrl))) {
      normalized.baseUrl = OLLAMA_CLOUD_BASE_URL
    }
    providers[id] = normalized
  }
  return {
    provider: providers,
    model: raw.model ?? DEFAULT_MEOW_CONFIG.model,
    agents: normalizeAgents(raw.agents),
    permission: { ...DEFAULT_MEOW_CONFIG.permission, ...(raw.permission ?? {}) },
    mcp: normalizeMcp(raw.mcp),
    maxContextTokens: raw.maxContextTokens,
    maxOutputTokens: raw.maxOutputTokens,
    maxSteps: normalizeSteps(raw.maxSteps, DEFAULT_MAX_STEPS),
    subagentMaxSteps: normalizeSteps(raw.subagentMaxSteps, DEFAULT_SUBAGENT_MAX_STEPS),
    compaction: normalizeCompaction(raw.compaction),
    toolOutput: normalizeToolOutput(raw.toolOutput),
    mcpOutput: normalizeMcpOutput(raw.mcpOutput),
    lsp: normalizeLsp(raw.lsp),
    notifications: normalizeNotifications(raw.notifications),
    lastUsedModel: raw.lastUsedModel,
    hooks: normalizeHooks(raw.hooks),
    sampling: normalizeSampling(raw.sampling),
    terminal: normalizeTerminal(raw.terminal),
    browser: normalizeBrowser(raw.browser),
    computer: normalizeComputer(raw.computer),
    language: normalizeLanguage(raw.language)
  }
}

function normalizeSteps(value: unknown, fallback: number): number {
  if (value === undefined) return fallback
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

export function migrateUnlimitedSteps(filePath: string): void {
  if (!existsSync(filePath)) return
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf-8'))
  } catch {
    return
  }
  if (typeof parsed !== 'object' || parsed === null) return
  let changed = false
  if (parsed.maxSteps === LEGACY_MAX_STEPS) { parsed.maxSteps = 0; changed = true }
  if (parsed.subagentMaxSteps === LEGACY_SUBAGENT_MAX_STEPS) { parsed.subagentMaxSteps = 0; changed = true }
  if (changed) writeFileSync(filePath, JSON.stringify(parsed, null, 2))
}

export function loadMeowConfig(filePath: string): MeowConfig {
  if (!existsSync(filePath)) return mergeDefaults({})
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8'))
    if (typeof parsed !== 'object' || parsed === null) return mergeDefaults({})
    return mergeDefaults(parsed as Partial<MeowConfig>)
  } catch {
    return mergeDefaults({})
  }
}

export function resolveApiKey(
  provider: MeowProviderConfig,
  env: NodeJS.ProcessEnv = process.env,
  getSecret?: (ref: string) => string | null
): string | null {
  if (provider.apiKey) return provider.apiKey
  if (provider.keyRef && getSecret) {
    const secret = getSecret(provider.keyRef)
    if (secret) return secret
  }
  if (provider.apiKeyEnv) return env[provider.apiKeyEnv] ?? null
  return null
}

export function resolveAgentConfig(
  cfg: MeowConfig,
  agentName: string,
  env: NodeJS.ProcessEnv = process.env,
  agentModel?: string,
  getSecret?: (ref: string) => string | null,
  opts?: { accountId?: string; resolveEndpoint?: AccountEndpointResolver['getChatEndpoint'] }
): ResolvedAgentConfig {
  const agent = cfg.agents[agentName] ?? cfg.agents.meow
  let providerName = agent.provider ?? cfg.model
  let modelName: string | undefined
  if (agentModel) {
    const slash = agentModel.indexOf('/')
    if (slash > 0) {
      providerName = agentModel.slice(0, slash)
      modelName = agentModel.slice(slash + 1)
    } else {
      providerName = agentModel
    }
  } else if (agent.model) {
    const slash = agent.model.indexOf('/')
    if (slash > 0) {
      providerName = agent.model.slice(0, slash)
      modelName = agent.model.slice(slash + 1)
    } else {
      providerName = agent.model
    }
  }
  // Account-scoped providers (Codex OAuth) route through the connection
  // subsystem: the api key is the local proxy credential, the base URL is the
  // account-scoped loopback proxy. This branch runs before the meow.json
  // provider lookup so a connected account works even when no `codex` provider
  // entry exists in the config.
  if (providerName === 'codex' && opts?.accountId) {
    const endpoint = opts.resolveEndpoint?.(opts.accountId) ?? null
    if (endpoint) {
      return { provider: providerName, model: modelName ?? '', apiKey: endpoint.apiKey, baseUrl: endpoint.baseUrl, systemPrompt: agent.systemPrompt }
    }
    return { provider: providerName, model: modelName ?? '', apiKey: null, systemPrompt: agent.systemPrompt }
  }
  const provider = cfg.provider[providerName]
  if (!provider) {
    return { provider: '', model: '', apiKey: null, systemPrompt: agent.systemPrompt }
  }
  const model = modelName && provider.models.includes(modelName) ? modelName : (provider.models[0] ?? '')
  return {
    provider: providerName,
    model,
    apiKey: resolveApiKey(provider, env, getSecret),
    baseUrl: provider.baseUrl,
    providerType: provider.providerType,
    systemPrompt: agent.systemPrompt
  }
}

export function configToSettings(cfg: MeowConfig): MeowSettings {
  return {
    providers: Object.entries(cfg.provider).map(([id, p]) => ({
      id,
      apiKey: p.apiKey ?? '',
      keyRef: p.keyRef,
      baseUrl: p.baseUrl,
      models: p.models,
      providerType: p.providerType,
      imageModels: p.imageModels
    })),
    defaultProvider: cfg.model,
    agents: Object.entries(cfg.agents).map(([name, a]) => ({
      name,
      systemPrompt: a.systemPrompt,
      provider: a.provider,
      model: a.model,
      ...(a.accountId ? { accountId: a.accountId } : {}),
      ...(a.memory === false ? { memory: false } : {})
    })),
    permission: cfg.permission,
    mcp: cfg.mcp,
    maxContextTokens: cfg.maxContextTokens,
    maxOutputTokens: cfg.maxOutputTokens,
    maxSteps: cfg.maxSteps,
    compaction: cfg.compaction,
    toolOutput: cfg.toolOutput,
    mcpOutput: cfg.mcpOutput,
    lsp: cfg.lsp,
    notifications: cfg.notifications ? normalizeNotifications(cfg.notifications) : DEFAULT_NOTIFICATIONS,
    ...(cfg.lastUsedModel ? { lastUsedModel: cfg.lastUsedModel } : {}),
    browser: normalizeBrowser(cfg.browser),
    computer: normalizeComputer(cfg.computer),
    language: normalizeLanguage(cfg.language)
  }
}

export function settingsToConfig(settings: MeowSettings, base: MeowConfig = DEFAULT_MEOW_CONFIG): MeowConfig {
  const providers: Record<string, MeowProviderConfig> = {}
  for (const p of settings.providers) {
    const models = (p.models ?? []).filter(m => typeof m === 'string' && m.trim() !== '')
    if (!p.id.trim()) continue
    providers[p.id.trim()] = {
      apiKey: p.apiKey || undefined,
      keyRef: p.keyRef || undefined,
      baseUrl: p.baseUrl || undefined,
      models,
      providerType: p.providerType || undefined,
      imageModels: normalizeImageModels(p.imageModels),
      apiKeyEnv: p.apiKey || p.keyRef ? undefined : `${p.id.trim().toUpperCase()}_API_KEY`
    }
  }
  const defaultProvider = providers[settings.defaultProvider] ? settings.defaultProvider : (Object.keys(providers)[0] ?? '')
  const agents: Record<string, MeowAgentConfig> = {}
  for (const a of settings.agents ?? []) {
    if (!a.name.trim()) continue
    agents[a.name.trim()] = {
      provider: a.provider,
      model: a.model,
      accountId: a.accountId,
      systemPrompt: a.systemPrompt,
      memory: a.memory === false ? false : undefined
    }
  }
  return {
    provider: providers,
    model: defaultProvider,
    agents: Object.keys(agents).length > 0 ? agents : (base.agents ?? DEFAULT_MEOW_CONFIG.agents),
    permission: settings.permission
      ? { ...DEFAULT_MEOW_CONFIG.permission, ...settings.permission }
      : (base.permission ?? DEFAULT_MEOW_CONFIG.permission),
    mcp: normalizeMcp(settings.mcp ?? base.mcp ?? {}),
    maxContextTokens: settings.maxContextTokens ?? base.maxContextTokens,
    maxOutputTokens: settings.maxOutputTokens ?? base.maxOutputTokens,
    maxSteps: settings.maxSteps ?? base.maxSteps ?? DEFAULT_MAX_STEPS,
    subagentMaxSteps: base.subagentMaxSteps ?? DEFAULT_SUBAGENT_MAX_STEPS,
    compaction: settings.compaction ? normalizeCompaction(settings.compaction) : normalizeCompaction(base.compaction),
    toolOutput: settings.toolOutput ? normalizeToolOutput(settings.toolOutput) : normalizeToolOutput(base.toolOutput),
    mcpOutput: normalizeMcpOutput(settings.mcpOutput ?? base.mcpOutput),
    lsp: settings.lsp ? normalizeLsp(settings.lsp) : normalizeLsp(base.lsp),
    notifications: settings.notifications
      ? normalizeNotifications(settings.notifications)
      : normalizeNotifications(base.notifications),
    // Hooks are edited in meow.json / .meow/hooks.json, never in the settings
    // UI, so they must survive a settings save instead of being written away.
    hooks: normalizeHooks(base.hooks),
    // Like hooks, sampling is edited in meow.json only and must survive a settings save.
    sampling: normalizeSampling(base.sampling),
    terminal: normalizeTerminal(base.terminal),
    // settingsToConfig drops every key it does not list, so a settings save must
    // carry the browser choice through or it would erase it.
    browser: normalizeBrowser(settings.browser ?? base.browser),
    computer: normalizeComputer(settings.computer ?? base.computer),
    // Same rule as browser: settingsToConfig drops unlisted keys, so the language
    // choice must be carried through or a settings save would reset it to English.
    language: normalizeLanguage(settings.language ?? base.language),
    ...(settings.lastUsedModel ?? base.lastUsedModel
      ? { lastUsedModel: settings.lastUsedModel ?? base.lastUsedModel }
      : {})
  }
}

export function writeMeowConfig(filePath: string, cfg: MeowConfig): void {
  mkdirSync(path.dirname(filePath), { recursive: true })
  writeFileSync(filePath, JSON.stringify(cfg, null, 2))
}
