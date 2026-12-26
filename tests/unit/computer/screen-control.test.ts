import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DriverError, type ScreenWindow } from '../../../src/main/computer/driver-protocol'
import type { ScreenAction } from '../../../src/main/computer/screen-control'
import { ComputerService, type ComputerCall } from '../../../src/main/computer/service'
import type { ComputerAccessRequest } from '../../../src/shared/types'
import { FakeDesktopDriver, fakeElement, fakeWindow } from '../../helpers/fake-desktop-driver'

const NOTEPAD = 'C:\\Windows\\notepad.exe'
const EXPLORER = 'C:\\Windows\\explorer.exe'
const at = (id: string, x: number, exe: string, extra: Partial<ScreenWindow> = {}): ScreenWindow =>
  ({ ...fakeWindow(id, exe), bounds: { x, y: 0, width: 200, height: 1000 }, ...extra })

let dir: string
let driver: FakeDesktopDriver
let service: ComputerService
let events: string[]
let asked: ComputerAccessRequest[]
let answer: boolean
let denied: string[]
let hideOtherApps: boolean
const onEscape = vi.fn()
const onChange = vi.fn()

const call = (owner = 's1', extra: Partial<ComputerCall> = {}): ComputerCall => ({
  owner,
  ask: async request => {
    asked.push(request)
    return answer
  },
  saveImage: async (_bytes, mimeType) => ({ path: 'saved.jpg', mimeType, width: 960, height: 540 }),
  ...extra
})
const control = (apps = ['Notepad'], owner = 's1') => service.requestAccess(call(owner), { apps, reason: 'test', fullControl: true })
const look = () => service.viewScreen(call(), { view: 'screenshot' })
const act = (actions: ScreenAction[], extra?: Partial<ComputerCall>) => service.actOnScreen(call('s1', extra), { actions, summary: 'Test' })
const inputs = () => driver.calls.filter(c => c.method.startsWith('input.')).map(c => c.params)
/** Pictures are half the size of the screen. */
const NOTE = { x: 50, y: 50 }
const CODE = { x: 150, y: 50 }
const VAULT = { x: 250, y: 50 }
const OTHER = { x: 350, y: 50 }
const DESKTOP = { x: 800, y: 50 }
const TASKBAR = { x: 800, y: 530 }

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'meow-screen-'))
  driver = new FakeDesktopDriver()
  driver.installed = [
    { appId: 'notepad', name: 'Notepad', target: NOTEPAD }, { appId: 'code', name: 'Code', target: 'C:\\Code\\Code.exe' },
    { appId: 'Microsoft.Windows.Explorer', name: 'File Explorer', target: '::{52205FD8}' }
  ]
  driver.windows = [at('1', 0, NOTEPAD), at('2', 200, 'C:\\Code\\Code.exe'), at('3', 400, 'C:\\K\\KeePass.exe'), at('4', 600, 'C:\\O\\other.exe')]
  driver.shell = [
    { ...at('8', 0, EXPLORER, { shell: 'taskbar' }), bounds: { x: 0, y: 1032, width: 1920, height: 48 } },
    { ...at('9', 0, EXPLORER, { shell: 'desktop' }), bounds: { x: 0, y: 0, width: 1920, height: 1080 } }
  ]
  driver.foreground = '1'
  driver.on('screen.capture', ({ path: file, region }) => {
    writeFileSync(file, 'jpeg')
    return { image: { width: region.width / 2, height: region.height / 2 }, region, masked: true, changed: false }
  })
  events = []
  asked = []
  answer = true
  denied = []
  hideOtherApps = true
  onEscape.mockClear()
  onChange.mockClear()
  service = new ComputerService({
    driver, settings: () => ({ enabled: true, deniedApps: denied, hideOtherApps }), isSelf: () => false, ownerTitle: () => undefined,
    windowsDir: 'C:\\Windows', captureDir: path.join(dir, 'captures'), log: () => {}, onEscape, onChange,
    controlOverlay: {
      start: async () => { events.push('border') }, update: text => { events.push(text) }, press: () => { events.push('press') }, stop: () => { events.push('no border') }
    },
    meowWindow: { hide: () => { events.push('hide Meow') }, show: () => { events.push('show Meow') } }
  })
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('start and end', () => {
  it('asks on one card, then shows the border before anything else happens', async () => {
    expect(await control()).toMatchObject({ fullControl: true, apps: [{ status: 'granted' }] })
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ fullControl: true, apps: [{ name: 'Notepad' }] })
    expect(events).toEqual(['border', 'hide Meow'])
    expect(driver.calls.find(c => c.method === 'windows.hide')!.params).toEqual({ keep: ['1', '8', '9'] })
    expect(onChange).toHaveBeenLastCalledWith('s1', { apps: [], fullControl: true })
  })

  it('asks again in the next turn, also when the apps are approved', async () => {
    await control()
    service.releaseOwner('s1')
    expect(await control()).toMatchObject({ fullControl: true })
    expect(asked[1].apps).toEqual([])
    await control()
    expect(asked).toHaveLength(2)
  })

  it('gives everything back at the end of the turn', async () => {
    await control()
    service.releaseOwner('s1')
    await vi.waitFor(() => expect(events.at(-1)).toBe('show Meow'))
    expect(driver.actions.slice(-2)).toEqual(['control.stop', 'windows.restore'])
    expect(driver.calls.at(-1)!.params).toEqual({ windowIds: ['77'] })
    expect(onChange).toHaveBeenLastCalledWith('s1', { apps: [], fullControl: false })
    await expect(act([{ type: 'type', text: 'x' }])).rejects.toMatchObject({ code: 'no-control' })
  })

  it('does not ask for control that could do nothing', async () => {
    const chrome = 'C:\\Chrome\\chrome.exe'
    driver.installed.push({ appId: 'chrome', name: 'Google Chrome', target: chrome })
    driver.windows.unshift(at('5', 0, chrome))
    const refused = await control(['Google Chrome'])
    expect(refused).toMatchObject({ fullControl: false, useless: true, apps: [{ status: 'view-only', tier: 'view', browser: true }] })
    expect(asked).toEqual([])
    expect(events).toEqual([])
    expect(await control(['Google Chrome', 'Notepad'])).toMatchObject({ fullControl: true })
    driver.foreground = '5'
    await look()
    const { lines } = await act([{ type: 'type', text: 'youtube.com' }])
    expect(lines[0].code).toBe('browser')
    service.releaseOwner('s1')
    // Notepad is still approved, so there is something to do.
    expect(await control(['Google Chrome'])).toMatchObject({ fullControl: true })
  })

  it('takes nothing without the user', async () => {
    answer = false
    expect(await control()).toMatchObject({ fullControl: false })
    expect((await service.requestAccess(call('s1', { ask: undefined }), { apps: ['Notepad'], reason: '', fullControl: true })).fullControl).toBe(false)
    expect(driver.actions).toEqual([])
    expect(events).toEqual([])
  })

  it('ends at once on Esc and stops the session', async () => {
    await control()
    driver.emit('escape')
    expect(events.at(-1)).toBe('no border')
    expect(service.controls('s1')).toBe(false)
    expect(onEscape).toHaveBeenCalledExactlyOnceWith('s1')
  })

  it('ends without stopping the session when the helper dies', async () => {
    await control()
    driver.emit('exited')
    expect(service.controls('s1')).toBe(false)
    expect(onEscape).not.toHaveBeenCalled()
  })

  it('belongs to one session', async () => {
    await control()
    await expect(control(['Notepad'], 's2')).rejects.toMatchObject({ code: 'locked' })
    expect(asked).toHaveLength(1)
    await expect(service.viewScreen(call('s2'), { view: 'screenshot' })).rejects.toMatchObject({ code: 'no-control' })
    service.releaseOwner('s2')
    expect(service.controls('s1')).toBe(true)
  })

  it('does not start without the border, or when another Meow has control', async () => {
    driver.on('control.start', () => { throw new DriverError('busy', 'another Meow') })
    await expect(control()).rejects.toMatchObject({ code: 'busy' })
    expect(service.controls('s1')).toBe(false)
    expect(events).not.toContain('hide Meow')
  })

  it('stays ended when it is stopped while it starts', async () => {
    let go!: () => void
    driver.on('control.start', () => new Promise(resolve => { go = () => resolve({}) }))
    const starting = control()
    await vi.waitFor(() => expect(go).toBeDefined())
    service.releaseOwner('s1')
    go()
    await expect(starting).rejects.toMatchObject({ code: 'aborted' })
    expect(service.controls('s1')).toBe(false)
    expect(events).not.toContain('border')
  })

  it('leaves other apps alone when the user wants that', async () => {
    hideOtherApps = false
    await control()
    expect(driver.actions).not.toContain('windows.hide')
  })
})

