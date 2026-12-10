// @vitest-environment jsdom
import { createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import FileTabBody from '../../src/renderer/src/components/files/FileTabBody'
import { PaneToolbarContext } from '../../src/renderer/src/components/pane/PaneToolbar'
import type { FileBuffer } from '../../src/renderer/src/components/pane/file-buffers'
import type { FileView } from '../../src/renderer/src/components/pane/pane-tabs'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('@uiw/react-codemirror', () => ({
  default: ({ value, onChange }: { value: string; onChange?: (v: string) => void }) =>
    createElement('textarea', {
      className: 'cm-stub',
      value,
      onChange: (e: { target: { value: string } }) => onChange?.(e.target.value)
    })
}))
vi.mock('../../src/renderer/src/components/chat/MarkdownText', () => ({
  default: ({ text }: { text: string }) => createElement('div', { className: 'md-stub' }, text)
}))

let container: HTMLDivElement
let toolbar: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  toolbar = document.createElement('div')
  document.body.append(container, toolbar)
  root = createRoot(container)
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      getFileContent: vi.fn().mockResolvedValue({ content: 'disk text' }),
      saveFileContent: vi.fn().mockResolvedValue({ ok: true }),
      getFileImage: vi.fn().mockResolvedValue({ dataUrl: 'data:image/png;base64,AA' }),
      openFile: vi.fn()
    }
  })
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  toolbar.remove()
})

function Harness({ path, initial, initialView = 'source', onBuffer }: {
  path: string
  initial?: FileBuffer
  initialView?: FileView
  onBuffer?: (buffer: FileBuffer) => void
}) {
  const [buffer, setBuffer] = useState<FileBuffer | undefined>(initial)
  const [view, setView] = useState<FileView>(initialView)
  return createElement(PaneToolbarContext.Provider, { value: toolbar },
    createElement(FileTabBody, {
      projectPath: '/p',
      path,
      view,
      onViewChange: setView,
      buffer,
      onBufferChange: (next: FileBuffer) => { setBuffer(next); onBuffer?.(next) },
      agentId: null
    }))
}

const render = async (props: Parameters<typeof Harness>[0]) => {
  await act(async () => { root.render(createElement(Harness, props)) })
}

describe('FileTabBody', () => {
  it('reads the file from disk when there is no buffer', async () => {
    const onBuffer = vi.fn()
    await render({ path: '/p/a.ts', onBuffer })
    expect(window.api.getFileContent).toHaveBeenCalledWith('/p/a.ts')
    expect(onBuffer).toHaveBeenCalledWith({ content: 'disk text', saved: 'disk text' })
    expect(container.querySelector<HTMLTextAreaElement>('.cm-stub')?.value).toBe('disk text')
  })

  it('shows the buffered text without touching the disk', async () => {
    await render({ path: '/p/a.ts', initial: { content: 'edited', saved: 'disk text' } })
    expect(window.api.getFileContent).not.toHaveBeenCalled()
    expect(container.querySelector<HTMLTextAreaElement>('.cm-stub')?.value).toBe('edited')
    expect(toolbar.querySelector('.viewer-dirty-dot')).not.toBeNull()
  })

  it('writes an edit to the buffer and saves it', async () => {
    const onBuffer = vi.fn()
    await render({ path: '/p/a.ts', initial: { content: 'a', saved: 'a' }, onBuffer })
    const area = container.querySelector<HTMLTextAreaElement>('.cm-stub')!
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      setter.call(area, 'ab')
      area.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(onBuffer).toHaveBeenLastCalledWith({ content: 'ab', saved: 'a' })

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true }))
    })
    expect(window.api.saveFileContent).toHaveBeenCalledWith('/p/a.ts', 'ab')
    expect(onBuffer).toHaveBeenLastCalledWith({ content: 'ab', saved: 'ab' })
  })

  it('offers one markdown view toggle naming the other view', async () => {
    await render({ path: '/p/a.md', initial: { content: '# hi', saved: '# hi' }, initialView: 'rendered' })
    expect(container.querySelector('.md-stub')?.textContent).toBe('# hi')
    expect(container.querySelector('.cm-stub')).toBeNull()
    const toggle = () => toolbar.querySelector<HTMLButtonElement>('.viewer-view-toggle')!
    expect(toggle().textContent).toBe('Source')
    await act(async () => { toggle().click() })
    expect(container.querySelector('.cm-stub')).not.toBeNull()
    expect(container.querySelector('.md-stub')).toBeNull()
    expect(toggle().textContent).toBe('Rendered')
    await act(async () => { toggle().click() })
    expect(container.querySelector('.md-stub')?.textContent).toBe('# hi')
  })

  it('has no view toggle for code and renders images as images', async () => {
    await render({ path: '/p/a.ts', initial: { content: 'x', saved: 'x' } })
    expect(toolbar.querySelector('.viewer-view-toggle')).toBeNull()

    await act(async () => { root.render(createElement(Harness, { path: '/p/pic.png' })) })
    expect(window.api.getFileImage).toHaveBeenCalledWith('/p/pic.png')
    expect(container.querySelector('img.viewer-image')).not.toBeNull()
    expect(toolbar.querySelector('.viewer-view-toggle')).toBeNull()
  })

  it('shows the project-relative path in the toolbar', async () => {
    await render({ path: '/p/src/a.ts', initial: { content: 'x', saved: 'x' } })
    expect(toolbar.querySelector('.viewer-path')?.textContent).toBe('src/a.ts')
  })
})
