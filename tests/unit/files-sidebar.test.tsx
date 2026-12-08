// @vitest-environment jsdom
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import FilesSidebar, { FILES_MAIN_MIN_WIDTH, FILES_SIDE_MIN_WIDTH } from '../../src/renderer/src/components/files/FilesSidebar'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../../src/renderer/src/components/files/FilesTree', () => ({
  default: ({ onOpenFile, onOpenFilePermanent }: { onOpenFile: (p: string) => void; onOpenFilePermanent: (p: string) => void }) =>
    createElement('div', { className: 'tree-stub' },
      createElement('button', { className: 'single', onClick: () => onOpenFile('/p/a.ts') }),
      createElement('button', { className: 'double', onClick: () => onOpenFilePermanent('/p/a.ts') }))
}))

const BODY_WIDTH = 800
const SIDE_WIDTH = 300

let root: Root | null = null
let container: HTMLDivElement | null = null

function rect(width: number): DOMRect {
  return { width, height: 400, top: 0, left: 0, right: width, bottom: 400, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
}

function render(props: Partial<Parameters<typeof FilesSidebar>[0]> = {}): void {
  act(() => {
    root!.render(createElement('div', { className: 'pane-content' },
      createElement(FilesSidebar, {
        projectPath: '/p', activePath: null, hidden: false, focusToken: 0, onOpen: vi.fn(), ...props
      })))
  })
}

const side = () => container!.querySelector<HTMLElement>('.files-side')

function drag(dx: number): void {
  const splitter = container!.querySelector('.files-side-resizer') as HTMLElement
  act(() => {
    splitter.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 100 }))
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 100 + dx }))
    document.dispatchEvent(new MouseEvent('mouseup', { clientX: 100 + dx }))
  })
}

describe('FilesSidebar', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('pane-content')) return rect(BODY_WIDTH)
      if (this.classList.contains('files-side')) return rect(SIDE_WIDTH)
      return rect(0)
    })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root?.unmount())
    container?.remove()
    root = null
    container = null
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('keeps the CSS default width until the splitter is dragged', () => {
    render()
    expect(side()!.style.flexBasis).toBe('')
  })

  it('widens when the splitter is dragged left and remembers it in meow.pane.filesWidth', () => {
    render()
    drag(-60)
    expect(side()!.style.flexBasis).toBe(`${SIDE_WIDTH + 60}px`)
    expect(localStorage.getItem('meow.pane.filesWidth')).toBe(String(SIDE_WIDTH + 60))
  })

  it('clamps to the minimum width and leaves room for the tab body', () => {
    render()
    drag(1000)
    expect(side()!.style.flexBasis).toBe(`${FILES_SIDE_MIN_WIDTH}px`)
    drag(-5000)
    expect(side()!.style.flexBasis).toBe(`${BODY_WIDTH - FILES_MAIN_MIN_WIDTH}px`)
  })

  it('restores the saved width and resets it on double-click', () => {
    localStorage.setItem('meow.pane.filesWidth', '250')
    render()
    expect(side()!.style.flexBasis).toBe('250px')
    act(() => { container!.querySelector('.files-side-resizer')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) })
    expect(side()!.style.flexBasis).toBe('')
    expect(localStorage.getItem('meow.pane.filesWidth')).toBeNull()
  })

  it('is hidden, not unmounted, when the sidebar is off', () => {
    render({ hidden: true })
    expect(side()!.hidden).toBe(true)
    expect(container!.querySelector('.tree-stub')).not.toBeNull()
  })

  it('opens a preview on a single click and a permanent tab on a double click', () => {
    const onOpen = vi.fn()
    render({ onOpen })
    act(() => { container!.querySelector<HTMLElement>('.single')!.click() })
    expect(onOpen).toHaveBeenLastCalledWith('/p/a.ts', false)
    act(() => { container!.querySelector<HTMLElement>('.double')!.click() })
    expect(onOpen).toHaveBeenLastCalledWith('/p/a.ts', true)
  })

  it('focuses the filter when the focus token changes', () => {
    render()
    render({ focusToken: 1 })
    expect(document.activeElement).toBe(container!.querySelector('.files-filter-input'))
  })
})
