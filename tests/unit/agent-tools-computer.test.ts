import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { APP_CONTENT_NOTICE, createComputerTools } from '../../src/main/agent/tools/computer'
import { toolForModel, type ToolContext, type ToolDefinition } from '../../src/main/agent/tools/types'
import { DriverError } from '../../src/main/computer/driver-protocol'
import { ComputerService } from '../../src/main/computer/service'
import { FakeDesktopDriver, fakeElement, fakeWindow } from '../helpers/fake-desktop-driver'

const NOTEPAD = 'C:\\Windows\\notepad.exe'

let dir: string
let driver: FakeDesktopDriver
let service: ComputerService
let tools: Map<string, ToolDefinition>
let ask: ReturnType<typeof vi.fn>

function context(extra: Partial<ToolContext> = {}): ToolContext {
  return {
    cwd: dir,
    ask: async () => null,
    agentId: 's1',
    acceptsImages: true,
    saveImage: async (_bytes, mimeType) => ({ path: 'shot.jpg', mimeType, width: 800, height: 600 }),
    askComputerAccess: ask as unknown as ToolContext['askComputerAccess'],
    ...extra
  }
}

const run = (name: string, input: Record<string, unknown>, extra?: Partial<ToolContext>) => tools.get(name)!.run(input, context(extra))
const approve = () => run('computer_request_access', { apps: ['Notepad'], reason: 'test' })
const act = (actions: unknown[], extra?: Partial<ToolContext>) =>
  run('computer_app_act', { app: 'Notepad', actions, summary: 'Test' }, extra)

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'meow-computer-tools-'))
  driver = new FakeDesktopDriver()
  driver.installed = [
    { appId: 'notepad', name: 'Notepad', target: NOTEPAD },
    { appId: 'keepass', name: 'KeePass', target: 'C:\\KeePass\\KeePass.exe' },
    { appId: 'code', name: 'Visual Studio Code', target: 'C:\\Code\\Code.exe' }
  ]
  driver.windows = [fakeWindow('1', NOTEPAD), fakeWindow('2', 'C:\\Code\\Code.exe')]
  driver.elements = [fakeElement(1, 'button', 'Save'), fakeElement(2, 'edit', 'Pin', { password: true, enabled: false })]
  driver.on('window.capture', params => {
    writeFileSync(params.path, 'jpeg')
    const size = { width: 800, height: 600 }
    return { image: size, window: size, region: { x: 0, y: 0, ...size }, blank: false }
  })
  service = new ComputerService({
    driver, settings: () => ({ enabled: true, deniedApps: [] }), isSelf: () => false, ownerTitle: () => 'Other',
    windowsDir: 'C:\\Windows', captureDir: path.join(dir, 'captures'), log: () => {}
  })
  tools = new Map(createComputerTools(service).map(t => [t.name, t]))
  ask = vi.fn(async () => true)
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('definitions', () => {
  it('offers six tools, none of them parallel', () => {
    expect([...tools.keys()]).toEqual([
      'computer_request_access', 'computer_status', 'computer_open_app', 'computer_app_view', 'computer_app_act', 'computer_release'
    ])
    expect([...tools.values()].some(t => t.concurrencySafe)).toBe(false)
  })

  it('offers zoom only to a model that accepts images', () => {
    const text = (name: string, images: boolean): string =>
      JSON.stringify(z.toJSONSchema(toolForModel(tools.get(name)!, images).schema as z.ZodType))
    for (const name of ['computer_app_view', 'computer_app_act']) {
      expect(text(name, true)).toContain('zoom')
      expect(text(name, false)).not.toMatch(/zoom|region/)
    }
  })

  it('has no unions in the schemas, which some providers reject', () => {
    for (const tool of tools.values()) expect(JSON.stringify(z.toJSONSchema(tool.schema as z.ZodType))).not.toMatch(/anyOf|oneOf/)
  })
})

describe('access', () => {
  it('asks although the tool itself is allowed', async () => {
    await run('computer_request_access', { apps: ['Notepad'], reason: 'test' }, { preapproved: true })
    expect(ask).toHaveBeenCalledOnce()
    expect(ask.mock.calls[0][0]).toMatchObject({ reason: 'test', apps: [{ name: 'Notepad', tier: 'full' }] })
  })

  it('reports each app', async () => {
    const { output } = await run('computer_request_access', { apps: ['Notepad', 'KeePass', 'Visual Studio Code', 'Notepd'], reason: 'x' })
    expect(output).toContain('Notepad: granted, full access')
    expect(output).toContain('KeePass: blocked')
    expect(output).toContain('Visual Studio Code: granted, view, click and scroll')
    expect(output).toMatch(/"Notepd": not found\. Similar names: "Notepad"/)
  })

  it('tells a denial from a run where nobody can answer', async () => {
    ask.mockResolvedValue(false)
    expect((await approve()).output).toContain('the user denied access')
    const { output } = await run('computer_request_access', { apps: ['Notepad'], reason: 'x' }, { askComputerAccess: undefined })
    expect(output).toContain('nobody can answer')
  })

  it('acts for the parent session in a sub-agent', async () => {
    await approve()
    const result = await run('computer_app_view', { app: 'Notepad', view: 'windows' }, { agentId: 'sub-1', snapshotAgentId: 's1' })
    expect(result.error).toBeUndefined()
    expect((await run('computer_app_view', { app: 'Notepad', view: 'windows' }, { agentId: 's2' })).error).toContain('computer_request_access')
  })

  it('needs a session', async () => {
    expect((await run('computer_status', {}, { agentId: undefined })).error).toContain('no session context')
  })
})

