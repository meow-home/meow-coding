import type { ComputerAccessApp, ComputerAccessRequest, ComputerAppList, ComputerState, ComputerTier, ToolImage } from '../../shared/types'
import { AppRegistry, type ResolvedApp } from './app-registry'
import { Captures, type Capture } from './captures'
import { toImageRect, toWindowPoint, type CaptureFrame } from './coords'
import { ComputerError, describeError } from './errors'
import { DriverError, type ActionResult, type DesktopDriver, type ElementInfo, type Target, type WindowInfo, type WindowList } from './driver-protocol'
import { GrantStore } from './grants'
import type { ActivityOverlay, OverlayTarget } from './overlay'
import { ScreenControl, type ControlOverlay, type ScreenAction, type ScreenLine, type ScreenResult } from './screen-control'
import { TIER_ALLOWS, TIER_RANK, lowerTier } from './tiers'
import type { Point, Rect, Size } from './types'

/** A window counts as used by the user for this long after their last input. */
export const USER_ACTIVE_MS = 2_000

export { ComputerError, type ComputerErrorCode } from './errors'

/** What a tool call brings along. */
export interface ComputerCall {
  /** Session the call belongs to; sub-agents act for their parent. */
  owner: string
  /** Shows the approval card. Absent when nobody can answer, which is a denial. */
  ask?: (request: ComputerAccessRequest) => Promise<boolean>
  /** Absent when the model cannot see images. */
  saveImage?: (bytes: Uint8Array, mimeType: string) => Promise<ToolImage | null>
  signal?: AbortSignal
}

/** An element number from the last list, or a pixel of the last screenshot. */
export type ActionTarget = { element: number } | Point

export type ComputerAction =
  | ({ type: 'click' } & ActionTarget)
  | ({ type: 'type'; text: string; overwrite?: boolean } & ActionTarget)
  | ({ type: 'key'; key: string } & ActionTarget)
  | ({ type: 'scroll'; direction: 'up' | 'down' | 'left' | 'right'; amount?: number } & ActionTarget)
  | { type: 'menu'; path: string[] }
  | { type: 'screenshot' }
  | { type: 'zoom'; region: Rect }

export interface ActionLine {
  type: ComputerAction['type']
  outcome: 'done' | 'ineffective' | 'unsupported' | 'error' | 'not executed'
  code?: string
  detail?: string
  /** Start of the text that `type` replaced. */
  replaced?: string
  foregroundChanged?: boolean
}

export interface AccessResult {
  /** As the model wrote it. */
  requested: string
  /** `view-only`: full control was asked for, but nothing could be done in this app, so the user was not asked. */
  status: 'granted' | 'denied' | 'blocked' | 'unknown' | 'view-only'
  name?: string
  tier?: ComputerTier
  warning?: string
  /** A web browser, see `AppPolicy`. */
  browser?: true
  reason?: string
  matches?: string[]
}

export interface WindowSummary { id: string; title: string; minimized: boolean; dialog: boolean; size: Size }

export interface ViewElement extends Omit<ElementInfo, 'rect'> {
  /** In pixels of the session's last picture; absent when the element is not in it. */
  rect?: Rect
}

export interface ElementList {
  /** Controls first. */
  elements: ViewElement[]
  /** The app may have more elements than it returned in time. */
  complete: boolean
  /** The window shows old content because no part of it is visible, see `window.elements`. */
  covered: boolean
}

export interface ViewResult extends Partial<ElementList> {
  app: { name: string; tier: ComputerTier }
  window?: WindowSummary
  windows?: WindowSummary[]
  images: ToolImage[]
  /** The picture has a single color. */
  blank?: boolean
  menu?: string[]
}

export interface ActResult extends Partial<ElementList> {
  app: { name: string; tier: ComputerTier }
  window: WindowSummary
  lines: ActionLine[]
  images: ToolImage[]
  blank?: boolean
  /** Windows the app opened meanwhile, such as a dialog. */
  opened: WindowSummary[]
}

export interface ViewRequest {
  app: string
  windowId?: string
  view: 'windows' | 'screenshot' | 'zoom' | 'find' | 'menu'
  region?: Rect
  role?: string
  text?: string
}

export interface ActRequest {
  app: string
  windowId?: string
  actions: ComputerAction[]
  /** Shown to the user while the actions run. */
  summary?: string
}

