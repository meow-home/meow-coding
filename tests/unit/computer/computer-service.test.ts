import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DriverError } from '../../../src/main/computer/driver-protocol'
import { ComputerService, type ComputerAction, type ComputerCall } from '../../../src/main/computer/service'
import type { ComputerAccessRequest } from '../../../src/shared/types'
import { FakeDesktopDriver, fakeElement, fakeWindow } from '../../helpers/fake-desktop-driver'

const NOTEPAD = 'C:\\Windows\\notepad.exe'
const CHROME = 'C:\\Chrome\\chrome.exe'
const CODE = 'C:\\Code\\Code.exe'
const KEEPASS = 'C:\\KeePass\\KeePass.exe'

let dir: string
let driver: FakeDesktopDriver
let service: ComputerService
let logs: string[]
let enabled: boolean
let denied: string[]
let asked: ComputerAccessRequest[]
let answer: boolean

const call = (owner = 's1', extra: Partial<ComputerCall> = {}): ComputerCall => ({
  owner,
  ask: async request => {
    asked.push(request)
    return answer
  },
  saveImage: async (_bytes, mimeType) => ({ path: 'saved.jpg', mimeType, width: 800, height: 600 }),
  ...extra
})

async function grant(app: string, owner = 's1'): Promise<void> {
  const { apps: [result] } = await service.requestAccess(call(owner), { apps: [app], reason: 'test' })
  expect(result.status).toBe('granted')
  driver.calls = []
}

const act = (actions: ComputerAction[], extra: Partial<ComputerCall> = {}, app = 'Notepad') =>
  service.act(call('s1', extra), { app, actions })

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'meow-computer-'))
  driver = new FakeDesktopDriver()
  driver.installed = [
    { appId: 'notepad', name: 'Notepad', target: NOTEPAD },
    { appId: 'Chrome', name: 'Google Chrome', target: CHROME, arguments: '--source-shortcut-location=start-menu' },
    { appId: 'code', name: 'Visual Studio Code', target: CODE },
    { appId: 'keepass', name: 'KeePass', target: KEEPASS },
    { appId: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App', name: 'Máy tính' },
    { appId: 'Microsoft.Windows.Explorer', name: 'File Explorer', target: '::{52205FD8-5DFB-447D-801A-D0B52F2E83E1}' },
    { appId: 'com.squirrel.Chat.Chat', name: 'Chat', target: 'C:\\L\\Chat\\Update.exe', arguments: '--processStart Chat.exe' },
    { appId: 'mmc.events', name: 'Event Viewer', target: 'C:\\Windows\\System32\\mmc.exe', arguments: 'eventvwr.msc' },
    { appId: 'https://example.com', name: 'Notepad Help', target: 'https://example.com' }
  ]
  driver.windows = [
    fakeWindow('1', NOTEPAD), fakeWindow('2', CHROME), fakeWindow('3', CODE), fakeWindow('4', KEEPASS), fakeWindow('5', NOTEPAD)
  ]
  driver.elements = [fakeElement(1, 'button', 'Save'), fakeElement(2, 'edit', 'Secret plan'), fakeElement(3, 'text', 'Ready', { interactive: false })]
  driver.on('window.capture', params => {
    writeFileSync(params.path, 'jpeg')
    const region = params.region ?? { x: 0, y: 0, width: 800, height: 600 }
    return { image: { width: region.width / 2, height: region.height / 2 }, window: { width: 800, height: 600 }, region, blank: false }
  })
  logs = []
  enabled = true
  denied = []
  asked = []
  answer = true
  service = new ComputerService({
    driver,
    settings: () => ({ enabled, deniedApps: denied }),
    isSelf: exe => exe.includes('Meow'),
    ownerTitle: owner => `Title of ${owner}`,
    windowsDir: 'C:\\Windows',
    captureDir: dir,
    log: message => logs.push(message)
  })
})

afterEach(async () => {
  await service.dispose()
  rmSync(dir, { recursive: true, force: true })
})

