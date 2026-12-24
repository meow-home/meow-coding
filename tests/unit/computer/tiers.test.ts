import { describe, expect, it } from 'vitest'
import { appIdFromExe, createSelfCheck, policyFor, type AppFacts } from '../../../src/main/computer/tiers'

const none = new Set<string>()

function app(exe: string, extra: Partial<AppFacts> = {}): AppFacts {
  return { id: `c:\\apps\\${exe.toLowerCase()}`, name: exe, exe: `C:\\Apps\\${exe}`, ...extra }
}

const store = (id: string): AppFacts => ({ id, name: id, exe: '' })

function tier(facts: AppFacts): string {
  const policy = policyFor(facts, none)
  return policy.blocked ? 'blocked' : policy.tier
}

function warning(facts: AppFacts): string | undefined {
  const policy = policyFor(facts, none)
  return policy.blocked ? undefined : policy.warning
}

describe('policyFor', () => {
  it.each(['chrome.exe', 'msedge.exe', 'firefox.exe', 'brave.exe', 'MSEDGE_PROXY.EXE', 'Exodus.exe'])('%s is view only', exe => {
    expect(tier(app(exe))).toBe('view')
  })

  it.each(['WindowsTerminal.exe', 'powershell.exe', 'cmd.exe', 'Code.exe', 'Cursor.exe', 'devenv.exe', 'idea64.exe'])('%s is click only', exe => {
    expect(tier(app(exe))).toBe('click')
  })

  it('puts a JetBrains product it does not know at click', () => {
    expect(tier(app('newide64.exe', { publisher: 'JetBrains s.r.o.' }))).toBe('click')
  })

  it.each(['notepad.exe', 'EXCEL.EXE', 'explorer.exe', 'Spotify.exe'])('%s is full', exe => {
    expect(tier(app(exe))).toBe('full')
  })

  it.each(['KeePass.exe', 'KeePassXC.exe', '1Password.exe', 'Bitwarden.exe', 'SecHealthUI.exe', 'consent.exe',
    'CredentialUIBroker.exe', 'LogonUI.exe', 'Meow Coding.exe'])('%s is blocked', exe => {
    expect(tier(app(exe))).toBe('blocked')
  })

  it('recognizes Store apps by package, without an executable', () => {
    expect(tier(store('Microsoft.WindowsTerminal_8wekyb3d8bbwe!App'))).toBe('click')
    expect(tier(store('Microsoft.SecHealthUI_8wekyb3d8bbwe!SecHealthUI'))).toBe('blocked')
    expect(tier(store('Microsoft.WindowsCalculator_8wekyb3d8bbwe!App'))).toBe('full')
  })

  it('takes the stricter result when file name and original name disagree', () => {
    expect(tier(app('notes.exe', { originalName: 'chrome.exe' }))).toBe('view')
    expect(tier(app('chrome.exe', { originalName: 'notes.exe' }))).toBe('view')
    expect(tier(app('code.exe', { originalName: 'KeePass.exe' }))).toBe('blocked')
    // Windows adds .mui to the original name of localized system files.
    expect(tier(app('notes.exe', { originalName: 'Cmd.Exe.MUI' }))).toBe('click')
  })

  it('treats any console window as a terminal', () => {
    expect(tier(app('node.exe', { console: true }))).toBe('click')
    expect(tier(app('chrome.exe', { console: true }))).toBe('view')
  })

  it('blocks Meow itself and apps the user denied', () => {
    expect(policyFor(app('electron.exe', { self: true }), none)).toMatchObject({ blocked: true })
    expect(policyFor(app('renamed.exe', { product: 'Meow Coding' }), none)).toMatchObject({ blocked: true })
    const notepad = app('notepad.exe')
    expect(policyFor(notepad, new Set([notepad.id]))).toMatchObject({ blocked: true })
  })

  it('warns about apps that reach beyond their own window', () => {
    expect(warning(app('explorer.exe'))).toBe('Can open, change or delete any file.')
    for (const exe of ['SystemSettings.exe', 'regedit.exe', 'control.exe', 'mmc.exe']) {
      expect(warning(app(exe))).toBe('Can change system settings.')
    }
    for (const exe of ['WindowsTerminal.exe', 'Code.exe']) expect(warning(app(exe))).toBe('A click can run code.')
    expect(warning(app('notepad.exe'))).toBeUndefined()
  })
})

describe('appIdFromExe', () => {
  it('ignores case and slashes', () => {
    expect(appIdFromExe('C:/Windows/Notepad.exe')).toBe('c:\\windows\\notepad.exe')
  })

  it('survives an update of an app that installs each version in its own folder', () => {
    expect(appIdFromExe('C:\\L\\Discord\\app-1.0.9\\Discord.exe')).toBe('c:\\l\\discord\\discord.exe')
  })
})

describe('createSelfCheck', () => {
  const isSelf = createSelfCheck({
    execPath: 'E:\\meow\\node_modules\\electron\\dist\\electron.exe',
    pid: 42,
    projectName: dir => (dir.toLowerCase() === 'd:\\worktree' ? 'meow-coding' : 'other-app')
  })

  it('matches this process and its executable', () => {
    expect(isSelf('C:\\anything.exe', 42)).toBe(true)
    expect(isSelf('e:\\MEOW\\node_modules\\electron\\dist\\electron.exe', 7)).toBe(true)
  })

  it('matches a development build from another checkout, but not other Electron apps', () => {
    expect(isSelf('D:\\worktree\\node_modules\\electron\\dist\\electron.exe', 7)).toBe(true)
    expect(isSelf('D:\\other\\node_modules\\electron\\dist\\electron.exe', 7)).toBe(false)
    expect(isSelf('C:\\Apps\\Slack.exe', 7)).toBe(false)
  })
})