export interface ComputerServiceDeps {
  driver: DesktopDriver
  /** Read on every call, so a change applies at once. */
  settings: () => { enabled: boolean; deniedApps: string[]; hideOtherApps?: boolean }
  isSelf: (exe: string, pid?: number) => boolean
  ownerTitle: (owner: string) => string | undefined
  windowsDir: string
  captureDir: string
  log: (message: string) => void
  icon?: (exe: string) => Promise<string | undefined>
  /** What a session uses has changed: windows of apps, or the whole screen. */
  onChange?: (owner: string, state: ComputerState) => void
  overlay?: ActivityOverlay
  controlOverlay?: ControlOverlay
  meowWindow?: { hide(): void; show(): void }
  /** The user pressed Esc during full control, which has ended by then. */
  onEscape?: (owner: string) => void
  now?: () => number
}

interface Lock { owner: string; appId: string; app: string; windows: Set<string> }

/** An app the session may use, with the state of the desktop at that moment. */
interface Access { app: ResolvedApp; tier: ComputerTier; browser?: true; list: WindowList }

interface WindowAccess extends Access { window: WindowInfo }

const NEEDED_TIER: Record<ComputerAction['type'], ComputerTier> = {
  screenshot: 'view', zoom: 'view', click: 'click', scroll: 'click', type: 'full', key: 'full', menu: 'full'
}

const isLook = (action: ComputerAction): boolean => NEEDED_TIER[action.type] === 'view'

/**
 * Entry point for everything a session does with desktop apps. Each call passes
 * the same checks in the same order before it reaches the helper, which itself
 * enforces nothing.
 */
export class ComputerService {
  private grants: GrantStore
  private registry: AppRegistry
  private captures: Captures
  private screen: ScreenControl
  /** By the window at the top of the ownership chain, so a dialog belongs to its window. */
  private locks = new Map<string, Lock>()
  /** What `onChange` last reported per owner. */
  private reported = new Map<string, string>()

  constructor(readonly deps: ComputerServiceDeps) {
    this.grants = new GrantStore(deps.now)
    this.registry = new AppRegistry(deps)
    this.captures = new Captures(deps.driver, deps.captureDir)
    this.screen = new ScreenControl({ ...deps, overlay: deps.controlOverlay }, this.registry, this.grants, this.captures, {
      denied: () => new Set(deps.settings().deniedApps.map(id => id.toLowerCase())),
      hideOtherApps: () => deps.settings().hideOtherApps !== false,
      assertFree: (window, windows, owner) => this.assertFree(rootOf(window.id, windows), owner),
      changed: owner => {
        this.report(owner)
        this.deps.overlay?.hide(owner)
      }
    })
  }

  /**
   * One card for all apps that are neither approved yet nor refused, and for full control. That starts as soon as
   * the user allows it and lasts until the end of the turn. When every app can only be viewed it would let the model
   * do nothing, so the user is not asked and each app is reported as `view-only`.
   */
  async requestAccess(
    call: ComputerCall, request: { apps: string[]; reason: string; fullControl?: boolean }
  ): Promise<{ apps: AccessResult[]; fullControl: boolean; useless?: boolean }> {
    const denied = this.enter(call)
    const wantsControl = request.fullControl === true && !this.screen.holds(call.owner)
    if (wantsControl) this.screen.assertAvailable(call.owner)
    const { windows } = await this.listWindows(call.signal)
    const results: AccessResult[] = []
    const card = new Map<string, { app: ComputerAccessApp; exe: string; results: AccessResult[] }>()
    for (const requested of request.apps) {
      const found = await this.registry.resolve(requested, windows, call.signal)
      if (!('app' in found)) {
        results.push({ requested, status: 'unknown', matches: found.matches })
        continue
      }
      const { app } = found
      const policy = this.registry.policy(app, denied)
      if (policy.blocked) {
        results.push({ requested, name: app.name, status: 'blocked', reason: policy.reason })
        continue
      }
      const { warning, browser } = policy
      const granted = this.grants.use(call.owner, app.id)
      const tier = granted ? lowerTier(granted.tier, policy.tier) : policy.tier
      const result: AccessResult = { requested, name: app.name, status: granted ? 'granted' : 'denied', tier, warning, ...(browser ? { browser } : {}) }
      results.push(result)
      if (granted) continue
      const entry = card.get(app.id) ?? { app: { id: app.id, name: app.name, tier, warning }, exe: app.windows[0]?.exe ?? app.exe, results: [] }
      entry.results.push(result)
      card.set(app.id, entry)
    }
    if (wantsControl && this.onlyViews(call.owner, results)) {
      for (const result of results) if (result.status === 'denied') result.status = 'view-only'
      for (const result of results) this.deps.log(`${result.name ?? 'unknown app'} access ${result.status}, full control not offered`)
      return { apps: results, fullControl: false, useless: true }
    }
    if ((card.size > 0 || wantsControl) && call.ask) {
      const entries = [...card.values()]
      await Promise.all(entries.map(async entry => {
        const icon = entry.exe ? await this.deps.icon?.(entry.exe).catch(() => undefined) : undefined
        if (icon) entry.app.icon = icon
      }))
      const allowed = await call.ask({
        reason: request.reason, apps: entries.map(entry => entry.app), ...(wantsControl ? { fullControl: true } : {})
      })
      if (allowed && !call.signal?.aborted) {
        for (const entry of entries) {
          this.grants.add(call.owner, entry.app)
          for (const result of entry.results) result.status = 'granted'
        }
        if (wantsControl) await this.screen.start(call)
      }
    }
    for (const result of results) this.deps.log(`${result.name ?? 'unknown app'} access ${result.status}`)
    return { apps: results, fullControl: this.screen.holds(call.owner) }
  }