describe('order of checks', () => {
  const click: ComputerAction[] = [{ type: 'click', element: 1 }]
  const failure = async (promise: Promise<unknown>): Promise<string> => {
    const error = await promise.then(() => { throw new Error('did not fail') }, err => err)
    return error.code
  }

  it('checks each condition before the next one', async () => {
    // Everything is wrong at first; one obstacle is removed at a time.
    await grant('Notepad', 's2')
    await service.act(call('s2'), { app: 'Notepad', windowId: '1', actions: click })
    driver.calls = []
    enabled = false
    denied = ['c:\\windows\\notepad.exe']
    driver.foreground = '1'
    driver.idleMs = 0
    const run = (app = 'Notepad', owner = 's1', actions = click) => service.act(call(owner), { app, windowId: '1', actions })

    expect(await failure(run('Nonsense', ''))).toBe('off')
    enabled = true
    expect(await failure(run('Nonsense', ''))).toBe('no-owner')
    expect(await failure(run('Nonsense'))).toBe('unknown-app')
    expect(await failure(run())).toBe('blocked')
    denied = []
    expect(await failure(run())).toBe('not-granted')
    await grant('Notepad')
    // Same file, but the window turns out to be a console.
    driver.windows[0].console = true
    expect(await failure(run('Notepad', 's1', [{ type: 'type', element: 2, text: 'x' }]))).toBe('tier')
    driver.windows[0].console = false
    expect(await failure(run())).toBe('locked')
    service.releaseOwner('s2')
    expect(await failure(run())).toBe('user-has-app')
    expect(driver.actions).toEqual([])
    driver.idleMs = 2_000
    expect((await run()).lines[0].outcome).toBe('done')
    expect(driver.actions).toEqual(['window.invoke'])
  })

  it('lets the user keep a window without stopping a look at it', async () => {
    await grant('Notepad')
    driver.foreground = '1'
    driver.idleMs = 0
    await service.view(call(), { app: 'Notepad', windowId: '1', view: 'screenshot' })
    expect(driver.actions).toEqual(['window.elements', 'window.capture'])
  })

  it('counts a dialog of the window as the same place', async () => {
    await grant('Notepad')
    driver.windows.unshift(fakeWindow('9', NOTEPAD, { owner: '1', modal: true }))
    driver.foreground = '9'
    driver.idleMs = 0
    expect(await failure(service.act(call(), { app: 'Notepad', windowId: '1', actions: click }))).toBe('user-has-app')
  })

  it('never reaches a window of another app', async () => {
    await grant('Notepad')
    expect(await failure(service.act(call(), { app: 'Notepad', windowId: '4', actions: click }))).toBe('no-window')
    expect(await failure(service.view(call(), { app: 'Notepad', windowId: '4', view: 'screenshot' }))).toBe('no-window')
    expect(driver.actions).toEqual([])
  })
})

describe('overlay', () => {
  let events: unknown[]

  beforeEach(() => {
    events = []
    service.deps.overlay = {
      show: (owner, target) => events.push(['show', owner, target.windowId, target.summary]),
      point: async (owner, _target, at) => { events.push(['point', owner, at, driver.actions.length]) },
      press: owner => events.push(['press', owner, driver.actions.length]),
      hide: owner => events.push(['hide', owner]),
      dispose: () => {}
    }
  })

  it('points at the target before each action, and goes away with the window', async () => {
    driver.elements[1].rect = { x: 100, y: 40, width: 50, height: 20 }
    await grant('Notepad')
    await service.view(call(), { app: 'Notepad', windowId: '1', view: 'screenshot' })
    events = []
    const looks = driver.actions.length
    await service.act(call(), {
      app: 'Notepad', windowId: '1', summary: 'Save it',
      actions: [{ type: 'type', element: 2, text: 'x' }, { type: 'click', x: 10, y: 20 }, { type: 'menu', path: ['File'] }]
    })
    service.releaseOwner('s1')
    expect(events).toEqual([
      ['show', 's1', '1', 'Save it'],
      ['point', 's1', { x: 125, y: 50 }, looks],
      ['point', 's1', { x: 21, y: 41 }, looks + 1],
      ['press', 's1', looks + 1],
      ['hide', 's1']
    ])
  })

  it('shows nothing for a window the session may not use', async () => {
    await expect(act([{ type: 'click', element: 1 }])).rejects.toMatchObject({ code: 'not-granted' })
    expect(events).toEqual([])
  })
})

