import path from 'node:path'
import type { ComputerTier } from '../../shared/types'

export interface AppFacts {
  /** Executable path in the form of `appIdFromExe`, or the app id of a Store app. */
  id: string
  name: string
  /** Empty for a Store app that is not running. */
  exe: string
  /** From the version resource; survives renaming the file. */
  originalName?: string
  product?: string
  publisher?: string
  /** The window is a classic console, whichever program runs in it. */
  console?: boolean
  /** The app is Meow, see `createSelfCheck`. */
  self?: boolean
}

export type AppPolicy = { blocked: true; reason: string } | {
  blocked: false
  tier: ComputerTier
  warning?: string
  /** A web browser: what it shows is operated with the `browser_*` tools instead. */
  browser?: true
}

interface Rule {
  policy: AppPolicy
  /** Executable names without extension. */
  exe: string[]
  /** Store package names without the publisher suffix. */
  packages?: string[]
}

export const TIER_RANK: Record<ComputerTier, number> = { view: 0, click: 1, full: 2 }

export const TIER_ALLOWS: Record<ComputerTier, string> = {
  view: 'be viewed, not operated',
  click: 'be viewed, clicked and scrolled, not typed into',
  full: 'be operated'
}

export function lowerTier(a: ComputerTier, b: ComputerTier): ComputerTier {
  return TIER_RANK[a] <= TIER_RANK[b] ? a : b
}

const RUNS_CODE = 'A click can run code.'

const SELF: AppPolicy = { blocked: true, reason: 'Meow cannot control itself.' }
const CLICK: AppPolicy = { blocked: false, tier: 'click', warning: RUNS_CODE }
const FULL: AppPolicy = { blocked: false, tier: 'full' }

const RULES: Rule[] = [
  { policy: SELF, exe: ['meow coding', 'meow-coding'] },
  {
    policy: { blocked: true, reason: 'This app is protected and cannot be controlled.' },
    exe: [
      '1password', 'bitwarden', 'dashlane', 'enpass', 'keepass', 'keepass2', 'keepassxc', 'keeperpasswordmanager',
      'lastpass', 'nordpass', 'proton pass', 'protonpass', 'roboform', 'robotaskbaricon', 'stickypassword',
      'consent', 'credentialuibroker', 'credwiz', 'lockapp', 'logonui', 'sechealthui', 'securityhealthhost',
      'securityhealthsystray'
    ],
    packages: [
      'microsoft.sechealthui', 'microsoft.windows.sechealthui', 'microsoft.lockapp', 'microsoft.credentialuibroker',
      'agilebits.1password', '8bitsolutionsllc.bitwardendesktop', 'keepersecurityinc.keeper', 'sinewsoftwaresystems.enpass'
    ]
  },
  {
    policy: { blocked: false, tier: 'view', browser: true },
    exe: [
      'arc', 'brave', 'browser', 'chrome', 'chrome_proxy', 'chromium', 'coccoc', 'comet', 'dia', 'duckduckgo', 'firefox',
      'floorp', 'iexplore', 'librewolf', 'msedge', 'msedge_proxy', 'opera', 'opera_gx', 'thorium', 'tor', 'vivaldi',
      'waterfox', 'zen'
    ],
    packages: ['thebrowsercompany.arc', 'mozilla.firefox', 'duckduckgo.desktopbrowser', 'microsoft.microsoftedge']
  },
  {
    policy: { blocked: false, tier: 'view' },
    exe: [
      // Trading and crypto (terminal64 is MetaTrader, tws is Interactive Brokers)
      'atomic wallet', 'atomicwallet', 'binance', 'bitcoin-qt', 'coinbase', 'electrum', 'exodus', 'ibgateway', 'ledger live',
      'ledger wallet', 'metatrader', 'ninjatrader', 'terminal64', 'thinkorswim', 'tradingview', 'trezor suite', 'tws'
    ],
    packages: ['tradingview.desktop']
  },
  {
    policy: CLICK,
    exe: [
      // Terminals
      'alacritty', 'bash', 'cmd', 'conemu', 'conemu64', 'conhost', 'git-bash', 'hyper', 'kitty', 'mintty', 'mobaxterm',
      'openconsole', 'powershell', 'powershell_ise', 'putty', 'pwsh', 'securecrt', 'tabby', 'termius', 'ubuntu', 'warp',
      'wezterm-gui', 'windowsterminal', 'wsl', 'wslhost', 'wt',
      // Editors and IDEs
      'antigravity', 'atom', 'code', 'code - insiders', 'cursor', 'devenv', 'eclipse', 'emacs', 'gvim', 'kiro', 'neovide',
      'notepad++', 'nvim-qt', 'positron', 'rstudio', 'sublime_text', 'trae', 'vscodium', 'windsurf', 'zed',
      'clion64', 'datagrip64', 'dataspell64', 'fleet', 'goland64', 'idea', 'idea64', 'phpstorm64', 'pycharm', 'pycharm64',
      'rider64', 'rubymine64', 'rustrover64', 'studio64', 'webstorm64'
    ],
    packages: [
      'microsoft.windowsterminal', 'microsoft.windowsterminalpreview', 'microsoft.powershell', 'microsoft.powershellpreview',
      'canonicalgrouplimited.ubuntu', 'microsoftcorporationii.windowssubsystemforlinux', 'thedebianproject.debiangnulinux'
    ]
  },
  {
    policy: { blocked: false, tier: 'full', warning: 'Can open, change or delete any file.' },
    exe: ['explorer'],
    packages: ['microsoft.windows.explorer']
  },
  {
    policy: { blocked: false, tier: 'full', warning: 'Can change system settings.' },
    exe: ['control', 'mmc', 'msconfig', 'regedit', 'regedt32', 'systempropertiesadvanced', 'systemsettings', 'taskmgr'],
    packages: ['windows.immersivecontrolpanel', 'microsoft.windows.controlpanel']
  }
]