  /** Whether the session could operate none of the apps, neither these nor one approved before. */
  private onlyViews(owner: string, results: AccessResult[]): boolean {
    const operable = (tier?: ComputerTier): boolean => tier !== undefined && TIER_RANK[tier] > TIER_RANK.view
    return results.some(result => result.tier === 'view') &&
      !results.some(result => operable(result.tier)) && !this.grants.list(owner).some(grant => operable(grant.tier))
  }

  viewScreen(call: ComputerCall, request: { view: 'screenshot' | 'zoom' | 'displays'; display?: string; region?: Rect }): Promise<ScreenResult> {
    this.enter(call)
    return this.screen.view(call, request)
  }

  actOnScreen(call: ComputerCall, request: { actions: ScreenAction[]; summary: string }): Promise<ScreenResult & { lines: ScreenLine[] }> {
    this.enter(call)
    return this.screen.act(call, request)
  }

  /** Whether the session has the pointer and the keyboard. */
  controls(owner: string): boolean {
    return this.screen.holds(owner)
  }

  status(owner: string): {
    apps: Array<{ id: string; name: string; tier: ComputerTier }>; windows: Array<{ id: string; app: string }>; fullControl: boolean
  } {
    return {
      fullControl: this.screen.holds(owner),
      apps: this.grants.list(owner),
      windows: [...this.locks].filter(([, lock]) => lock.owner === owner).map(([id, lock]) => ({ id, app: lock.app }))
    }
  }

  /** Whichever session has it. The turn goes on without it. */
  endFullControl(): void {
    this.screen.stop()
  }

  /** What the control bar shows. */
  inUse(owner: string): ComputerState {
    const apps = [...new Set([...this.locks.values()].filter(lock => lock.owner === owner).map(lock => lock.app))]
    return { apps, fullControl: this.screen.holds(owner) }
  }

  /** For the settings page. Never fails: a broken helper is part of the answer. */
  async listApps(): Promise<ComputerAppList> {
    try {
      return { apps: await this.registry.list() }
    } catch (err) {
      return { apps: [], error: describeError(err).message }
    }
  }

  /** Starts an approved app unless it already has a window. */
  async openApp(call: ComputerCall, name: string): Promise<{ app: { name: string; tier: ComputerTier }; started: boolean; windows: WindowSummary[]; foregroundChanged: boolean }> {
    const { app, tier } = await this.accessApp(call, name)
    const summary = { name: app.name, tier }
    const raise = async (windows: WindowInfo[]): Promise<boolean> => {
      const window = windows.find(w => w.modal) ?? windows[0]
      return window ? this.screen.activate(call.owner, window.id, call.signal) : false
    }
    if (app.windows.length > 0) {
      return { app: summary, started: false, windows: app.windows.map(summarize), foregroundChanged: await raise(app.windows) }
    }
    const { launchId } = app
    if (!launchId) throw new ComputerError('no-window', `${app.name} has no window and cannot be started from here`)
    return this.logged(app.name, 'open', async () => {
      const { foregroundChanged } = await this.deps.driver.call('app.launch', { appId: launchId }, call.signal)
      const found = await this.registry.resolve(app.id, (await this.listWindows(call.signal)).windows, call.signal)
      const windows = 'app' in found ? found.app.windows : []
      return { app: summary, started: true, windows: windows.map(summarize), foregroundChanged: await raise(windows) || foregroundChanged }
    })
  }