describe('tiers', () => {
  const kinds: ComputerAction[] = [
    { type: 'screenshot' }, { type: 'zoom', region: { x: 0, y: 0, width: 10, height: 10 } }, { type: 'click', element: 1 },
    { type: 'scroll', element: 1, direction: 'down' }, { type: 'type', element: 2, text: 'x' }, { type: 'key', element: 2, key: 'enter' },
    { type: 'menu', path: ['File'] }
  ]

  it.each([
    ['Google Chrome', ['screenshot', 'zoom']],
    ['Visual Studio Code', ['screenshot', 'zoom', 'click', 'scroll']],
    ['Notepad', ['screenshot', 'zoom', 'click', 'scroll', 'type', 'key', 'menu']]
  ])('%s', async (app, allowed) => {
    await grant(app)
    await service.view(call(), { app, view: 'screenshot' })
    const works: string[] = []
    for (const action of kinds) {
      const outcome = await act([action], {}, app).then(r => r.lines[0].outcome, err => err.code)
      if (outcome === 'done') works.push(action.type)
      else expect(outcome).toBe(app === 'Google Chrome' ? 'browser' : 'tier')
    }
    expect(works).toEqual(allowed)
  })

  it('refuses the whole list when one action is not allowed', async () => {
    await grant('Visual Studio Code')
    await expect(act([{ type: 'click', element: 1 }, { type: 'type', element: 2, text: 'rm' }], {}, 'Visual Studio Code'))
      .rejects.toMatchObject({ code: 'tier' })
    expect(driver.actions).toEqual([])
  })
})

describe('requestAccess', () => {
  it('asks once for all new apps and refuses the rest without asking', async () => {
    await grant('Notepad')
    asked = []
    denied = ['c:\\code\\code.exe']
    const { apps: results } = await service.requestAccess(call(), {
      apps: ['Notepad', 'Google Chrome', 'KeePass', 'Visual Studio Code', 'Event Viewer', 'notepd'],
      reason: 'compare\nthings'
    })
    expect(results.map(r => r.status)).toEqual(['granted', 'granted', 'blocked', 'blocked', 'granted', 'unknown'])
    expect(asked).toHaveLength(1)
    expect(asked[0].reason).toBe('compare\nthings')
    expect(asked[0].apps.map(a => [a.name, a.tier, a.warning])).toEqual([
      ['Google Chrome', 'view', undefined],
      ['Event Viewer (mmc.exe)', 'full', 'Can change system settings.']
    ])
    expect(results[5].matches).toContain('Notepad')
  })

  it('does not ask when nothing is left to approve', async () => {
    await service.requestAccess(call(), { apps: ['KeePass'], reason: '' })
    expect(asked).toEqual([])
  })

  it('grants nothing on a denial or when nobody can answer', async () => {
    answer = false
    expect((await service.requestAccess(call(), { apps: ['Notepad'], reason: '' })).apps[0].status).toBe('denied')
    expect((await service.requestAccess(call('s1', { ask: undefined }), { apps: ['Notepad'], reason: '' })).apps[0].status).toBe('denied')
    expect(service.status('s1').apps).toEqual([])
  })

  it('shows the lowest tier of the running windows', async () => {
    driver.windows[0].originalName = 'chrome.exe'
    await service.requestAccess(call(), { apps: ['Notepad'], reason: '' })
    expect(asked[0].apps[0].tier).toBe('view')
  })

  it('never offers Meow', async () => {
    driver.installed.push({ appId: 'meow', name: 'Kitty', target: 'C:\\Apps\\Meow.exe' })
    expect((await service.requestAccess(call(), { apps: ['Kitty'], reason: '' })).apps[0].status).toBe('blocked')
    expect(asked).toEqual([])
  })
})