describe('pictures', () => {
  it('shows approved apps and the shell only', async () => {
    await control()
    expect(await look()).toMatchObject({ display: '1', masked: true, front: 'notepad' })
    expect(driver.calls.at(-1)!.params).toMatchObject({ allow: ['1', '8', '9'], region: { x: 0, y: 0, width: 1920, height: 1080 } })
  })

  it('decides again about a window that opens just before the picture', async () => {
    await control()
    let open = false
    driver.on('screen.capture', ({ path: file, region }) => {
      writeFileSync(file, 'jpeg')
      const changed = !open
      open = true
      if (changed) driver.shell.unshift(at('7', 0, 'C:\\Windows\\SystemApps\\S\\StartMenuExperienceHost.exe', { shell: 'start' }))
      return { image: { width: 960, height: 540 }, region, masked: false, changed }
    })
    expect((await look()).images).toHaveLength(1)
    const pictures = driver.calls.filter(c => c.method === 'screen.capture').map(c => c.params)
    expect(pictures.map(p => p.allow.includes('7'))).toEqual([false, true])
    expect(pictures[1].known).toEqual(expect.arrayContaining(['1', '2', '3', '4', '7', '8', '9']))
  })

  it('never shows a blocked app, even an approved one', async () => {
    await control()
    denied = [NOTEPAD.toLowerCase()]
    expect((await look()).front).toBeUndefined()
    expect(driver.calls.at(-1)!.params.allow).toEqual(['8', '9'])
  })

  it('zooms into the last picture', async () => {
    await control()
    await look()
    await service.viewScreen(call(), { view: 'zoom', region: { x: 10, y: 20, width: 100, height: 50 } })
    expect(driver.calls.at(-1)!.params.region).toEqual({ x: 21, y: 41, width: 199, height: 99 })
  })

  it('keeps coordinates on the whole screen after a closer look', async () => {
    await control()
    await look()
    const zoom = await service.viewScreen(call(), { view: 'zoom', region: { x: 10, y: 20, width: 100, height: 50 } })
    expect(zoom.picture).toBeUndefined()
    await act([{ type: 'click', ...NOTE }])
    expect(inputs()[0]).toEqual({ action: 'move', x: 101, y: 101 })
  })

  it('lists what can be clicked in the app in front, where it is in the picture', async () => {
    driver.windows[0].bounds = { x: 100, y: 40, width: 200, height: 1000 }
    driver.elements = [
      fakeElement(1, 'button', 'Save'), fakeElement(2, 'text', 'Label', { interactive: false }), fakeElement(3, 'button', 'Off', { enabled: false }),
      fakeElement(4, 'edit', 'Pin', { password: true }), fakeElement(5, 'button', 'Far away', { rect: { x: 5000, y: 0, width: 10, height: 10 } })
    ]
    await control()
    const { controls, picture } = await look()
    expect(picture).toEqual({ width: 960, height: 540 })
    expect(controls).toEqual([{ role: 'button', name: 'Save', x: 75, y: 27 }])
    await act([{ type: 'click', x: 75, y: 27 }])
    // In the middle of the button, which is at 110-190, 50-58 on the screen.
    expect(inputs()[0]).toEqual({ action: 'move', x: 151, y: 55 })
  })

  it('takes the picture although the controls cannot be read', async () => {
    driver.on('window.elements', () => { throw new DriverError('timeout', 'busy') })
    await control()
    const result = await look()
    expect(result.images).toHaveLength(1)
    expect(result.controls).toBeUndefined()
  })

  it('makes older element numbers of the window stale', async () => {
    await control()
    await service.view(call(), { app: 'Notepad', view: 'find' })
    await look()
    const { lines } = await service.act(call(), { app: 'Notepad', actions: [{ type: 'click', element: 1 }] })
    expect(lines[0].code).toBe('stale')
  })

  it('follows the app to its monitor, and maps points there', async () => {
    driver.displays = [
      { id: '1', bounds: { x: -1000, y: -200, width: 1000, height: 800 }, primary: false }, { id: '2', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, primary: true }
    ]
    driver.windows[0].bounds = { x: -900, y: -100, width: 500, height: 500 }
    await control()
    expect(await look()).toMatchObject({ display: '1' })
    const { lines } = await act([{ type: 'click', x: 100, y: 100 }])
    expect(lines[0].outcome).toBe('done')
    expect(inputs()[0]).toEqual({ action: 'move', x: -799, y: 1 })
    await service.viewScreen(call(), { view: 'screenshot', display: '2' })
    expect(driver.calls.at(-1)!.params.region.x).toBe(0)
    await expect(service.viewScreen(call(), { view: 'screenshot', display: '3' })).rejects.toMatchObject({ code: 'invalid' })
  })
})