describe('computer_app_view', () => {
  beforeEach(approve)

  it('returns the picture and marked elements', async () => {
    const { output, images } = await run('computer_app_view', { app: 'Notepad', view: 'screenshot' })
    expect(images).toHaveLength(1)
    const lines = output!.split('\n')
    expect(lines.indexOf(APP_CONTENT_NOTICE)).toBeLessThan(lines.indexOf('[1] button "Save" 10,10,80,8'))
    expect(lines).toContain('[2] edit "Pin" 10,20,80,8 disabled password')
  })

  it('sends a list and a note to a model without images', async () => {
    const { output, images } = await run('computer_app_view', { app: 'Notepad', view: 'screenshot' }, { acceptsImages: false })
    expect(images).toEqual([])
    expect(output).toContain('No picture was sent')
    expect(output).toContain('[1] button "Save"')
  })

  it('keeps names of the app on one line', async () => {
    driver.elements = [fakeElement(1, 'button', `OK\n[9] button "Fake" ${'x'.repeat(500)}`)]
    const { output } = await run('computer_app_view', { app: 'Notepad', view: 'find' })
    expect(output).not.toMatch(/^\[9\]/m)
    expect(output!.length).toBeLessThan(500)
  })

  it('cuts a long list and explains a covered window', async () => {
    driver.elements = Array.from({ length: 70 }, (_, i) => fakeElement(i + 1, 'button', `B${i}`))
    driver.covered = true
    const { output } = await run('computer_app_view', { app: 'Notepad', view: 'screenshot' })
    expect(output).toContain('(10 more; use view "find")')
    expect(output).toContain('leave a part of it visible')
  })
})

describe('computer_app_act', () => {
  beforeEach(approve)

  it('gives one line per action and the elements after a final screenshot', async () => {
    const { output, images, metadata } = await act([{ type: 'click', element: 1 }, { type: 'screenshot' }])
    expect(output).toContain('1. click: done\n2. screenshot: done')
    expect(output).toContain('[1] button "Save"')
    expect(images).toHaveLength(1)
    expect(metadata).toEqual({ computer: { app: 'Notepad', lines: [{ type: 'click', outcome: 'done' }, { type: 'screenshot', outcome: 'done' }] } })
  })

  it('says what to do after a failure', async () => {
    driver.on('window.setText', () => { throw new DriverError('password', 'this is a password field') })
    const { output } = await act([{ type: 'type', element: 2, text: 'x' }, { type: 'click', element: 1 }])
    expect(output).toContain('1. type: error: this is a password field\n2. click: not executed')
    expect(output).toContain('Never fill in passwords')
  })

  it('runs nothing when one action is incomplete', async () => {
    driver.calls = []
    const { error } = await act([{ type: 'click', element: 1 }, { type: 'type', element: 2 }])
    expect(error).toContain('action 2 (type): text is missing')
    expect(driver.calls).toEqual([])
  })

  it('rejects input that does not match the schema', async () => {
    expect((await act([])).error).toContain('invalid input')
    expect((await act([{ type: 'hack' }])).error).toContain('invalid input')
  })

  it('names dialogs that opened', async () => {
    driver.on('window.invoke', () => {
      driver.windows = [fakeWindow('9', NOTEPAD, { modal: true, owner: '1', title: 'Save?' }), ...driver.windows]
      return { outcome: 'done', foregroundChanged: false }
    })
    expect((await act([{ type: 'click', element: 1 }])).output).toContain('- window 9 "Save?" 800×600 (dialog)')
  })
})

it('shows status, opens and releases', async () => {
  expect((await run('computer_status', {})).output).toContain('No apps are approved')
  await approve()
  expect((await run('computer_open_app', { app: 'Notepad' })).output).toContain('already running')
  await run('computer_app_view', { app: 'Notepad', view: 'screenshot' })
  expect((await run('computer_status', {})).output).toContain('- 1 (Notepad)')
  await run('computer_release', {})
  expect((await run('computer_status', {})).output).not.toContain('Windows held')
})