  async view(call: ComputerCall, request: ViewRequest): Promise<ViewResult> {
    if (request.view === 'windows') {
      const { app, tier } = await this.accessApp(call, request.app)
      return { app: { name: app.name, tier }, windows: app.windows.map(summarize), images: [] }
    }
    const { app, tier, window } = await this.accessWindow(call, request.app, request.windowId, [])
    this.drawing(call.owner)?.show(call.owner, { windowId: window.id, app: app.name })
    const result: ViewResult = { app: { name: app.name, tier }, window: summarize(window), images: [] }
    return this.logged(app.name, `view ${request.view}`, async () => {
      switch (request.view) {
        case 'zoom':
          if (!request.region) throw new ComputerError('invalid', 'zoom needs a region')
          return { ...result, ...await this.zoom(call, window, this.captures.frame(window.id, call.owner), request.region) }
        case 'menu':
          return { ...result, menu: (await this.deps.driver.call('window.menu', { windowId: window.id }, call.signal)).items ?? [] }
        case 'find': {
          const list = await this.readElements(call, window)
          const text = request.text?.toLowerCase() ?? ''
          const elements = list.elements.filter(e => (!request.role || e.role === request.role) && e.name.toLowerCase().includes(text))
          return { ...result, ...this.inPicture(call, window, { ...list, elements }) }
        }
        default:
          return { ...result, ...await this.screenshot(call, window, true) }
      }
    })
  }

  /** Runs the actions in order until one fails. Problems found before the first one are thrown. */
  async act(call: ComputerCall, request: ActRequest): Promise<ActResult> {
    const { actions } = request
    if (actions.length === 0) throw new ComputerError('invalid', 'no actions given')
    const first = await this.accessWindow(call, request.app, request.windowId, actions)
    const { app } = first
    let { window } = first
    const target: OverlayTarget = { windowId: window.id, app: app.name, summary: request.summary }
    const overlay = this.drawing(call.owner)
    overlay?.show(call.owner, target)
    // Every coordinate in the list was chosen by looking at this picture.
    const frame = this.captures.frame(window.id, call.owner)
    const result: ActResult = {
      app: { name: app.name, tier: first.tier }, window: summarize(window), images: [], opened: [],
      lines: actions.map(action => ({ type: action.type, outcome: 'not executed' }))
    }
    for (const [i, action] of actions.entries()) {
      if (call.signal?.aborted) break
      const line = result.lines[i]
      try {
        await this.logged(app.name, action.type, async () => {
          // The user, the app or another session may have changed something since.
          if (i > 0) window = (await this.accessWindow(call, app.id, window.id, [action])).window
          if (action.type === 'screenshot' || action.type === 'zoom') {
            const last = i === actions.length - 1
            // New element numbers would change the meaning of those in the rest of the list.
            const { images, ...rest } = action.type === 'zoom'
              ? await this.zoom(call, window, frame, action.region)
              : await this.screenshot(call, window, last)
            result.images.push(...images)
            Object.assign(result, rest)
            line.outcome = 'done'
          } else {
            const spot = this.spot(window, frame, action)
            if (spot) await overlay?.point(call.owner, target, spot, call.signal)
            if (action.type === 'click') overlay?.press(call.owner)
            const { outcome, detail, replaced, foregroundChanged } = await this.perform(call, window, frame, action)
            Object.assign(line, { outcome, ...(detail ? { detail } : {}), ...(replaced !== undefined ? { replaced } : {}), ...(foregroundChanged ? { foregroundChanged } : {}) })
          }
          return line
        }, () => line.outcome)
      } catch (err) {
        const { code, message } = describeError(err)
        Object.assign(line, { outcome: 'error', code, detail: message })
      }
      // A click may have no visible effect, but text that did not arrive makes the next step wrong.
      if (line.outcome === 'error' || line.outcome === 'unsupported' || (line.outcome === 'ineffective' && action.type === 'type')) break
    }
    result.opened = await this.openedSince(app, call.signal)
    return result
  }