describe('finding apps', () => {
  const id = async (name: string): Promise<string | undefined> => {
    await service.requestAccess(call('finder'), { apps: [name], reason: '' })
    return asked.at(-1)?.apps[0]?.id
  }

  it('matches names, executables and ids without regard to case', async () => {
    expect(await id('NOTEPAD')).toBe('c:\\windows\\notepad.exe')
    expect(await id('code.exe')).toBe('c:\\code\\code.exe')
    expect(await id('microsoft.windowscalculator_8wekyb3d8bbwe!app')).toBe('microsoft.windowscalculator_8wekyb3d8bbwe!app')
  })

  it('finds the executable behind special shortcuts', async () => {
    expect(await id('File Explorer')).toBe('c:\\windows\\explorer.exe')
    expect(await id('Chat')).toBe('c:\\l\\chat\\chat.exe')
  })

  it('knows a running app that is not in the Start menu', async () => {
    driver.windows.push(fakeWindow('7', 'C:\\Portable\\tool.exe', { description: 'My Tool' }))
    expect(await id('My Tool')).toBe('c:\\portable\\tool.exe')
  })

  it('suggests at most five names, also through the package name, and never a web link', async () => {
    const { apps: [calc] } = await service.requestAccess(call(), { apps: ['Calculator'], reason: '' })
    expect(calc).toMatchObject({ status: 'unknown', matches: expect.arrayContaining(['Máy tính']) })
    for (let i = 0; i < 9; i++) driver.installed.push({ appId: `n${i}`, name: `Notepad ${i}`, target: `C:\\n\\${i}.exe` })
    await service.dispose()
    service = new ComputerService({ ...service.deps })
    const { apps: [note] } = await service.requestAccess(call(), { apps: ['Notepadd'], reason: '' })
    expect(note.matches).toHaveLength(5)
    expect(note.matches).not.toContain('Notepad Help')
  })
})

describe('window lock', () => {
  const click: ComputerAction[] = [{ type: 'click', element: 1 }]

  it('names the other session and ends on release, end of turn and removal', async () => {
    await grant('Notepad')
    await grant('Notepad', 's2')
    const other = () => service.act(call('s2'), { app: 'Notepad', windowId: '1', actions: click })
    for (const end of [
      () => service.release('s1', 'Notepad'),
      () => service.release('s1'),
      () => service.releaseOwner('s1'),
      () => service.removeSession('s1')
    ]) {
      if (!service.status('s1').apps.length) await grant('Notepad')
      await service.act(call(), { app: 'Notepad', windowId: '1', actions: click })
      expect(service.status('s1').windows).toEqual([{ id: '1', app: 'Notepad' }])
      await expect(other()).rejects.toMatchObject({ code: 'locked', message: expect.stringContaining('Title of s1') })
      await end()
      await other()
      service.releaseOwner('s2')
    }
    expect(service.status('s1').apps).toEqual([])
  })

  it('leaves another window of the app free', async () => {
    await grant('Notepad')
    await grant('Notepad', 's2')
    await service.act(call(), { app: 'Notepad', windowId: '1', actions: click })
    expect((await service.act(call('s2'), { app: 'Notepad', windowId: '5', actions: click })).lines[0].outcome).toBe('done')
  })
})

