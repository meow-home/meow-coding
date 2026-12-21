import type {
  BridgeToExtension, BrowserOverlayLabels, BrowserOverlayState, BrowserOverlayTarget, ExtensionToBridge
} from '../../src/shared/browser-types'
import { createDebugSession } from './debug-session'
import { readInteractiveTree } from '../shared/browser-ax-snapshot'
import { evaluateParams, formatEvaluateResult } from '../shared/browser-evaluate'
import { MAX_MEOW_TABS, claimedTabIds, findSameUrlTab, pickReusableTab } from './tab-policy'

const DEFAULT_PORT = 3927
const STORAGE_KEY = 'meowBridge'
const HEARTBEAT_MS = 20_000
const ALARM_NAME = 'meow-bridge-keepalive'

const GROUP_TITLE = 'Meow'
const GROUP_COLOR = 'blue' as chrome.tabGroups.ColorEnum

/** Same lease length as the built-in browser's control shield. */
const CONTROL_LEASE_MS = 15_000
const PAUSED_ERROR = 'the user paused Meow on this tab — click Resume in Chrome, then retry'

const DEFAULT_OVERLAY_LABELS: BrowserOverlayLabels = {
  controlling: 'Meow is controlling this tab',
  approval: 'Waiting for your approval in chat',
  stop: 'Stop',
  paused: 'Meow stopped controlling this tab',
  resume: 'Resume'
}

interface StoredState {
  port?: number
  connected?: boolean
}

interface ReusedTabResult {
  id: number
  tabId: number
  url: string
  reused: boolean
  groupId?: number
  groupTitle?: string
}

let ws: WebSocket | null = null
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let reconnectDelay = 1000
let paired = false
let pendingApproval = false

let groupLock: Promise<unknown> = Promise.resolve()

const debugSession = createDebugSession(chrome.debugger)

let snapshot: { tabId: number; refs: Map<string, number> } | null = null

// One working tab per session (ownerId): a subagent shares its parent's owner,
// two unrelated sessions no longer hijack each other's tab.
let workingTabs: Record<string, number> = {}
let workingTabsReady: Promise<void> | null = null

let overlayLabels: BrowserOverlayLabels = DEFAULT_OVERLAY_LABELS
const overlayByTab = new Map<number, BrowserOverlayState>()
let activeOverlayTab: number | null = null
let leaseTimer: ReturnType<typeof setTimeout> | null = null
const pausedTabs = new Set<number>()

// Tabs where content.js was injected through scripting.executeScript (manifest
// content scripts are not tracked, but a successful sendMessage never injects).
const injectedTabs = new Set<number>()
const injectingTabs = new Map<number, Promise<void>>()

function persistWorkingTabs(): void {
  void chrome.storage.session.set({ meowWorkingTabs: workingTabs }).catch(() => {})
}

function ensureWorkingTabsLoaded(): Promise<void> {
  if (!workingTabsReady) {
    workingTabsReady = chrome.storage.session.get('meowWorkingTabs').then(async (res) => {
      const raw = (res as { meowWorkingTabs?: Record<string, number> }).meowWorkingTabs
      if (raw && typeof raw === 'object') {
        for (const [owner, id] of Object.entries(raw)) {
          if (typeof id === 'number' && Number.isFinite(id)) workingTabs[owner] = id
        }
      }
      if (Object.keys(workingTabs).length === 0) {
        try {
          const legacy = await chrome.storage.session.get('workingTabId') as { workingTabId?: number | null }
          if (legacy.workingTabId != null) workingTabs[''] = legacy.workingTabId
        } catch {
          /* fresh session storage */
        }
      }
    }).catch(() => {})
  }
  return workingTabsReady
}

function setWorkingTab(owner: string | undefined, tabId: number): void {
  const key = owner ?? ''
  if (workingTabs[key] === tabId) return
  workingTabs[key] = tabId
  persistWorkingTabs()
}

async function getWorkingTab(owner: string | undefined): Promise<number | undefined> {
  await ensureWorkingTabsLoaded()
  const key = owner ?? ''
  const id = workingTabs[key]
  if (id == null) return undefined
  try {
    const tab = await chrome.tabs.get(id)
    return tab.id
  } catch {
    delete workingTabs[key]
    persistWorkingTabs()
    return undefined
  }
}