  /** Gives windows, and without an app also the screen, back before the turn ends. Approvals stay. */
  release(owner: string, app?: string): void {
    if (!app) this.screen.stop(owner)
    const wanted = app?.trim().toLowerCase()
    for (const [id, lock] of [...this.locks]) {
      if (lock.owner === owner && (!wanted || lock.appId === wanted || lock.app.toLowerCase() === wanted)) this.locks.delete(id)
    }
    this.report(owner)
    this.deps.overlay?.hide(owner)
  }

  /** The session's turn has ended. */
  releaseOwner(owner: string): void {
    this.release(owner)
  }

  removeSession(owner: string): void {
    this.release(owner)
    this.grants.clearOwner(owner)
    this.captures.removeOwner(owner)
  }

  async dispose(): Promise<void> {
    this.locks.clear()
    this.deps.overlay?.dispose()
    await this.screen.dispose()
    await this.deps.driver.dispose()
  }

  // ── Checks, in this order ────────────────────────────────────────────────

  private enter(call: ComputerCall): Set<string> {
    const { enabled, deniedApps } = this.deps.settings()
    if (!enabled) throw new ComputerError('off', 'computer use is turned off in Settings')
    if (!call.owner) throw new ComputerError('no-owner', 'the call belongs to no session')
    return new Set(deniedApps.map(id => id.toLowerCase()))
  }

  private async accessApp(call: ComputerCall, name: string): Promise<Access> {
    const denied = this.enter(call)
    const list = await this.listWindows(call.signal)
    const found = await this.registry.resolve(name, list.windows, call.signal)
    if (!('app' in found)) throw new ComputerError('unknown-app', 'no installed or running app has this name', found.matches)
    const { app } = found
    const policy = this.registry.policy(app, denied)
    if (policy.blocked) throw new ComputerError('blocked', policy.reason)
    const grant = this.grants.use(call.owner, app.id)
    if (!grant) throw new ComputerError('not-granted', `the user has not approved ${app.name} for this session`)
    return { app, tier: lowerTier(grant.tier, policy.tier), browser: policy.browser, list }
  }

  private async accessWindow(call: ComputerCall, name: string, windowId: string | undefined, actions: ComputerAction[]): Promise<WindowAccess> {
    const access = await this.accessApp(call, name)
    const { app, list, tier } = access
    const window = pickWindow(app, windowId)
    if (actions.some(action => TIER_RANK[NEEDED_TIER[action.type]] > TIER_RANK[tier])) {
      throw new ComputerError(access.browser ? 'browser' : 'tier', `${app.name} can only ${TIER_ALLOWS[tier]}`)
    }
    const root = rootOf(window.id, list.windows)
    this.assertFree(root, call.owner)
    const lock = this.locks.get(root)
    // In full control the last input was Meow's own.
    const usedByUser = !this.screen.holds(call.owner) && list.idleMs < USER_ACTIVE_MS && list.foreground !== undefined && rootOf(list.foreground, list.windows) === root
    if (usedByUser && !actions.every(isLook)) {
      throw new ComputerError('user-has-app', `the user is working in this window of ${app.name}`)
    }
    if (lock) lock.windows.add(window.id)
    else this.locks.set(root, { owner: call.owner, appId: app.id, app: app.name, windows: new Set([window.id]) })
    this.report(call.owner)
    this.captures.claim(window.id, call.owner)
    return { ...access, window }
  }

  private assertFree(root: string, owner: string): void {
    const lock = this.locks.get(root)
    if (!lock || lock.owner === owner) return
    const title = this.deps.ownerTitle(lock.owner)
    throw new ComputerError('locked', `the window is in use by ${title ? `the session "${title}"` : 'another session'}`)
  }

  /** In full control the real pointer shows where Meow works. */
  private drawing(owner: string): ActivityOverlay | undefined {
    return this.screen.holds(owner) ? undefined : this.deps.overlay
  }