describe('act', () => {
  beforeEach(() => grant('Notepad'))

  it('stops at the first failure and says what was not executed', async () => {
    const results: Array<'done' | 'ineffective' | 'unsupported'> = ['done', 'ineffective', 'unsupported', 'done']
    driver.on('window.invoke', () => ({ outcome: results.shift()!, foregroundChanged: false }))
    const { lines } = await act([1, 1, 1, 1].map(element => ({ type: 'click', element })))
    expect(lines.map(l => l.outcome)).toEqual(['done', 'ineffective', 'unsupported', 'not executed'])
  })

  it('stops when a field does not show the typed text', async () => {
    driver.on('window.setText', () => ({ outcome: 'ineffective', foregroundChanged: false }))
    const { lines } = await act([{ type: 'type', element: 2, text: 'x' }, { type: 'click', element: 1 }])
    expect(lines.map(l => l.outcome)).toEqual(['ineffective', 'not executed'])
  })

  it('reports an error of the helper on its line', async () => {
    driver.on('window.invoke', () => { throw new DriverError('stale', 'element 1 has moved') })
    const { lines } = await act([{ type: 'click', element: 1 }, { type: 'click', element: 1 }])
    expect(lines).toEqual([
      expect.objectContaining({ outcome: 'error', code: 'stale', detail: 'element 1 has moved' }),
      expect.objectContaining({ outcome: 'not executed' })
    ])
  })

  it('stops in the middle of a list when the turn is stopped', async () => {
    const stop = new AbortController()
    driver.on('window.invoke', () => {
      stop.abort()
      return { outcome: 'done', foregroundChanged: false }
    })
    const { lines } = await act([{ type: 'click', element: 1 }, { type: 'click', element: 1 }], { signal: stop.signal })
    expect(lines.map(l => l.outcome)).toEqual(['done', 'not executed'])
    expect(driver.actions).toEqual(['window.invoke'])
  })

  it('stops when the user starts to use the window', async () => {
    driver.on('window.invoke', () => {
      driver.foreground = '1'
      driver.idleMs = 10
      return { outcome: 'done', foregroundChanged: false }
    })
    const { lines } = await act([{ type: 'click', element: 1 }, { type: 'click', element: 1 }])
    expect(lines.map(l => [l.outcome, l.code])).toEqual([['done', undefined], ['error', 'user-has-app']])
  })

  it('maps coordinates through the screenshot from before the call', async () => {
    await service.view(call(), { app: 'Notepad', view: 'screenshot' })
    const { lines, images } = await act([
      { type: 'zoom', region: { x: 100, y: 100, width: 50, height: 50 } },
      { type: 'click', x: 10, y: 20 }
    ])
    expect(lines.map(l => l.outcome)).toEqual(['done', 'done'])
    expect(images).toHaveLength(1)
    expect(driver.calls.find(c => c.method === 'window.invoke')!.params).toEqual({
      windowId: '1', point: { x: 21, y: 41 }, size: { width: 800, height: 600 }
    })
    // A closer look does not change what coordinates mean.
    driver.calls = []
    await act([{ type: 'click', x: 0, y: 0 }])
    expect(driver.calls.find(c => c.method === 'window.invoke')!.params.point).toEqual({ x: 1, y: 1 })
  })

  it('needs a screenshot of the present window for coordinates', async () => {
    expect((await act([{ type: 'click', x: 1, y: 1 }])).lines[0]).toMatchObject({ outcome: 'error', code: 'stale' })
    await service.view(call(), { app: 'Notepad', view: 'screenshot' })
    driver.windows[0].bounds.width = 900
    expect((await act([{ type: 'click', x: 1, y: 1 }])).lines[0]).toMatchObject({ outcome: 'error', code: 'stale' })
    driver.windows[0].bounds.width = 800
    expect((await act([{ type: 'click', x: 5_000, y: 1 }])).lines[0]).toMatchObject({ outcome: 'error', code: 'invalid' })
  })

  it('does not use the screenshot of another session', async () => {
    await grant('Notepad', 's2')
    await service.view(call('s2'), { app: 'Notepad', view: 'screenshot' })
    service.releaseOwner('s2')
    expect((await act([{ type: 'click', x: 1, y: 1 }])).lines[0].code).toBe('stale')
  })

  it('passes on what was replaced and whether the app came forward', async () => {
    driver.on('window.setText', () => ({ outcome: 'done', foregroundChanged: true, replaced: 'old' }))
    const { lines } = await act([{ type: 'type', element: 2, text: 'new', overwrite: true }])
    expect(lines[0]).toMatchObject({ outcome: 'done', replaced: 'old', foregroundChanged: true })
  })
})