function saveState(patch: Partial<StoredState>): void {
  void chrome.storage.local.get(STORAGE_KEY).then((res: Record<string, StoredState | undefined>) => {
    const cur = res[STORAGE_KEY] ?? {}
    void chrome.storage.local.set({ [STORAGE_KEY]: { ...cur, ...patch } }).catch(() => {})
  }).catch(() => {})
}

async function loadState(): Promise<StoredState> {
  const res = await chrome.storage.local.get(STORAGE_KEY)
  return (res[STORAGE_KEY] as StoredState | undefined) ?? {}
}

function broadcastStatus(): void {
  void chrome.runtime.sendMessage({
    kind: 'status',
    paired,
    pending: pendingApproval,
    connected: ws?.readyState === WebSocket.OPEN
  }).catch(() => {})
}

function sendHeartbeat(): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return
  ws.send(JSON.stringify({ type: 'ping' } satisfies ExtensionToBridge))
}

async function detectPort(): Promise<number> {
  const state = await loadState()
  if (state.port) return state.port
  try {
    const res = await fetch(`http://127.0.0.1:${DEFAULT_PORT}/api/status`)
    if (res.ok) {
      const body = await res.json() as { port?: number }
      if (typeof body.port === 'number') return body.port
    }
  } catch {
    // Meow chưa chạy hoặc port khác — dùng default
  }
  return DEFAULT_PORT
}

function connect(): void {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  void (async () => {
    const port = await detectPort()
    let socket: WebSocket
    try {
      socket = new WebSocket(`ws://127.0.0.1:${port}`)
    } catch {
      scheduleReconnect()
      return
    }
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      socket.close()
      return
    }
    ws = socket
    socket.onopen = () => {
      if (ws !== socket) return
      paired = false
      pendingApproval = false
      broadcastStatus()
      socket.send(JSON.stringify({
        type: 'hello',
        extensionId: chrome.runtime.id,
        version: chrome.runtime.getManifest().version
      } satisfies ExtensionToBridge))
    }
    socket.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data)) as BridgeToExtension
      if (msg.type === 'hello_result') {
        if (ws !== socket) return
        paired = msg.paired
        pendingApproval = Boolean(msg.pending)
        if (msg.paired) {
          saveState({ connected: true })
          reconnectDelay = 1000
        } else if (!msg.ok) {
          saveState({ connected: false })
          snapshot = null
          void debugSession.close()
          socket.close()
        }
        broadcastStatus()
        return
      }
      if (msg.type === 'cmd') {
        void handleCommand(msg)
        return
      }
    }
    socket.onclose = () => {
      if (ws !== socket) return
      paired = false
      pendingApproval = false
      saveState({ connected: false })
      broadcastStatus()
      ws = null
      snapshot = null
      void debugSession.close()
      scheduleReconnect()
    }
    socket.onerror = () => {
      socket.close()
    }
  })()
}

function scheduleReconnect(): void {
  if (reconnectTimer) return
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    connect()
  }, reconnectDelay)
  reconnectDelay = Math.min(reconnectDelay * 2, 30000)
}

