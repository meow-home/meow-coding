import path from 'node:path'
import type { DesktopDriver, InstalledApp, WindowInfo } from './driver-protocol'
import { appIdFromExe, policyFor, strictestPolicy, type AppPolicy } from './tiers'

export const APPS_MAX_AGE_MS = 300_000
/** An unknown name reads the list again, since the app may just have been installed. */
const RETRY_AGE_MS = 30_000

const MAX_MATCHES = 5
const MIN_SIMILARITY = 0.5

interface InstalledEntry {
  id: string
  /** Executable, or empty for a Store app. */
  exe: string
  name: string
  /** Name in the Start menu. */
  shortcut: string
  launchId: string
}

export interface ResolvedApp {
  id: string
  name: string
  exe: string
  shortcut?: string
  /** Id that starts the app; absent when it is not in the Start menu. */
  launchId?: string
  /** Topmost first. */
  windows: WindowInfo[]
}

export interface AppRegistryOptions {
  driver: DesktopDriver
  isSelf: (exe: string, pid?: number) => boolean
  windowsDir: string
  now?: () => number
}

/** Finds the app behind a name. Names come from other programs: they are data, and never decide what an app may do. */
export class AppRegistry {
  private installed: InstalledEntry[] = []
  private readAt = -Infinity

  constructor(private options: AppRegistryOptions) {}

  /** Installed apps the user can decide about, without those that are always blocked. Always reads the list anew. */
  async list(): Promise<{ id: string; name: string }[]> {
    await this.refresh(0)
    const byId = new Map<string, { id: string; name: string }>()
    for (const { id, name, exe } of this.installed) {
      if (byId.has(id) || this.policy({ id, name, exe, windows: [] }, new Set()).blocked) continue
      byId.set(id, { id, name })
    }
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name))
  }

  async resolve(
    name: string, windows: WindowInfo[], signal?: AbortSignal
  ): Promise<{ app: ResolvedApp } | { matches: string[] }> {
    await this.refresh(APPS_MAX_AGE_MS, signal)
    let app = this.find(name, windows)
    if (!app && await this.refresh(RETRY_AGE_MS, signal)) app = this.find(name, windows)
    return app ? { app } : { matches: this.similar(name, windows) }
  }

  /** The strictest policy of the app and all its windows, which can reveal more than the shortcut does. */
  policy(app: ResolvedApp, denied: ReadonlySet<string>): AppPolicy {
    const { id, name, exe } = app
    const own = policyFor({ id, name, exe, self: exe !== '' && this.options.isSelf(exe) }, denied)
    return strictestPolicy([own, ...app.windows.map(w => this.windowPolicy(w, denied))])
  }

  /** The app a window belongs to. */
  ofWindow(window: WindowInfo, denied: ReadonlySet<string>): { id: string; name: string; policy: AppPolicy } {
    return { id: windowAppId(window), name: windowAppName(window), policy: this.windowPolicy(window, denied) }
  }

  private windowPolicy(window: WindowInfo, denied: ReadonlySet<string>): AppPolicy {
    return policyFor({
      id: windowAppId(window),
      name: windowAppName(window),
      exe: window.exe,
      originalName: window.originalName,
      product: window.product,
      publisher: window.publisher,
      console: window.console,
      self: this.options.isSelf(window.exe, window.pid)
    }, denied)
  }

  private get now(): number {
    return (this.options.now ?? Date.now)()
  }

  private async refresh(maxAge: number, signal?: AbortSignal): Promise<boolean> {
    if (this.now - this.readAt < maxAge) return false
    const { apps } = await this.options.driver.call('apps.installed', {}, signal)
    this.installed = installedEntries(apps, this.options.windowsDir)
    this.readAt = this.now
    return true
  }

  private candidates(windows: WindowInfo[]): ResolvedApp[] {
    const byId = new Map<string, WindowInfo[]>()
    for (const window of windows) {
      const id = windowAppId(window)
      byId.set(id, [...(byId.get(id) ?? []), window])
    }
    const known = new Set(this.installed.map(entry => entry.id))
    return [
      ...this.installed.map(entry => ({ ...entry, windows: byId.get(entry.id) ?? [] })),
      ...[...byId]
        .filter(([id]) => !known.has(id))
        .map(([id, own]) => ({ id, name: windowAppName(own[0]), exe: own[0].exe, windows: own }))
    ]
  }

  private find(name: string, windows: WindowInfo[]): ResolvedApp | undefined {
    const wanted = name.trim().toLowerCase()
    if (!wanted) return undefined
    const all = this.candidates(windows)
    const tests: Array<(app: ResolvedApp) => boolean> = [
      app => app.id === wanted,
      app => app.name.toLowerCase() === wanted || app.shortcut?.toLowerCase() === wanted,
      app => app.launchId?.toLowerCase() === wanted,
      app => app.exe !== '' && path.win32.basename(app.exe).toLowerCase() === wanted
    ]
    for (const test of tests) {
      const hits = all.filter(test)
      // Two apps can share a name; the running one is more likely meant.
      const hit = hits.find(app => app.windows.length > 0) ?? hits[0]
      if (hit) return hit
    }
    return undefined
  }

  private similar(name: string, windows: WindowInfo[]): string[] {
    const wanted = simplify(name)
    if (!wanted) return []
    const scored = this.candidates(windows).map(app => {
      const keys = [app.name, baseName(app.exe), packageName(app.id)]
      return { name: app.name, score: Math.max(...keys.map(key => similarity(wanted, simplify(key)))) }
    })
    const names = scored.filter(s => s.score >= MIN_SIMILARITY).sort((a, b) => b.score - a.score).map(s => s.name)
    return [...new Set(names)].slice(0, MAX_MATCHES)
  }
}