describe('view', () => {
  beforeEach(() => grant('Notepad'))

  it('returns the picture, and elements in its pixels', async () => {
    const result = await service.view(call(), { app: 'Notepad', view: 'screenshot' })
    expect(result.images).toEqual([expect.objectContaining({ path: 'saved.jpg' })])
    expect(result.elements!.map(e => [e.n, e.rect])).toEqual([
      [1, { x: 5, y: 5, width: 40, height: 4 }], [2, { x: 5, y: 10, width: 40, height: 4 }], [3, { x: 5, y: 15, width: 40, height: 4 }]
    ])
    expect(readdirSync(dir)).toEqual([])
  })

  it('leaves the picture out for a model that cannot see', async () => {
    const result = await service.view(call('s1', { saveImage: undefined }), { app: 'Notepad', view: 'screenshot' })
    expect(result.images).toEqual([])
    expect(result.elements).toHaveLength(3)
    expect(driver.actions).toEqual(['window.elements'])
  })

  it('finds elements by role and text', async () => {
    const find = async (query: object) => (await service.view(call(), { app: 'Notepad', view: 'find', ...query })).elements!.map(e => e.n)
    expect(await find({ text: 'SECRET' })).toEqual([2])
    expect(await find({ role: 'button' })).toEqual([1])
    expect(await find({ role: 'button', text: 'secret' })).toEqual([])
  })

  it('zooms into a part of the last screenshot', async () => {
    await expect(service.view(call(), { app: 'Notepad', view: 'zoom', region: { x: 0, y: 0, width: 10, height: 10 } }))
      .rejects.toMatchObject({ code: 'stale' })
    await service.view(call(), { app: 'Notepad', view: 'screenshot' })
    await service.view(call(), { app: 'Notepad', view: 'zoom', region: { x: 100, y: 50, width: 40, height: 30 } })
    expect(driver.calls.at(-1)!.params.region).toEqual({ x: 200, y: 100, width: 80, height: 60 })
  })

  it('lists windows and prefers a dialog, then the topmost one', async () => {
    driver.windows.unshift(fakeWindow('8', NOTEPAD, { minimized: true }))
    const { windows } = await service.view(call(), { app: 'Notepad', view: 'windows' })
    expect(windows!.map(w => w.id)).toEqual(['8', '1', '5'])
    expect((await service.view(call(), { app: 'Notepad', view: 'screenshot' })).window!.id).toBe('1')
    driver.windows.push(fakeWindow('9', NOTEPAD, { owner: '1', modal: true }))
    expect((await service.view(call(), { app: 'Notepad', view: 'screenshot' })).window!.id).toBe('9')
  })

  it('says when an app has no window to work with', async () => {
    driver.windows = [fakeWindow('1', NOTEPAD, { minimized: true })]
    await expect(service.view(call(), { app: 'Notepad', view: 'screenshot' })).rejects.toMatchObject({ code: 'minimized' })
    driver.windows = []
    await expect(service.view(call(), { app: 'Notepad', view: 'screenshot' })).rejects.toMatchObject({ code: 'no-window' })
  })
})

describe('openApp', () => {
  it('starts an approved app that has no window and leaves a running one alone', async () => {
    await expect(service.openApp(call(), 'Notepad')).rejects.toMatchObject({ code: 'not-granted' })
    await grant('Notepad')
    expect((await service.openApp(call(), 'Notepad')).windows).toHaveLength(2)
    expect(driver.actions).toEqual([])
    driver.windows = []
    driver.on('app.launch', () => {
      driver.windows = [fakeWindow('6', NOTEPAD)]
      return { foregroundChanged: false }
    })
    expect((await service.openApp(call(), 'Notepad')).windows.map(w => w.id)).toEqual(['6'])
    expect(driver.calls.find(c => c.method === 'app.launch')!.params).toEqual({ appId: 'notepad' })
  })
})