  private report(owner: string): void {
    const state = this.inUse(owner)
    const idle = state.apps.length === 0 && !state.fullControl
    const text = idle ? '' : JSON.stringify(state)
    if ((this.reported.get(owner) ?? '') === text) return
    if (idle) this.reported.delete(owner)
    else this.reported.set(owner, text)
    this.deps.onChange?.(owner, state)
  }

  // ── Work on a window that passed the checks ──────────────────────────────

  private perform(
    call: ComputerCall, window: WindowInfo, frame: CaptureFrame | undefined, action: Exclude<ComputerAction, { type: 'screenshot' | 'zoom' }>
  ): Promise<ActionResult & { replaced?: string }> {
    const { driver } = this.deps
    if (action.type === 'menu') return driver.call('window.menu', { windowId: window.id, path: action.path }, call.signal)
    const target = this.target(call, window, frame, action)
    switch (action.type) {
      case 'click':
        return driver.call('window.invoke', target, call.signal)
      case 'type':
        return driver.call('window.setText', { ...target, text: action.text, overwrite: action.overwrite === true }, call.signal)
      case 'key':
        return driver.call('window.key', { ...target, key: action.key }, call.signal)
      case 'scroll':
        return driver.call('window.scroll', { ...target, direction: action.direction, amount: action.amount ?? 3 }, call.signal)
    }
  }