async function activeTabId(): Promise<number | undefined> {
  try {
    const win = await chrome.windows.getLastFocused()
    if (win?.id != null) {
      const [tab] = await chrome.tabs.query({ active: true, windowId: win.id })
      if (tab?.id != null) return tab.id
    }
  } catch {
    /* fall through to currentWindow query */
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  return tab?.id
}

async function lastFocusedWindowId(): Promise<number | undefined> {
  const wins = await chrome.windows.getAll({})
  if (wins.length === 0) return undefined
  const focused = wins.find(w => w.focused)
  if (focused?.id != null) return focused.id
  try {
    const last = await chrome.windows.getLastFocused()
    return last?.id
  } catch {
    return wins[0]?.id
  }
}

async function meowGroupId(): Promise<number | undefined> {
  const groups = await chrome.tabGroups.query({})
  return groups.find(g => g.title === GROUP_TITLE)?.id
}

function addToMeowGroup(tabId: number): Promise<{ groupId?: number; groupTitle?: string }> {
  const run = groupLock.then(async () => {
    const existing = await meowGroupId()
    const groupId = await chrome.tabs.group({ tabIds: [tabId], ...(existing != null ? { groupId: existing } : {}) })
    await chrome.tabGroups.update(groupId, { title: GROUP_TITLE, color: GROUP_COLOR })
    return { groupId, groupTitle: GROUP_TITLE }
  })
  groupLock = run.catch(() => {})
  return run
}

async function ensureInMeowGroup(tabId: number): Promise<{ groupId?: number; groupTitle?: string }> {
  try {
    const tab = await chrome.tabs.get(tabId)
    const existing = await meowGroupId()
    if (existing != null && tab.groupId === existing) return { groupId: existing, groupTitle: GROUP_TITLE }
  } catch {
    /* let addToMeowGroup report the real failure */
  }
  return addToMeowGroup(tabId)
}

async function meowGroupTabs(): Promise<chrome.tabs.Tab[]> {
  const groupId = await meowGroupId()
  if (groupId == null) return []
  try {
    return await chrome.tabs.query({ groupId })
  } catch {
    return []
  }
}

async function reuseTab(owner: string | undefined, tabId: number, url?: string): Promise<ReusedTabResult> {
  const before = await chrome.tabs.get(tabId)
  setWorkingTab(owner, tabId)
  if (url != null && (before.url !== url || before.pendingUrl)) {
    await chrome.tabs.update(tabId, { url })
  }
  let group: { groupId?: number; groupTitle?: string } = {}
  try {
    group = await ensureInMeowGroup(tabId)
  } catch {
    /* the tab is still usable outside the group */
  }
  let currentUrl = url ?? before.url ?? before.pendingUrl ?? ''
  try {
    const after = await chrome.tabs.get(tabId)
    currentUrl = after.url ?? after.pendingUrl ?? currentUrl
  } catch {
    /* keep the requested url */
  }
  return { id: tabId, tabId, url: currentUrl, reused: true, ...group }
}

async function createTab(owner: string | undefined, url: string): Promise<ReusedTabResult> {
  const windowId = await lastFocusedWindowId()
  const tab = windowId != null
    ? await chrome.tabs.create({ url, windowId, active: false })
    : await chrome.tabs.create({ url })
  if (tab.id == null) throw new Error('failed to create a Chrome tab')
  setWorkingTab(owner, tab.id)
  let group: { groupId?: number; groupTitle?: string } = {}
  try {
    group = await addToMeowGroup(tab.id)
  } catch {
    /* group creation failed; the tab itself is still open */
  }
  return { id: tab.id, tabId: tab.id, url: tab.url ?? tab.pendingUrl ?? url, reused: false, ...group }
}

// navigate prefers, in order: this session's working tab, an idle Meow tab
// already on the same URL, the oldest idle Meow tab, and only then a new tab.
async function navigateTab(owner: string | undefined, url: string): Promise<ReusedTabResult> {
  const workingId = await getWorkingTab(owner)
  if (workingId != null) {
    if (pausedTabs.has(workingId)) throw new Error(PAUSED_ERROR)
    return reuseTab(owner, workingId, url)
  }
  const groupTabs = await meowGroupTabs()
  const exclude = claimedTabIds(workingTabs, owner)
  const same = findSameUrlTab(groupTabs, url, { exclude, paused: pausedTabs })
  if (same?.id != null) return reuseTab(owner, same.id, url)
  const reusable = pickReusableTab(groupTabs, {
    exclude, paused: pausedTabs, preferWindowId: await lastFocusedWindowId()
  })
  if (reusable?.id != null) return reuseTab(owner, reusable.id, url)
  return createTab(owner, url)
}

// openTab really opens a new tab until the Meow group reaches the cap, where the
// oldest idle tab is reused instead of growing the group without bound.
async function openTabFor(owner: string | undefined, url: string): Promise<ReusedTabResult> {
  const groupTabs = await meowGroupTabs()
  if (groupTabs.length >= MAX_MEOW_TABS) {
    const exclude = claimedTabIds(workingTabs, owner)
    const reusable = pickReusableTab(groupTabs, {
      exclude, paused: pausedTabs, preferWindowId: await lastFocusedWindowId()
    })
    if (reusable?.id != null) return reuseTab(owner, reusable.id, url)
  }
  return createTab(owner, url)
}

async function defaultTabId(owner?: string): Promise<number | undefined> {
  const own = await getWorkingTab(owner)
  if (own != null) return own
  await ensureWorkingTabsLoaded()
  for (const id of Object.values(workingTabs)) {
    try {
      const tab = await chrome.tabs.get(id)
      if (tab.id != null) return tab.id
    } catch {
      /* stale mapping */
    }
  }
  return activeTabId()
}

// ---- control overlay ----------------------------------------------------

function clearLease(): void {
  if (leaseTimer !== null) {
    clearTimeout(leaseTimer)
    leaseTimer = null
  }
}

function armLease(tabId: number): void {
  clearLease()
  leaseTimer = setTimeout(() => {
    leaseTimer = null
    if (activeOverlayTab === tabId && overlayByTab.get(tabId)?.mode === 'agent') void hideOverlay(tabId)
  }, CONTROL_LEASE_MS)
}

function ensureContentScript(tabId: number): Promise<void> {
  const existing = injectingTabs.get(tabId)
  if (existing) return existing
  if (injectedTabs.has(tabId)) return Promise.resolve()
  const run = chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] })
    .then(() => { injectedTabs.add(tabId) })
    .finally(() => { injectingTabs.delete(tabId) })
  injectingTabs.set(tabId, run)
  return run
}