function baseName(exe: string): string {
  return path.win32.basename(exe, path.win32.extname(exe))
}

function windowAppId(window: WindowInfo): string {
  return window.appId?.includes('!') ? window.appId.toLowerCase() : appIdFromExe(window.exe)
}

function windowAppName(window: WindowInfo): string {
  return window.description?.trim() || baseName(window.exe)
}

function installedEntries(apps: InstalledApp[], windowsDir: string): InstalledEntry[] {
  const entries: InstalledEntry[] = []
  for (const app of apps) {
    if (app.appId.includes('!')) {
      entries.push({ id: app.appId.toLowerCase(), exe: '', name: app.name, shortcut: app.name, launchId: app.appId })
      continue
    }
    const exe = executableOf(app, windowsDir)
    if (!exe) continue
    // Such a shortcut opens one document of a shared program, and an approval covers the whole program.
    const shared = app.arguments && isInside(windowsDir, exe)
    const name = shared ? `${app.name} (${path.win32.basename(exe)})` : app.name
    entries.push({ id: appIdFromExe(exe), exe, name, shortcut: app.name, launchId: app.appId })
  }
  return entries
}

/** The program a shortcut starts; undefined for web links, documents and shell folders. */
function executableOf(app: InstalledApp, windowsDir: string): string | undefined {
  if (app.appId === 'Microsoft.Windows.Explorer') return path.win32.join(windowsDir, 'explorer.exe')
  if (!app.target || !/^[a-z]:\\.*\.exe$/i.test(app.target)) return undefined
  // Squirrel shortcuts start the updater, which starts the app next to it.
  const started = /--processStart[= ]+"?([^"\\/]+?\.exe)/i.exec(app.arguments ?? '')
  const updater = path.win32.basename(app.target).toLowerCase() === 'update.exe'
  return updater && started ? path.win32.join(path.win32.dirname(app.target), started[1]) : app.target
}

function isInside(dir: string, file: string): boolean {
  return file.toLowerCase().startsWith(`${dir.toLowerCase().replace(/\\+$/, '')}\\`)
}

/** `microsoft.windowscalculator_8wekyb3d8bbwe!app` → `windowscalculator`: English, whatever the display language. */
function packageName(id: string): string {
  return id.includes('!') ? id.split('_')[0].split('.').slice(1).join(' ') : ''
}

function simplify(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

/** 0 to 1: shared letter pairs, or one text inside the other. */
function similarity(a: string, b: string): number {
  if (!a || !b) return 0
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  const inside = short.length >= 3 && long.includes(short) ? 0.5 + short.length / long.length / 2 : 0
  const left = letterPairs(a)
  const right = letterPairs(b)
  const common = [...left].filter(pair => right.has(pair)).length
  return Math.max(inside, left.size + right.size ? (2 * common) / (left.size + right.size) : 0)
}

function letterPairs(text: string): Set<string> {
  return new Set(Array.from({ length: text.length - 1 }, (_, i) => text.slice(i, i + 2)))
}