const byExe = new Map(RULES.flatMap(r => r.exe.map(name => [name, r.policy] as const)))
const byPackage = new Map(RULES.flatMap(r => (r.packages ?? []).map(name => [name, r.policy] as const)))

function baseName(file: string): string {
  return path.win32.basename(file).toLowerCase().replace(/\.mui$/, '').replace(/\.exe$/, '')
}

function strictness(policy: AppPolicy): number {
  if (policy.blocked) return 4
  return (policy.tier === 'view' ? 3 : policy.tier === 'click' ? 2 : 1) + (policy.warning ? 0.5 : 0)
}

export function strictestPolicy(policies: AppPolicy[]): AppPolicy {
  return policies.reduce((a, b) => (strictness(b) > strictness(a) ? b : a), FULL)
}

/** What a session may do with an app. Every fact that matches a rule counts, and the strictest rule wins. */
export function policyFor(app: AppFacts, denied: ReadonlySet<string>): AppPolicy {
  if (app.self) return SELF
  if (denied.has(app.id)) return { blocked: true, reason: 'The user has blocked this app in Settings.' }
  return strictestPolicy([
    byExe.get(baseName(app.exe)),
    byExe.get(baseName(app.originalName ?? '')),
    byExe.get(app.product?.toLowerCase() ?? ''),
    app.id.includes('!') ? byPackage.get(app.id.toLowerCase().split('_')[0]) : undefined,
    /^jetbrains\b/i.test(app.publisher ?? '') ? CLICK : undefined,
    app.console ? CLICK : undefined
  ].filter((p): p is AppPolicy => p !== undefined))
}

/**
 * Stable identity of a desktop app. Squirrel installs each version in its own
 * `app-<version>` folder, which would otherwise end an approval at every update.
 */
export function appIdFromExe(exe: string): string {
  return path.win32.normalize(exe).toLowerCase().replace(/\\app-\d[^\\]*\\/, '\\')
}

/**
 * Recognizes Meow by process and by path. Development builds all run as
 * `electron.exe`, so one from another checkout is recognized by its project.
 */
export function createSelfCheck(own: {
  execPath: string
  pid: number
  /** `name` in the package.json of a folder. */
  projectName: (dir: string) => string | undefined
}): (exe: string, pid?: number) => boolean {
  const self = appIdFromExe(own.execPath)
  return (exe, pid) => {
    if (pid === own.pid || appIdFromExe(exe) === self) return true
    const project = /^(.+)\\node_modules\\electron\\dist\\electron\.exe$/i.exec(path.win32.normalize(exe))
    return project !== null && own.projectName(project[1]) === 'meow-coding'
  }
}