async function sendOverlayMessage(tabId: number, state: BrowserOverlayState): Promise<void> {
  const message = { kind: 'overlay', state, labels: overlayLabels }
  try {
    await chrome.tabs.sendMessage(tabId, message)
    return
  } catch {
    /* retry below only on a settled page */
  }
  try {
    const tab = await chrome.tabs.get(tabId)
    // A loading page has no content script yet (and injecting now would race
    // the manifest script); its overlaySync asks for the state on document_idle.
    if (tab.status !== 'complete') return
    await ensureContentScript(tabId)
    await chrome.tabs.sendMessage(tabId, message)
  } catch {
    /* tab gone or not injectable (chrome:// pages) */
  }
}

async function sendIdle(tabId: number): Promise<void> {
  await sendOverlayMessage(tabId, { mode: 'idle' })
}

async function showOverlay(
  tabId: number,
  state: BrowserOverlayState,
  opts: { lease?: boolean } = {}
): Promise<void> {
  if (pausedTabs.has(tabId) && state.mode !== 'paused') return
  if (activeOverlayTab != null && activeOverlayTab !== tabId) {
    const old = activeOverlayTab
    activeOverlayTab = null
    if (overlayByTab.get(old)?.mode !== 'paused') overlayByTab.delete(old)
    await sendIdle(old)
  }
  overlayByTab.set(tabId, state)
  if (state.mode === 'paused') {
    if (activeOverlayTab === tabId) {
      activeOverlayTab = null
      clearLease()
    }
  } else {
    activeOverlayTab = tabId
    if (opts.lease === false) clearLease()
    else armLease(tabId)
  }
  await sendOverlayMessage(tabId, state)
}

async function hideOverlay(tabId: number): Promise<void> {
  const state = overlayByTab.get(tabId)
  if (state?.mode === 'paused') return
  if (activeOverlayTab === tabId) {
    activeOverlayTab = null
    clearLease()
  }
  overlayByTab.delete(tabId)
  await sendIdle(tabId)
}

function pauseTab(tabId: number): void {
  pausedTabs.add(tabId)
  clearLease()
  if (activeOverlayTab === tabId) activeOverlayTab = null
  const state: BrowserOverlayState = { mode: 'paused' }
  overlayByTab.set(tabId, state)
  void sendOverlayMessage(tabId, state)
}

function resumeTab(tabId: number): void {
  pausedTabs.delete(tabId)
  overlayByTab.delete(tabId)
  if (activeOverlayTab === tabId) activeOverlayTab = null
  void sendIdle(tabId)
}

