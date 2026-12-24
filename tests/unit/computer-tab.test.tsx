// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComputerAppList, ComputerSettings, ComputerState } from '../../src/shared/types'
import ComputerTab from '../../src/renderer/src/components/settings/ComputerTab'
import ComputerControlBar from '../../src/renderer/src/components/chat/ComputerControlBar'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
})

const buttonWith = (text: string): HTMLButtonElement =>
  [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === text) as HTMLButtonElement
const click = (el: HTMLElement) => act(async () => el.click())

describe('ComputerTab', () => {
  const apps = [{ id: 'c:\\a.exe', name: 'Alpha' }, { id: 'c:\\b.exe', name: 'Beta' }]

  async function render(settings: ComputerSettings, list: () => Promise<ComputerAppList> = async () => ({ apps })) {
    const onChange = vi.fn()
    const listComputerApps = vi.fn(list)
    window.api = { listComputerApps } as unknown as Window['api']
    await act(async () => root.render(createElement(ComputerTab, { settings, onChange })))
    return { onChange, listComputerApps }
  }

  const toggle = () => container.querySelector('input[role="switch"]') as HTMLInputElement

  it('explains the risks before it turns on, and does not start the helper while off', async () => {
    const { onChange, listComputerApps } = await render({ enabled: false, deniedApps: ['x'], showPointer: true, mode: 'full', hideOtherApps: true })
    await click(toggle())
    expect(onChange).not.toHaveBeenCalled()
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain('not a sandbox')
    await click(buttonWith('Cancel'))
    expect(document.querySelector('[role="alertdialog"]')).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
    await click(toggle())
    await click(buttonWith('Turn on'))
    expect(onChange).toHaveBeenCalledWith({ enabled: true, deniedApps: ['x'], showPointer: true, mode: 'full', hideOtherApps: true })
    expect(listComputerApps).not.toHaveBeenCalled()
  })

  it('offers to hide the pointer only while it is on', async () => {
    const pointer = () => container.querySelector('input[aria-label="Show what Meow is doing in the background"]') as HTMLInputElement
    await render({ enabled: false, deniedApps: [], showPointer: true, mode: 'full', hideOtherApps: true })
    expect(pointer()).toBeNull()
    const { onChange } = await render({ enabled: true, deniedApps: ['x'], showPointer: true, mode: 'full', hideOtherApps: true })
    await click(pointer())
    expect(onChange).toHaveBeenCalledWith({ enabled: true, deniedApps: ['x'], showPointer: false, mode: 'full', hideOtherApps: true })
  })

  it('changes the mode and whether other apps are minimized', async () => {
    const { onChange } = await render({ enabled: true, deniedApps: [], showPointer: true, mode: 'full', hideOtherApps: true })
    await click(container.querySelector('input[aria-label="Minimize other apps during full control"]') as HTMLElement)
    expect(onChange).toHaveBeenLastCalledWith({ enabled: true, deniedApps: [], showPointer: true, mode: 'full', hideOtherApps: false })
    await click(container.querySelector('input[aria-label="Work with my mouse and keyboard"]') as HTMLElement)
    expect(onChange).toHaveBeenLastCalledWith({ enabled: true, deniedApps: [], showPointer: true, mode: 'background', hideOtherApps: true })
  })

  it('turns off at once and keeps the denied apps', async () => {
    const { onChange } = await render({ enabled: true, deniedApps: ['x'], showPointer: true, mode: 'full', hideOtherApps: true })
    await click(toggle())
    expect(onChange).toHaveBeenCalledWith({ enabled: false, deniedApps: ['x'], showPointer: true, mode: 'full', hideOtherApps: true })
  })

  it('adds a denied app from the installed ones and removes it', async () => {
    const { onChange } = await render({ enabled: true, deniedApps: ['c:\\a.exe', 'c:\\gone.exe'], showPointer: true, mode: 'full', hideOtherApps: true })
    expect([...container.querySelectorAll('.computer-denied')].map(e => e.textContent)).toEqual(['Alpha', 'c:\\gone.exe'])
    await click(buttonWith('Add app'))
    expect([...document.querySelectorAll('.model-item')].map(e => e.textContent)).toEqual(['Beta'])
    await click(document.querySelector('.model-item') as HTMLElement)
    expect(onChange).toHaveBeenLastCalledWith({ enabled: true, deniedApps: ['c:\\a.exe', 'c:\\gone.exe', 'c:\\b.exe'], showPointer: true, mode: 'full', hideOtherApps: true })
    await click(container.querySelector('.computer-denied button') as HTMLElement)
    expect(onChange).toHaveBeenLastCalledWith({ enabled: true, deniedApps: ['c:\\gone.exe'], showPointer: true, mode: 'full', hideOtherApps: true })
  })

  it('says whether the helper works', async () => {
    await render({ enabled: true, deniedApps: [], showPointer: true, mode: 'full', hideOtherApps: true })
    expect(container.querySelector('[role="status"]')?.textContent).toBe('The helper works.')
    act(() => root.unmount())
    root = createRoot(container)
    await render({ enabled: true, deniedApps: [], showPointer: true, mode: 'full', hideOtherApps: true }, async () => ({ apps: [], error: 'not installed' }))
    expect(container.querySelector('[role="status"]')?.textContent).toBe('The helper does not work: not installed')
  })
})

describe('ComputerControlBar', () => {
  it('follows the state of its own session and stops it', async () => {
    let emit!: (e: ComputerState & { agentId: string }) => void
    let answer!: (state: ComputerState) => void
    const stopComputer = vi.fn(async () => {})
    const off = vi.fn()
    window.api = {
      stopComputer,
      getComputerStatus: () => new Promise<ComputerState>(resolve => { answer = resolve }),
      onComputerState: (cb: typeof emit) => { emit = cb; return off }
    } as unknown as Window['api']
    await act(async () => root.render(createElement(ComputerControlBar, { agentId: 'a1' })))
    expect(container.textContent).toBe('')
    await act(async () => emit({ agentId: 'a2', apps: ['Paint'], fullControl: false }))
    expect(container.textContent).toBe('')
    await act(async () => emit({ agentId: 'a1', apps: ['Notepad', 'Paint'], fullControl: false }))
    // An older answer does not replace the event.
    await act(async () => answer({ apps: [], fullControl: false }))
    expect(container.querySelector('.computer-bar-text')?.textContent).toBe('Meow is using Notepad, Paint')
    await click(buttonWith('Stop'))
    expect(stopComputer).toHaveBeenCalledWith('a1')
    await act(async () => emit({ agentId: 'a1', apps: [], fullControl: true }))
    expect(container.querySelector('.computer-bar-text')?.textContent).toContain('controlling your computer')
    await act(async () => emit({ agentId: 'a1', apps: [], fullControl: false }))
    expect(container.textContent).toBe('')
    act(() => root.unmount())
    expect(off).toHaveBeenCalled()
    root = createRoot(container)
  })
})