describe('actions', () => {
  beforeEach(async () => {
    await control(['Notepad', 'Code'])
    await look()
    events = []
  })

  const codeOf = async (action: ScreenAction) => {
    const { lines } = await act([action])
    return lines[0].code ?? lines[0].outcome
  }

  it('moves, shows the press, clicks the window it checked, and ends with a picture', async () => {
    const result = await act([{ type: 'click', ...NOTE, count: 2 }])
    expect(result.lines).toEqual([{ type: 'click', outcome: 'done' }])
    expect(result.images).toHaveLength(1)
    expect(events).toEqual(['Test', 'press'])
    expect(inputs()).toEqual([
      { action: 'move', x: 101, y: 101 }, { action: 'click', x: 101, y: 101, button: 'left', count: 2, modifiers: [], expect: '1' }
    ])
  })

  it('checks the app under the point', async () => {
    expect(await codeOf({ type: 'click', ...CODE })).toBe('done')
    expect(await codeOf({ type: 'click', ...CODE, button: 'right' })).toBe('tier')
    expect(await codeOf({ type: 'click', ...CODE, modifiers: ['ctrl'] })).toBe('tier')
    expect(await codeOf({ type: 'click', ...VAULT })).toBe('blocked')
    expect(await codeOf({ type: 'move', ...OTHER })).toBe('not-granted')
    expect(await codeOf({ type: 'drag', ...NOTE, toX: CODE.x, toY: CODE.y })).toBe('tier')
    driver.windows[0].elevated = true
    expect(await codeOf({ type: 'click', ...NOTE })).toBe('elevated')
  })

  it('checks the app in front before each key', async () => {
    expect(await codeOf({ type: 'type', text: 'hi' })).toBe('done')
    expect(inputs().at(-1)).toEqual({ text: 'hi', expect: '1' })
    expect(await codeOf({ type: 'key', key: 'ctrl+s' })).toBe('done')
    driver.password = true
    expect(await codeOf({ type: 'type', text: 'hi' })).toBe('password')
    driver.password = false
    for (const [id, code] of [['2', 'tier'], ['3', 'blocked'], ['4', 'not-granted'], ['0', 'stale']]) {
      driver.foreground = id
      expect(await codeOf({ type: 'key', key: 'enter' })).toBe(code)
    }
    expect(await codeOf({ type: 'key', key: 'win' })).toBe('done')
    expect(await codeOf({ type: 'key', key: 'win+r' })).toBe('invalid')
  })

  it('checks again within a long text', async () => {
    driver.on('input.text', () => { driver.foreground = '4'; return {} })
    expect(await codeOf({ type: 'type', text: 'x'.repeat(500) })).toBe('not-granted')
    expect(inputs()).toHaveLength(1)
  })

  it('may click the desktop and the taskbar, and do more once File Explorer is approved', async () => {
    expect(await codeOf({ type: 'click', ...TASKBAR })).toBe('done')
    expect(await codeOf({ type: 'click', ...DESKTOP, count: 2 })).toBe('done')
    expect(await codeOf({ type: 'click', ...DESKTOP, button: 'right' })).toBe('tier')
    await service.requestAccess(call(), { apps: ['File Explorer'], reason: '' })
    expect(await codeOf({ type: 'click', ...DESKTOP, button: 'right' })).toBe('done')
    denied = [EXPLORER.toLowerCase()]
    expect(await codeOf({ type: 'click', ...DESKTOP })).toBe('blocked')
  })

  it('types only names into Start, never a command', async () => {
    driver.shell.unshift(at('7', 1200, 'C:\\Windows\\SystemApps\\S\\SearchHost.exe', { shell: 'start' }))
    driver.foreground = '7'
    for (const text of ['Notepad++', 'Máy tính', 'Paint 3D']) expect(await codeOf({ type: 'type', text })).toBe('done')
    expect(await codeOf({ type: 'key', key: 'enter' })).toBe('done')
    for (const text of ['cmd /c del x', 'powershell -c x', 'a\n', 'C:\\x.exe', 'https://x.y']) expect(await codeOf({ type: 'type', text }), text).toBe('tier')
    for (const key of ['ctrl+v', 'a']) expect(await codeOf({ type: 'key', key })).toBe('tier')
  })

  it('needs a picture of the present screen', async () => {
    driver.displays = [{ id: '1', bounds: { x: 0, y: 0, width: 1280, height: 720 }, primary: true }]
    expect(await codeOf({ type: 'click', ...NOTE })).toBe('stale')
  })

  it('uses the picture from before the call for the whole list, and stops at the first failure', async () => {
    const result = await act([{ type: 'screenshot' }, { type: 'click', ...NOTE }, { type: 'click', ...VAULT }, { type: 'type', text: 'x' }])
    expect(result.lines.map(line => line.outcome)).toEqual(['done', 'done', 'error', 'not executed'])
    expect(result.images).toHaveLength(2)
  })

  it('takes no picture after the user has ended it', async () => {
    driver.on('input.key', () => { driver.emit('escape'); throw new DriverError('stopped', 'ended') })
    const before = driver.actions.filter(m => m === 'screen.capture').length
    const result = await act([{ type: 'key', key: 'enter' }, { type: 'key', key: 'enter' }])
    expect(result.lines.map(line => line.code ?? line.outcome)).toEqual(['stopped', 'not executed'])
    expect(result.images).toEqual([])
    expect(driver.actions.filter(m => m === 'screen.capture')).toHaveLength(before)
  })

  it('takes no second picture after one at the end', async () => {
    expect((await act([{ type: 'wait', seconds: 0 }, { type: 'screenshot' }])).images).toHaveLength(1)
  })

  it('does not reach a window another session works in', async () => {
    service.releaseOwner('s1')
    await service.requestAccess(call('s2'), { apps: ['Notepad'], reason: '' })
    await service.view(call('s2'), { app: 'Notepad', view: 'find' })
    await control(['Notepad'])
    await look()
    expect(await codeOf({ type: 'click', ...NOTE })).toBe('locked')
  })

  it('does not take its own input for the user\'s', async () => {
    driver.idleMs = 0
    await service.view(call(), { app: 'Notepad', view: 'find' })
    const { lines } = await service.act(call(), { app: 'Notepad', actions: [{ type: 'click', element: 1 }] })
    expect(lines[0].outcome).toBe('done')
  })
})