  /** Where the pointer of the overlay goes, relative to the window. A target that is not valid is reported by `target`. */
  private spot(window: WindowInfo, frame: CaptureFrame | undefined, action: Exclude<ComputerAction, { type: 'screenshot' | 'zoom' }>): Point | undefined {
    if (action.type === 'menu') return undefined
    if ('element' in action) {
      const rect = this.captures.elementRect(window.id, action.element)
      return rect && { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
    }
    const point = toWindowPoint(frame, action, sizeOf(window))
    return point.ok ? { x: point.x, y: point.y } : undefined
  }

  private target(call: ComputerCall, window: WindowInfo, frame: CaptureFrame | undefined, at: ActionTarget): Target {
    if ('element' in at) {
      if (this.captures.isNumberedForOther(window.id, call.owner)) {
        throw new ComputerError('stale', 'the elements of this window have been numbered again since; look at it again')
      }
      return { windowId: window.id, element: at.element }
    }
    const size = sizeOf(window)
    const point = toWindowPoint(frame, at, size)
    if (!point.ok) {
      throw point.reason === 'stale' ? staleFrame() : new ComputerError('invalid', 'the point is outside the last picture')
    }
    return { windowId: window.id, point: { x: point.x, y: point.y }, size }
  }

  private async screenshot(call: ComputerCall, window: WindowInfo, withElements: boolean): Promise<Partial<ElementList> & { images: ToolImage[]; blank?: boolean }> {
    const list = withElements ? await this.readElements(call, window) : undefined
    const picture = call.saveImage ? await this.keep(call, window, undefined) : { images: [] }
    return { ...picture, ...(list ? this.inPicture(call, window, list) : {}) }
  }

  private async zoom(call: ComputerCall, window: WindowInfo, frame: CaptureFrame | undefined, area: Rect): Promise<{ images: ToolImage[]; blank?: boolean }> {
    if (!call.saveImage) throw new ComputerError('no-images', 'the model cannot see images')
    const { width, height } = sizeOf(window)
    if (!frame || frame.window.width !== width || frame.window.height !== height) throw staleFrame()
    const { region, image } = frame
    const sx = region.width / image.width
    const sy = region.height / image.height
    const left = region.x + Math.floor(Math.max(0, area.x) * sx)
    const top = region.y + Math.floor(Math.max(0, area.y) * sy)
    const right = region.x + Math.ceil(Math.min(image.width, area.x + area.width) * sx)
    const bottom = region.y + Math.ceil(Math.min(image.height, area.y + area.height) * sy)
    if (!(right > left && bottom > top)) throw new ComputerError('invalid', 'the region is outside the last picture')
    return this.keep(call, window, { x: left, y: top, width: right - left, height: bottom - top })
  }

  /** Takes a picture. One of the whole window is what coordinates of the next call refer to; a closer look at a part is not. */
  private async keep(call: ComputerCall, window: WindowInfo, region: Rect | undefined): Promise<{ images: ToolImage[]; blank?: boolean }> {
    const capture: Capture = await this.captures.take(window.id, region, call.signal)
    const image = await call.saveImage!(capture.bytes, 'image/jpeg')
    if (!image) throw new DriverError('failed', 'the picture could not be read')
    if (!region) this.captures.setFrame(call.owner, { windowId: window.id, window: capture.window, region: capture.region, image: capture.image })
    return { images: [image], blank: capture.blank }
  }

  private async readElements(call: ComputerCall, window: WindowInfo): Promise<{ window: Size; elements: ElementInfo[]; complete: boolean; covered: boolean }> {
    const list = await this.deps.driver.call('window.elements', { windowId: window.id }, call.signal)
    this.captures.setNumbered(window.id, call.owner, list.elements)
    return list
  }

  private inPicture(call: ComputerCall, window: WindowInfo, list: { window: Size; elements: ElementInfo[]; complete: boolean; covered: boolean }): ElementList {
    const frame = this.captures.frame(window.id, call.owner)
    const usable = frame && frame.window.width === list.window.width && frame.window.height === list.window.height
    const elements = list.elements.map(({ rect, ...element }): ViewElement => {
      const shown = usable ? toImageRect(frame, rect) : null
      return shown ? { ...element, rect: shown } : element
    })
    return {
      elements: [...elements.filter(e => e.interactive), ...elements.filter(e => !e.interactive)],
      complete: list.complete,
      covered: list.covered
    }
  }

  /** Only tells the model more, so a failure here must not hide what the actions did. */
  private async openedSince(app: ResolvedApp, signal?: AbortSignal): Promise<WindowSummary[]> {
    try {
      const before = new Set(app.windows.map(w => w.id))
      const found = await this.registry.resolve(app.id, (await this.listWindows(signal)).windows, signal)
      return 'app' in found ? found.app.windows.filter(w => !before.has(w.id)).map(summarize) : []
    } catch {
      return []
    }
  }

  private async listWindows(signal?: AbortSignal): Promise<WindowList> {
    const list = await this.deps.driver.call('windows.list', {}, signal)
    const open = new Set(list.windows.map(w => w.id))
    this.captures.keepOnly(open)
    for (const [id, lock] of [...this.locks]) {
      if ([...lock.windows].some(window => open.has(window))) continue
      this.locks.delete(id)
      this.report(lock.owner)
    }
    return list
  }

  /** Logs what kind of thing was done, never what was typed, read or seen. */
  private async logged<T>(app: string, action: string, work: () => Promise<T>, outcome: () => string = () => 'done'): Promise<T> {
    const start = performance.now()
    const write = (result: string): void => this.deps.log(`${app} ${action} ${result} ${Math.round(performance.now() - start)} ms`)
    try {
      const value = await work()
      write(outcome())
      return value
    } catch (err) {
      write(`error ${describeError(err).code}`)
      throw err
    }
  }
}

function staleFrame(): ComputerError {
  return new ComputerError('stale', 'there is no picture of the window in its present size; take a new screenshot')
}

function sizeOf(window: WindowInfo): Size {
  return { width: window.bounds.width, height: window.bounds.height }
}

function summarize(window: WindowInfo): WindowSummary {
  return { id: window.id, title: window.title, minimized: window.minimized, dialog: window.modal, size: sizeOf(window) }
}

/** The requested window, else an open dialog, else the topmost window. */
function pickWindow(app: ResolvedApp, windowId: string | undefined): WindowInfo {
  if (windowId !== undefined) {
    const window = app.windows.find(w => w.id === windowId)
    if (!window) throw new ComputerError('no-window', `${app.name} has no window ${windowId}; it may have been closed`)
    if (window.minimized) throw new ComputerError('minimized', 'the window is minimized; ask the user to restore it')
    return window
  }
  const visible = app.windows.filter(w => !w.minimized)
  const window = visible.find(w => w.modal) ?? visible[0]
  if (window) return window
  if (app.windows.length > 0) throw new ComputerError('minimized', `all windows of ${app.name} are minimized; ask the user to restore one`)
  throw new ComputerError('no-window', `${app.name} has no open window`)
}

/** Follows a dialog to the window it belongs to. That one can be invisible and missing from the list. */
function rootOf(id: string, windows: WindowInfo[]): string {
  const seen = new Set<string>()
  let current = id
  while (!seen.has(current)) {
    seen.add(current)
    const owner = windows.find(w => w.id === current)?.owner
    if (!owner) break
    current = owner
  }
  return current
}