function cleanupTab(tabId: number): void {
  if (debugSession.attachedTabId() === tabId) {
    snapshot = null
    void debugSession.close()
  }
  pausedTabs.delete(tabId)
  injectedTabs.delete(tabId)
  injectingTabs.delete(tabId)
  overlayByTab.delete(tabId)
  if (activeOverlayTab === tabId) {
    activeOverlayTab = null
    clearLease()
  }
  let changed = false
  for (const [owner, id] of Object.entries(workingTabs)) {
    if (id === tabId) {
      delete workingTabs[owner]
      changed = true
    }
  }
  if (changed) persistWorkingTabs()
}

// ---- tab messaging & CDP helpers ---------------------------------------

async function sendToTab(tabId: number, name: string, params: Record<string, unknown>): Promise<{ ok: boolean; data?: unknown; error?: string }> {
  try {
    const res = await chrome.tabs.sendMessage(tabId, { kind: 'cmd', name, params })
    return res as { ok: boolean; data?: unknown; error?: string }
  } catch {
    // Tabs opened before the extension reloaded have no content script; inject then retry.
    try {
      await ensureContentScript(tabId)
      const res = await chrome.tabs.sendMessage(tabId, { kind: 'cmd', name, params })
      return res as { ok: boolean; data?: unknown; error?: string }
    } catch (err) {
      return { ok: false, error: `content script unavailable: ${String(err)}` }
    }
  }
}

async function callOnNode(tabId: number, backendNodeId: number, functionDeclaration: string, args: unknown[] = []): Promise<unknown> {
  const { object } = await chrome.debugger.sendCommand({ tabId }, 'DOM.resolveNode', { backendNodeId }) as { object: { objectId: string } }
  const res = await chrome.debugger.sendCommand({ tabId }, 'Runtime.callFunctionOn', {
    objectId: object.objectId,
    functionDeclaration,
    arguments: args.map(a => ({ value: a })),
    returnByValue: true
  }) as { result?: { value?: unknown }; exceptionDetails?: { text?: string; exception?: { description?: string } } }
  if (res.exceptionDetails) {
    throw new Error(`call failed: ${res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? 'unknown'}`)
  }
  return res.result?.value
}

async function describeNode(tabId: number, backendNodeId: number): Promise<{ target: BrowserOverlayTarget; label: string } | null> {
  try {
    const value = await callOnNode(tabId, backendNodeId, `function(){
      const el = this;
      if (!el || !el.getBoundingClientRect) return null;
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const r = el.getBoundingClientRect();
      const tag = (el.tagName || '').toLowerCase();
      const role = tag === 'select' ? 'combobox' : (tag === 'input' || tag === 'textarea') ? 'textbox' : tag === 'a' ? 'link' : (el.getAttribute && el.getAttribute('role')) || tag || 'element';
      const raw = (el.getAttribute && (el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('name'))) || (el.labels && el.labels[0] && el.labels[0].textContent) || ((tag === 'input' || tag === 'textarea' || tag === 'select') ? '' : (el.innerText || el.textContent || ''));
      const name = String(raw || '').replace(/\\s+/g, ' ').trim().slice(0, 60);
      return { x: r.left, y: r.top, w: r.width, h: r.height, role, name };
    }`) as { x?: number; y?: number; w?: number; h?: number; role?: string; name?: string } | null
    if (!value || typeof value.x !== 'number' || typeof value.y !== 'number') return null
    const role = value.role ?? 'element'
    const name = value.name ?? ''
    return {
      target: { x: value.x, y: value.y, w: value.w ?? 0, h: value.h ?? 0 },
      label: `${role}${name ? ` "${name}"` : ''}`
    }
  } catch {
    return null
  }
}

