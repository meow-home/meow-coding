import type { ComputerTier, ToolImage } from '../../shared/types'
import type { AppRegistry } from './app-registry'
import type { Captures } from './captures'
import { toImageRect, toWindowPoint, type CaptureFrame } from './coords'
import { DriverError, type DesktopDriver, type DisplayInfo, type DriverMethods, type ElementInfo, type ScreenState, type ScreenWindow } from './driver-protocol'
import { ComputerError, describeError } from './errors'
import type { GrantStore } from './grants'
import { modifierCodes, parseChord } from './keys'
import { TIER_ALLOWS, TIER_RANK, lowerTier } from './tiers'
import type { Point, Rect, Size } from './types'

/** Longest wait for the screen to stand still before a picture. */
const SETTLE_MS = 900
const SETTLE_LOOK_MS = 300
const PICTURE_ATTEMPTS = 3
const MAX_CONTROLS = 40
export const MAX_WAIT_S = 30
export const MAX_HOLD_S = 5
/** The helper is ended after 10 s without an answer, and Stop should not wait for a long text. */
const TEXT_PART = 200
/** What Start may search for. Its search box also runs commands, which need other characters. */
const START_TEXT = /^(?!.*\s-)[\p{L}\p{M}\p{N} .+&'()-]{1,60}$/u

export type ScreenAction =
  | { type: 'click'; x: number; y: number; button?: 'left' | 'right' | 'middle'; count?: number; modifiers?: string[] }
  | { type: 'move'; x: number; y: number }
  | { type: 'drag'; x: number; y: number; toX: number; toY: number }
  | { type: 'scroll'; x: number; y: number; direction: 'up' | 'down' | 'left' | 'right'; amount?: number }
  | { type: 'type'; text: string }
  | { type: 'key'; key: string; repeat?: number; seconds?: number }
  | { type: 'wait'; seconds: number }
  | { type: 'screenshot' }
  | { type: 'zoom'; region: Rect }

export interface ScreenLine {
  type: ScreenAction['type']
  outcome: 'done' | 'error' | 'not executed'
  code?: string
  detail?: string
}

/** A control of the app in front. The point is its middle, in pixels of the last picture. */
export interface ScreenControlInfo extends Point {
  role: string
  name: string
  checked?: boolean
}

export interface ScreenResult {
  images: ToolImage[]
  /** The one the last picture shows. */
  display?: string
  displays: DisplayInfo[]
  /** Something in the picture is painted over. */
  masked: boolean
  /** App in front, if the session may use it. */
  front?: string
  /** Size of the last picture, unless it is a closer look at a part. */
  picture?: Size
  /** What can be clicked in the app in front, so that a model need not guess places from the picture. */
  controls?: ScreenControlInfo[]
}

export interface ScreenCall {
  owner: string
  saveImage?: (bytes: Uint8Array, mimeType: string) => Promise<ToolImage | null>
  signal?: AbortSignal
}

/** Shows on every monitor that Meow is in control, and how to stop it. */
export interface ControlOverlay {
  /** Fails when nothing could be shown; there is no control without it. */
  start(): Promise<void>
  update(summary: string): void
  /** The pointer presses where it is. */
  press(): void
  stop(): void
}

export interface ScreenControlDeps {
  driver: DesktopDriver
  overlay?: ControlOverlay
  /** Meow's own window. It would cover the apps, and Meow cannot operate it. */
  meowWindow?: { hide(): void; show(): void }
  /** The user pressed Esc. */
  onEscape?: (owner: string) => void
  log: (message: string) => void
}

interface Checks {
  denied(): ReadonlySet<string>
  hideOtherApps(): boolean
  /** Throws when another session uses the window in the background. */
  assertFree(window: ScreenWindow, windows: ScreenWindow[], owner: string): void
  changed(owner: string): void
}

interface Session {
  owner: string
  /** Windows that were minimized at the start, topmost first. */
  hidden: string[]
  display?: string
  frame?: { display: DisplayInfo; picture: CaptureFrame }
}

interface PictureOptions { region?: Rect; frame?: Session['frame']; settleMs: number }

type Input = Exclude<ScreenAction, { type: 'wait' | 'screenshot' | 'zoom' }>

const NEEDED: Record<Input['type'], ComputerTier> = { move: 'view', click: 'click', scroll: 'click', drag: 'full', type: 'full', key: 'full' }

/**
 * Full control: one session at a time has the real pointer and keyboard. Every
 * action is checked against the window it will reach, and the helper refuses it
 * if another window is there by then.
 */
export class ScreenControl {
  private session: Session | undefined
  /** Gives the computer back; the next session waits for it. */
  private ending: Promise<void> = Promise.resolve()

  constructor(
    private deps: ScreenControlDeps, private registry: AppRegistry, private grants: GrantStore, private captures: Captures, private checks: Checks
  ) {
    deps.driver.onEvent(event => {
      const owner = this.session?.owner
      if (!owner) return
      this.deps.log(`full control ended: ${event}`)
      this.stop(owner)
      if (event === 'escape') this.deps.onEscape?.(owner)
    })
  }

  holds(owner: string): boolean {
    return this.session?.owner === owner
  }

  /** Before the user is asked, so that nobody approves something that cannot start. */
  assertAvailable(owner: string): void {
    if (this.session && this.session.owner !== owner) throw new ComputerError('locked', 'another session controls the screen')
  }

  async start(call: ScreenCall): Promise<void> {
    this.assertAvailable(call.owner)
    if (this.session) return
    const session: Session = { owner: call.owner, hidden: [] }
    this.session = session
    const alive = (): void => {
      if (this.session !== session || call.signal?.aborted) throw new DriverError('aborted', 'stopped')
    }
    try {
      await this.ending
      alive()
      await this.deps.driver.call('control.start', {}, call.signal)
      alive()
      await this.deps.overlay?.start()
      alive()
      this.deps.meowWindow?.hide()
      if (this.checks.hideOtherApps()) {
        const { windows } = await this.state({})
        alive()
        const keep = windows.filter(window => this.isVisibleTo(window, session.owner)).map(window => window.id)
        session.hidden = (await this.deps.driver.call('windows.hide', { keep })).hidden
        alive()
      }
      this.checks.changed(session.owner)
      this.deps.log('full control started')
    } catch (err) {
      if (this.session === session) this.stop(session.owner)
      // It was stopped meanwhile, before the windows were known.
      else if (session.hidden.length) void this.deps.driver.call('windows.restore', { windowIds: session.hidden }).catch(() => {})
      throw err
    }
  }

  /** Without an owner: whichever session has control. */
  stop(owner = this.session?.owner): void {
    const session = this.session
    if (!session || !owner || session.owner !== owner) return
    this.session = undefined
    this.deps.overlay?.stop()
    this.checks.changed(owner)
    const { driver, meowWindow } = this.deps
    this.ending = (async () => {
      await driver.call('control.stop', {}).catch(() => {})
      if (session.hidden.length) await driver.call('windows.restore', { windowIds: session.hidden }).catch(() => {})
      meowWindow?.show()
    })()
  }

  async dispose(): Promise<void> {
    this.stop()
    await this.ending
  }

  async view(call: ScreenCall, request: { view: 'screenshot' | 'zoom' | 'displays'; display?: string; region?: Rect }): Promise<ScreenResult> {
    const session = this.current(call)
    if (request.view === 'displays') {
      const state = await this.state({}, call.signal)
      return { images: [], displays: state.displays, display: session.display, masked: false }
    }
    if (request.view === 'zoom') {
      if (!request.region) throw new ComputerError('invalid', 'zoom needs a region')
      return this.picture(call, session, { region: request.region, frame: session.frame, settleMs: 0 })
    }
    if (request.display !== undefined) session.display = request.display
    return this.picture(call, session, { settleMs: SETTLE_LOOK_MS })
  }

  /** Runs the actions until one fails, and ends with a picture of the result. */
  async act(call: ScreenCall, request: { actions: ScreenAction[]; summary: string }): Promise<ScreenResult & { lines: ScreenLine[] }> {
    const session = this.current(call)
    const { actions } = request
    if (actions.length === 0) throw new ComputerError('invalid', 'no actions given')
    this.deps.overlay?.update(request.summary)
    // Every coordinate in the list was chosen by looking at this picture.
    const { frame } = session
    const lines: ScreenLine[] = actions.map(action => ({ type: action.type, outcome: 'not executed' }))
    const images: ToolImage[] = []
    let last: ScreenResult | undefined
    for (const [i, action] of actions.entries()) {
      if (call.signal?.aborted) break
      const start = performance.now()
      const line = lines[i]
      last = undefined
      try {
        this.current(call)
        if (action.type === 'wait') await pause(Math.min(MAX_WAIT_S, Math.max(0, action.seconds)) * 1000, call.signal)
        else if (action.type === 'screenshot' || action.type === 'zoom') {
          last = await this.picture(call, session, action.type === 'zoom' ? { region: action.region, frame, settleMs: 0 } : { settleMs: SETTLE_MS })
          images.push(...last.images)
        } else await this.input(call, frame, action)
        line.outcome = 'done'
      } catch (err) {
        const { code, message } = describeError(err)
        Object.assign(line, { outcome: 'error', code, detail: message })
      }
      this.deps.log(`screen ${action.type} ${line.code ?? line.outcome} ${Math.round(performance.now() - start)} ms`)
      if (line.outcome === 'error') break
    }
    if (last) return { ...last, images, lines }
    try {
      // The screen is the user's again after Esc.
      this.current(call)
      last = await this.picture(call, session, { settleMs: SETTLE_MS })
      return { ...last, images: [...images, ...last.images], lines }
    } catch {
      // What the actions did matters more than the picture.
      return { images, displays: [], masked: false, lines }
    }
  }

  /** Starts or finds the app and puts its window in front. */
  async activate(owner: string, windowId: string, signal?: AbortSignal): Promise<boolean> {
    if (!this.holds(owner)) return false
    return (await this.deps.driver.call('window.activate', { windowId }, signal)).front
  }

  // ── One action ───────────────────────────────────────────────────────────

  private async input(call: ScreenCall, frame: Session['frame'], action: Input): Promise<void> {
    const { driver, overlay } = this.deps
    const { signal } = call
    if (action.type === 'key') {
      const chord = parseChord(action.key)
      if (typeof chord === 'string') throw new ComputerError('invalid', chord)
      const holdMs = Math.min(MAX_HOLD_S, action.seconds ?? 0) * 1000
      for (let i = 0; i < (action.repeat ?? 1); i++) {
        const expect = chord.system ? undefined : await this.keyboardTarget(call, start => {
          if (start && !chord.navigation) throw new ComputerError('tier', 'in Start only keys such as enter, escape and the arrows are allowed')
        })
        await driver.call('input.key', { codes: chord.codes, holdMs, ...(expect ? { expect } : {}) }, signal)
      }
      return
    }
    if (action.type === 'type') {
      const chars = [...action.text.replace(/\r\n?/g, '\n')]
      for (let i = 0; i < chars.length; i += TEXT_PART) {
        const expect = await this.keyboardTarget(call, start => {
          if (start && !START_TEXT.test(action.text)) throw new ComputerError('tier', 'in Start only the name of an app or setting may be typed')
        })
        await driver.call('input.text', { text: chars.slice(i, i + TEXT_PART).join(''), expect }, signal)
      }
      return
    }

    const from = { x: action.x, y: action.y }
    const points = action.type === 'drag' ? [from, { x: action.toX, y: action.toY }] : [from]
    const state = await this.state({})
    const places = points.map(point => toScreen(frame, point, state.displays))
    const { at, windows } = await this.state({ points: places.map(place => `${place.x},${place.y}`) }, signal)
    const needed: ComputerTier = action.type === 'click' && ((action.button ?? 'left') !== 'left' || action.modifiers?.length) ? 'full' : NEEDED[action.type]
    for (const id of at!) this.assertMay(call.owner, windows.find(window => window.id === id), windows, needed)
    const [place, end] = places
    await driver.call('input.mouse', { action: 'move', ...place }, signal)
    switch (action.type) {
      case 'click': {
        overlay?.press()
        const { button = 'left', count = 1, modifiers = [] } = action
        await driver.call('input.mouse', { action: 'click', ...place, button, count, modifiers: modifierCodes(modifiers), expect: at![0] }, signal)
        break
      }
      case 'drag':
        overlay?.press()
        await driver.call('input.mouse', { action: 'drag', ...place, toX: end.x, toY: end.y, expect: at![0], expectEnd: at![1] }, signal)
        break
      case 'scroll':
        await driver.call('input.mouse', { action: 'scroll', ...place, direction: action.direction, amount: action.amount ?? 3, expect: at![0] }, signal)
        break
    }
  }

  /** The window in front, if the session may type into it. */
  private async keyboardTarget(call: ScreenCall, check: (start: boolean) => void): Promise<string> {
    const { windows, foreground, password } = await this.state({ focus: true }, call.signal)
    const window = windows.find(w => w.id === foreground)
    this.assertMay(call.owner, window, windows, 'full')
    check(window!.shell === 'start')
    if (password) throw new DriverError('password', 'this is a password field')
    return window!.id
  }

  private assertMay(owner: string, window: ScreenWindow | undefined, windows: ScreenWindow[], needed: ComputerTier): void {
    if (!window) throw new ComputerError('stale', 'the window in this place cannot be identified; take a new screenshot')
    const { id, name, policy } = this.registry.ofWindow(window, this.checks.denied())
    if (policy.blocked) throw new ComputerError('blocked', policy.reason)
    if (window.elevated) throw new DriverError('elevated', `${name} runs as administrator`)
    const grant = this.grants.use(owner, id)
    const tier = grant ? lowerTier(grant.tier, policy.tier) : shellTier(window)
    if (!tier) throw new ComputerError('not-granted', `the user has not approved ${name} for this session`)
    if (TIER_RANK[needed] > TIER_RANK[tier]) {
      throw new ComputerError(policy.browser ? 'browser' : 'tier', window.shell && !grant
        ? 'the desktop and the taskbar can only be clicked and scrolled, unless File Explorer is approved'
        : `${name} can only ${TIER_ALLOWS[tier]}`)
    }
    this.checks.assertFree(window, windows, owner)
  }

  /** Whether the window may appear in pictures for the session. */
  private isVisibleTo(window: ScreenWindow, owner: string): boolean {
    const { id, policy } = this.registry.ofWindow(window, this.checks.denied())
    return !policy.blocked && (window.shell !== undefined || this.grants.list(owner).some(grant => grant.id === id))
  }

  // ── Pictures ─────────────────────────────────────────────────────────────

  private async picture(call: ScreenCall, session: Session, options: PictureOptions, attempt = 1): Promise<ScreenResult> {
    if (!call.saveImage) throw new ComputerError('no-images', 'the model cannot see images')
    const { windows, foreground, displays } = await this.state({ settleMs: options.settleMs }, call.signal)
    const front = windows.find(window => window.id === foreground)
    let display: DisplayInfo
    let area: Rect
    if (options.region) {
      const corner = { x: options.region.x + options.region.width - 1, y: options.region.y + options.region.height - 1 }
      const from = toScreen(options.frame, options.region, displays)
      const to = toScreen(options.frame, corner, displays)
      display = options.frame!.display
      area = { ...from, width: to.x - from.x + 1, height: to.y - from.y + 1 }
    } else {
      display = pickDisplay(displays, session.display, front && this.isVisibleTo(front, call.owner) && !front.shell ? front : undefined)
      area = display.bounds
    }
    const allow = windows.filter(window => this.isVisibleTo(window, call.owner)).map(window => window.id)
    const elements = front && !options.region ? await this.elementsOf(call, front, windows) : []
    const capture = await this.captures.takeScreen(area, allow, windows.map(window => window.id), call.signal)
    // Painted over, because nobody has decided about it yet.
    if (capture.changed && attempt < PICTURE_ATTEMPTS) return this.picture(call, session, { ...options, settleMs: SETTLE_MS }, attempt + 1)
    const image = await call.saveImage(capture.bytes, 'image/jpeg')
    if (!image) throw new DriverError('failed', 'the picture could not be read')
    const { bounds } = display
    const picture: CaptureFrame = {
      windowId: '', window: { width: bounds.width, height: bounds.height }, image: capture.image,
      region: { ...capture.region, x: capture.region.x - bounds.x, y: capture.region.y - bounds.y }
    }
    // A closer look does not change what coordinates mean.
    if (!options.region) session.frame = { display, picture }
    const controls = front ? inPicture(elements, front, bounds, picture) : []
    return {
      images: [image], display: display.id, displays, masked: capture.masked, ...(controls.length ? { controls } : {}),
      ...(options.region ? {} : { picture: capture.image }),
      ...(front && this.isVisibleTo(front, call.owner) ? { front: front.shell ?? this.registry.ofWindow(front, this.checks.denied()).name } : {})
    }
  }

  /** Only a help for the model, so it never fails the picture. */
  private async elementsOf(call: ScreenCall, window: ScreenWindow, windows: ScreenWindow[]): Promise<ElementInfo[]> {
    if (window.shell) return []
    try {
      this.assertMay(call.owner, window, windows, 'click')
      const { elements } = await this.deps.driver.call('window.elements', { windowId: window.id }, call.signal)
      // The helper has numbered them anew, and nobody is shown these numbers.
      this.captures.setNumbered(window.id, '', [])
      return elements
    } catch {
      return []
    }
  }

  private current(call: ScreenCall): Session {
    if (call.signal?.aborted) throw new DriverError('aborted', 'stopped')
    if (this.session?.owner !== call.owner) throw new ComputerError('no-control', 'this session does not control the screen')
    return this.session
  }

  private state(params: DriverMethods['screen.state']['params'], signal?: AbortSignal): Promise<ScreenState> {
    return this.deps.driver.call('screen.state', params, signal)
  }
}

/** Without an approval of their own, the parts of Windows that open and switch apps can be used as far as that needs. */
function shellTier(window: ScreenWindow): ComputerTier | undefined {
  return window.shell && (window.shell === 'start' ? 'full' : 'click')
}

function inPicture(elements: ElementInfo[], window: ScreenWindow, display: Rect, picture: CaptureFrame): ScreenControlInfo[] {
  const controls: ScreenControlInfo[] = []
  for (const { role, name, rect, interactive, enabled, password, checked } of elements) {
    if (!interactive || !enabled || password || !name.trim()) continue
    const shown = toImageRect(picture, { ...rect, x: window.bounds.x - display.x + rect.x, y: window.bounds.y - display.y + rect.y })
    if (!shown) continue
    controls.push({
      role, name, x: Math.floor(shown.x + shown.width / 2), y: Math.floor(shown.y + shown.height / 2), ...(checked !== undefined ? { checked } : {})
    })
    if (controls.length === MAX_CONTROLS) break
  }
  return controls
}

function pickDisplay(displays: DisplayInfo[], wanted: string | undefined, front: ScreenWindow | undefined): DisplayInfo {
  if (wanted !== undefined) {
    const display = displays.find(d => d.id === wanted)
    if (display) return display
    throw new ComputerError('invalid', `there is no display ${wanted}; there are ${displays.map(d => d.id).join(', ')}`)
  }
  if (front) {
    const x = front.bounds.x + front.bounds.width / 2
    const y = front.bounds.y + front.bounds.height / 2
    const under = displays.find(({ bounds: b }) => x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height)
    if (under) return under
  }
  return displays.find(d => d.primary) ?? displays[0]
}

/** Pixel of the last picture → physical pixel of the screen. */
function toScreen(frame: Session['frame'], point: Point, displays: DisplayInfo[]): Point {
  const stale = (): ComputerError => new ComputerError('stale', 'there is no picture of the screen as it is now; take a new screenshot')
  if (!frame) throw stale()
  const now = displays.find(d => d.id === frame.display.id)?.bounds
  if (!now || now.x !== frame.display.bounds.x || now.y !== frame.display.bounds.y) throw stale()
  const mapped = toWindowPoint(frame.picture, point, now)
  if (mapped.ok) return { x: now.x + mapped.x, y: now.y + mapped.y }
  throw mapped.reason === 'stale' ? stale() : new ComputerError('invalid', 'the point is outside the last picture')
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = (): void => {
      clearTimeout(timer)
      reject(new DriverError('aborted', 'stopped'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop)
      resolve()
    }, ms)
    signal?.addEventListener('abort', stop, { once: true })
  })
}