describe('what the user interface shows', () => {
  it('reports the apps in use when they change, and only then', async () => {
    const onChange = vi.fn()
    service = new ComputerService({ ...service.deps, onChange })
    await grant('Notepad')
    await grant('Google Chrome')
    expect(onChange).not.toHaveBeenCalled()
    await service.view(call(), { app: 'Notepad', windowId: '1', view: 'screenshot' })
    await service.view(call(), { app: 'Notepad', windowId: '5', view: 'screenshot' })
    expect(onChange.mock.calls).toEqual([['s1', { apps: ['Notepad'], fullControl: false }]])
    await service.view(call(), { app: 'Google Chrome', view: 'screenshot' })
    expect(service.inUse('s1').apps).toEqual(['Notepad', 'Google Chrome'])
    expect(service.inUse('s2').apps).toEqual([])
    driver.windows = driver.windows.filter(w => w.id !== '2')
    await service.view(call(), { app: 'Notepad', view: 'windows' })
    service.releaseOwner('s1')
    service.releaseOwner('s1')
    expect(onChange.mock.calls.slice(1)).toEqual([['Notepad', 'Google Chrome'], ['Notepad'], []].map(apps => ['s1', { apps, fullControl: false }]))
  })

  it('lists installed apps that can be denied, once each', async () => {
    driver.installed.push({ appId: 'notepad2', name: 'Notepad again', target: NOTEPAD.toUpperCase() })
    const { apps, error } = await service.listApps()
    expect(error).toBeUndefined()
    expect(apps.map(a => a.name)).toEqual(['Chat', 'Event Viewer (mmc.exe)', 'File Explorer', 'Google Chrome', 'Máy tính', 'Notepad', 'Visual Studio Code'])
    expect(apps.find(a => a.name === 'Notepad')!.id).toBe('c:\\windows\\notepad.exe')
  })

  it('tells why the helper does not work', async () => {
    driver.on('apps.installed', () => { throw new DriverError('not-installed', 'computer use helper is not installed') })
    expect(await service.listApps()).toEqual({ apps: [], error: 'computer use helper is not installed' })
  })
})

describe('lifetime', () => {
  it('forgets approvals and pictures of a removed session', async () => {
    await grant('Notepad')
    await service.view(call(), { app: 'Notepad', view: 'screenshot' })
    service.removeSession('s1')
    await expect(act([{ type: 'click', element: 1 }])).rejects.toMatchObject({ code: 'not-granted' })
    await grant('Notepad')
    expect((await act([{ type: 'click', x: 1, y: 1 }])).lines[0].code).toBe('stale')
  })

  it('ends the helper on dispose', async () => {
    await service.dispose()
    expect(driver.disposed).toBe(true)
  })

  it('logs app, action, outcome and duration, but no content', async () => {
    await grant('Notepad')
    driver.on('window.setText', () => ({ outcome: 'done', foregroundChanged: false, replaced: 'old diary' }))
    await service.view(call(), { app: 'Notepad', view: 'find', text: 'Secret plan' })
    await act([{ type: 'type', element: 2, text: 'my password' }, { type: 'menu', path: ['Private menu'] }])
    driver.on('window.invoke', () => { throw new DriverError('stale', 'Secret plan has moved') })
    await act([{ type: 'click', element: 1 }])
    const all = logs.join('\n')
    expect(all).toMatch(/Notepad.* type .*done.*\d+ ms/)
    expect(all).toMatch(/click.*stale/)
    expect(all).not.toMatch(/password|Secret|diary|Private|Window \d/)
  })

  it('survives an icon that cannot be read', async () => {
    service = new ComputerService({ ...service.deps, icon: vi.fn().mockRejectedValue(new Error('no icon')) })
    await grant('Notepad')
    expect(asked[0].apps[0].icon).toBeUndefined()
  })
})