async function refAction(tabId: number, name: string, params: Record<string, unknown>): Promise<{ ok: boolean; data?: unknown; error?: string }> {
  const ref = String(params.ref)
  const backendNodeId = snapshot?.tabId === tabId ? snapshot.refs.get(ref) : undefined
  if (backendNodeId == null) {
    return { ok: false, error: `snapshot stale: re-read the page (ref ${ref} no longer valid)` }
  }
  if (name === 'click') {
    await callOnNode(tabId, backendNodeId, `function(){ const el = this; el.scrollIntoView({block:'center',inline:'center'}); el.click(); return true; }`)
    return { ok: true, data: { ref } }
  }
  if (name === 'type') {
    await callOnNode(tabId, backendNodeId,
      `function(text){ const el = this; el.focus(); if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || el instanceof HTMLInputElement) { const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype; const setter = Object.getOwnPropertyDescriptor(proto, 'value').set; if (setter) setter.call(el, text); else el.value = text; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); } else { el.textContent = text; el.dispatchEvent(new Event('input', { bubbles: true })); } return true; }`,
      [String(params.text ?? '')])
    return { ok: true, data: { ref } }
  }
  await callOnNode(tabId, backendNodeId,
    `function(value){ const el = this; el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); return true; }`,
    [String(params.value ?? '')])
  return { ok: true, data: { ref } }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

async function handleCommand(msg: Extract<BridgeToExtension, { type: 'cmd' }>): Promise<void> {
  const { id, name, params = {} } = msg
  const owner = msg.ownerId
  if (msg.overlayLabels) overlayLabels = msg.overlayLabels
  const send = (result: { ok: boolean; data?: unknown; error?: string }): void => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return
    const out: ExtensionToBridge = result.ok
      ? { type: 'result', id, ok: true, data: result.data }
      : { type: 'result', id, ok: false, error: result.error ?? 'command failed' }
    ws.send(JSON.stringify(out))
  }
  const resolveTab = async (): Promise<number | undefined> =>
    params.tabId != null ? Number(params.tabId) : defaultTabId(owner)

  try {
    await ensureWorkingTabsLoaded()
    switch (name) {
      case 'overlay': {
        const mode = params.mode === 'approval' ? 'approval' : params.mode === 'idle' ? 'idle' : 'agent'
        const tabId = await resolveTab()
        if (tabId == null) {
          send({ ok: true, data: {} })
          return
        }
        if (mode === 'approval') await showOverlay(tabId, { mode: 'approval' }, { lease: false })
        else if (mode === 'idle') await hideOverlay(tabId)
        else await showOverlay(tabId, { mode: 'agent' }, { lease: true })
        send({ ok: true, data: { tabId } })
        return
      }
      case 'listTabs': {
        const tabs = await chrome.tabs.query({})
        const groupIds = [...new Set(tabs.map(t => t.groupId).filter((id): id is number => id != null && id >= 0))]
        const groupTitles = new Map<number, string>()
        for (const gid of groupIds) {
          try {
            const g = await chrome.tabGroups.get(gid)
            groupTitles.set(gid, g.title ?? '')
          } catch {
            /* group closed between query and get */
          }
        }
        send({
          ok: true,
          data: tabs.map(t => ({
            id: t.id, title: t.title, url: t.url, active: t.active, windowId: t.windowId,
            groupId: t.groupId,
            groupTitle: t.groupId != null && t.groupId >= 0 ? groupTitles.get(t.groupId) : undefined
          }))
        })
        return
      }
      case 'openTab': {
        const url = String(params.url ?? '')
        const result = await openTabFor(owner, url)
        if (activeOverlayTab != null && activeOverlayTab !== result.tabId) await hideOverlay(activeOverlayTab)
        send({ ok: true, data: result })
        return
      }
      case 'switchTab': {
        const tabId = Number(params.tabId)
        const tab = await chrome.tabs.update(tabId, { active: true })
        setWorkingTab(owner, tabId)
        if (activeOverlayTab != null && activeOverlayTab !== tabId) await hideOverlay(activeOverlayTab)
        send({ ok: true, data: { id: tab?.id, url: tab?.url } })
        return
      }
      case 'closeTab': {
        const tabId = Number(params.tabId)
        await chrome.tabs.remove(tabId)
        cleanupTab(tabId)
        send({ ok: true })
        return
      }
      case 'reload': {
        const tabId = await resolveTab()
        if (tabId == null) { send({ ok: false, error: 'no target tab' }); return }
        if (pausedTabs.has(tabId)) { send({ ok: false, error: PAUSED_ERROR }); return }
        await showOverlay(tabId, { mode: 'agent' }, { lease: false })
        await chrome.tabs.reload(tabId)
        setWorkingTab(owner, tabId)
        armLease(tabId)
        send({ ok: true })
        return
      }
      case 'navigate': {
        const url = String(params.url ?? '')
        const result = await navigateTab(owner, url)
        await showOverlay(result.tabId, { mode: 'agent' }, { lease: false })
        armLease(result.tabId)
        send({ ok: true, data: result })
        return
      }
      case 'screenshot': {
        const tabId = await resolveTab()
        if (tabId == null) { send({ ok: false, error: 'no target tab' }); return }
        if (pausedTabs.has(tabId)) { send({ ok: false, error: PAUSED_ERROR }); return }
        try {
          await debugSession.ensure(tabId)
          await showOverlay(tabId, { mode: 'agent' }, { lease: false })
          const res = await chrome.debugger.sendCommand({ tabId }, 'Page.captureScreenshot', {
            format: 'png', captureBeyondViewport: true, fromSurface: true
          })
          const data = (res as { data: string }).data
          if (!data) {
            send({ ok: false, error: 'screenshot failed: page produced no image (is the tab fully occluded?)' })
            return
          }
          setWorkingTab(owner, tabId)
          armLease(tabId)
          send({ ok: true, data: { base64: data } })
        } catch (err) {
          send({ ok: false, error: `screenshot failed (tab not capturable?): ${String(err)}` })
        }
        return
      }
      case 'read': {
        const tabId = await resolveTab()
        if (tabId == null) { send({ ok: false, error: 'no target tab' }); return }
        if (pausedTabs.has(tabId)) { send({ ok: false, error: PAUSED_ERROR }); return }
        try {
          await debugSession.ensure(tabId)
        } catch (err) {
          send({ ok: false, error: `browser_read: page not CDP-accessible (${String(err)})` })
          return
        }
        try {
          await showOverlay(tabId, { mode: 'agent' }, { lease: false })
          const mode = params.mode === 'full' ? 'full' : 'interactive'
          const cdpSend = (method: string, p?: Record<string, unknown>) => chrome.debugger.sendCommand({ tabId }, method, p)
          const { tree, refs } = await readInteractiveTree(cdpSend, mode)
          snapshot = { tabId, refs: new Map(refs.map(r => [r.ref, r.backendDOMNodeId])) }
          const tab = await chrome.tabs.get(tabId)
          setWorkingTab(owner, tabId)
          armLease(tabId)
          send({ ok: true, data: { url: tab.url, title: tab.title, tree } })
        } catch (err) {
          send({ ok: false, error: `browser_read: ${String(err)}` })
        }
        return
      }
      case 'evaluate': {
        const tabId = await resolveTab()
        if (tabId == null) { send({ ok: false, error: 'no target tab' }); return }
        if (pausedTabs.has(tabId)) { send({ ok: false, error: PAUSED_ERROR }); return }
        const expression = String(params.expression ?? '')
        if (!expression.trim()) { send({ ok: false, error: 'evaluate requires expression' }); return }
        try {
          await debugSession.ensure(tabId)
        } catch (err) {
          send({ ok: false, error: `browser_evaluate: page not CDP-accessible (${String(err)})` })
          return
        }
        try {
          await showOverlay(tabId, { mode: 'agent' }, { lease: false })
          const res = await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', evaluateParams(expression))
          setWorkingTab(owner, tabId)
          armLease(tabId)
          send(formatEvaluateResult(res))
        } catch (err) {
          send({ ok: false, error: `browser_evaluate: ${String(err)}` })
        }
        return
      }
      case 'click':
      case 'type':
      case 'select': {
        const tabId = await resolveTab()
        if (tabId == null) { send({ ok: false, error: 'no target tab' }); return }
        if (pausedTabs.has(tabId)) { send({ ok: false, error: PAUSED_ERROR }); return }
        if (params.ref != null) {
          try {
            await debugSession.ensure(tabId)
            const ref = String(params.ref)
            const backendNodeId = snapshot?.tabId === tabId ? snapshot.refs.get(ref) : undefined
            let extra: Partial<BrowserOverlayState> = {}
            if (backendNodeId != null) {
              const described = await describeNode(tabId, backendNodeId)
              if (described) {
                extra = { target: described.target, verb: name, label: described.label, ripple: name === 'click' }
              }
            }
            await showOverlay(tabId, { mode: 'agent', ...extra }, { lease: false })
            const res = await refAction(tabId, name, params)
            if (res.ok) setWorkingTab(owner, tabId)
            armLease(tabId)
            send(res)
          } catch (err) {
            const ref = String(params.ref)
            send({ ok: false, error: `snapshot stale or page not CDP-accessible (ref ${ref}): ${String(err)}` })
          }
          return
        }
        await showOverlay(tabId, { mode: 'agent' }, { lease: false })
        const res = await sendToTab(tabId, name, params)
        if (res.ok) setWorkingTab(owner, tabId)
        armLease(tabId)
        send(res)
        return
      }
      default: {
        const tabId = await resolveTab()
        if (tabId == null) { send({ ok: false, error: 'no target tab' }); return }
        if (pausedTabs.has(tabId)) { send({ ok: false, error: PAUSED_ERROR }); return }
        await showOverlay(tabId, { mode: 'agent' }, { lease: false })
        const res = await sendToTab(tabId, name, params)
        if (res.ok) setWorkingTab(owner, tabId)
        armLease(tabId)
        send(res)
      }
    }
  } catch (err) {
    send({ ok: false, error: errorText(err) })
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.kind === 'reconnect') {
    if (ws) ws.close()
    else connect()
    sendResponse({ ok: true })
    return false
  }
  if (msg?.kind === 'status') {
    sendResponse({ paired, pending: pendingApproval, connected: ws?.readyState === WebSocket.OPEN })
    return false
  }
  if (msg?.kind === 'overlaySync') {
    const tabId = sender.tab?.id
    const state: BrowserOverlayState = tabId != null ? (overlayByTab.get(tabId) ?? { mode: 'idle' }) : { mode: 'idle' }
    sendResponse({ state, labels: overlayLabels })
    return false
  }
  if (msg?.kind === 'overlayStop') {
    const tabId = sender.tab?.id
    if (tabId != null) pauseTab(tabId)
    sendResponse({ ok: true })
    return false
  }
  if (msg?.kind === 'overlayResume') {
    const tabId = sender.tab?.id
    if (tabId != null) resumeTab(tabId)
    sendResponse({ ok: true })
    return false
  }
  if (msg?.kind === 'event') {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'event', name: msg.name, data: msg.data } satisfies ExtensionToBridge))
    }
    sendResponse({ ok: true })
    return false
  }
  return false
})

chrome.runtime.onInstalled.addListener(() => {
  connect()
})

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading') {
    injectedTabs.delete(tabId)
    injectingTabs.delete(tabId)
  }
  if (changeInfo.status === 'complete') {
    const state = overlayByTab.get(tabId)
    if (state) {
      if (state.mode === 'agent') armLease(tabId)
      void sendOverlayMessage(tabId, state)
    }
  }
})

chrome.tabs.onRemoved.addListener((tabId) => {
  cleanupTab(tabId)
})

chrome.debugger.onDetach.addListener((source) => {
  if (source.tabId != null && debugSession.attachedTabId() === source.tabId) {
    snapshot = null
    void debugSession.close()
  }
})

// Chrome terminates an idle MV3 service worker after ~30s, which also drops the WS.
// The heartbeat resets the idle timer (Chrome 116+ resets it on WS message traffic);
// the alarm is a guaranteed wake-up that auto-reconnects even after SW termination.
setInterval(sendHeartbeat, HEARTBEAT_MS)
void chrome.alarms.create(ALARM_NAME, { periodInMinutes: 0.5 }).catch(() => {})
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== ALARM_NAME) return
  if (ws?.readyState !== WebSocket.OPEN) connect()
})

void ensureWorkingTabsLoaded()
connect()
