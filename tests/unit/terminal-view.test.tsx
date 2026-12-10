// @vitest-environment jsdom
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TerminalInfo } from '@shared/types'
import TerminalView from '../../src/renderer/src/components/terminal/TerminalView'
import Pane from '../../src/renderer/src/components/Pane'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../../src/renderer/src/components/chat/ChatPanel', () => ({
  default: () => null
}))

class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = MockResizeObserver as any

const writtenChunks: string[] = []
let mockSelection = ''
let keyHandler: ((ev: KeyboardEvent) => boolean) | null = null

const mockTerminalInstance = {
  open: vi.fn(),
  dispose: vi.fn(),
  write: vi.fn((data: string) => {
    writtenChunks.push(data)
  }),
  onData: vi.fn(() => ({ dispose: vi.fn() })),
  onTitleChange: vi.fn(() => ({ dispose: vi.fn() })),
  onKey: vi.fn(),
  attachCustomKeyEventHandler: vi.fn((handler: (ev: KeyboardEvent) => boolean) => {
    keyHandler = handler
  }),
  getSelection: vi.fn(() => mockSelection),
  registerLinkProvider: vi.fn(() => ({ dispose: vi.fn() })),
  cols: 80,
  rows: 24,
  options: {
    theme: {},
    fontFamily: ''
  },
  buffer: {
    active: {
      length: 5,
      getLine: vi.fn((i: number) => ({
        translateToString: () => `line ${i}`
      }))
    }
  },
  loadAddon: vi.fn(),
  get textarea() {
    return document.createElement('textarea')
  }
}

vi.mock('@xterm/xterm', () => {
  return {
    Terminal: function MockTerminal() {
      return mockTerminalInstance
    }
  }
})

vi.mock('@xterm/addon-fit', () => {
  return {
    FitAddon: function MockFitAddon() {
      return {
        fit: vi.fn()
      }
    }
  }
})

vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

describe('TerminalView & Pane shortcuts', () => {
  let root: Root | null = null
  let container: HTMLDivElement | null = null
  let terminalDataListener: ((data: { id: string; data: string }) => void) | null = null
  let terminalsChangedListener: ((data: { agentId: string; terminals: TerminalInfo[] }) => void) | null = null

  beforeEach(() => {
    writtenChunks.length = 0
    mockSelection = ''
    keyHandler = null
    vi.clearAllMocks()

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        platform: 'win32',
        terminalList: vi.fn().mockResolvedValue([]),
        terminalCreate: vi.fn().mockResolvedValue({
          id: 'term-1',
          agentId: 'agent-1',
          title: 'Terminal 1',
          status: 'running',
          createdAt: Date.now()
        }),
        terminalAttach: vi.fn().mockResolvedValue({ terminalId: 'term-1', scrollback: '' }),
        terminalDetach: vi.fn().mockResolvedValue(undefined),
        terminalWrite: vi.fn().mockResolvedValue(undefined),
        terminalResize: vi.fn().mockResolvedValue(undefined),
        terminalRename: vi.fn().mockResolvedValue(undefined),
        terminalRestart: vi.fn().mockResolvedValue({
          id: 'term-1',
          agentId: 'agent-1',
          title: 'Terminal 1',
          status: 'running',
          createdAt: Date.now()
        }),
        terminalKill: vi.fn().mockResolvedValue(undefined),
        onTerminalData: vi.fn((callback) => {
          terminalDataListener = callback
          return () => {
            terminalDataListener = null
          }
        }),
        onTerminalsChanged: vi.fn((callback) => {
          terminalsChangedListener = callback
          return () => {
            terminalsChangedListener = null
          }
        }),
        onBrowserShortcut: vi.fn(() => () => {})
      }
    })

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: vi.fn().mockResolvedValue(undefined),
        readText: vi.fn().mockResolvedValue('')
      }
    })
  })

  afterEach(() => {
    if (root && container) {
      act(() => root?.unmount())
    }
    container?.remove()
    root = null
    container = null
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
  })

  it('a pane never mounts a terminal itself; terminals live in the pane tabs', async () => {
    await act(async () => {
      root?.render(
        createElement(Pane, {
          pane: {
            agent: { id: 'agent-1', name: 'Agent', templateId: 'meow', cwd: '/test' } as any,
            state: { status: 'idle' } as any,
            git: null
          },
          background: false,
          active: true,
          terminalOpen: true,
          onFocus: vi.fn(),
          onRemove: vi.fn(),
          onToggleTerminal: vi.fn()
        })
      )
    })

    expect(container?.querySelector('.terminal-overlay')).toBeNull()
    expect(container?.querySelector('.terminal-view-container')).toBeNull()
    expect(window.api.terminalList).not.toHaveBeenCalled()
  })

  it('Ctrl+backquote in the active pane toggles the terminal panel', async () => {
    const onToggleTerminal = vi.fn()
    await act(async () => {
      root?.render(
        createElement(Pane, {
          pane: {
            agent: { id: 'agent-1', name: 'Agent', templateId: 'meow', cwd: '/test' } as any,
            state: { status: 'idle' } as any,
            git: null
          },
          background: false,
          active: true,
          onFocus: vi.fn(),
          onRemove: vi.fn(),
          onToggleTerminal
        })
      )
    })

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '`', ctrlKey: true }))
    })
    expect(onToggleTerminal).toHaveBeenCalledTimes(1)
  })

  it('Ctrl+backslash in the active pane toggles the pane, including in a draft', async () => {
    const onTogglePane = vi.fn()
    await act(async () => {
      root?.render(
        createElement(Pane, {
          pane: {
            agent: { id: 'draft', name: 'Agent', templateId: 'meow', cwd: '/test' } as any,
            state: { status: 'idle' } as any,
            git: null
          },
          background: false,
          active: true,
          onFocus: vi.fn(),
          onTogglePane
        } as any)
      )
    })

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '\\', ctrlKey: true }))
    })
    expect(onTogglePane).toHaveBeenCalledTimes(1)
  })

  it('buffers data chunks received while attach promise is in flight and writes in order', async () => {
    let resolveAttach: ((value: { terminalId: string; scrollback: string }) => void) | null = null
    const attachPromise = new Promise<{ terminalId: string; scrollback: string }>((resolve) => {
      resolveAttach = resolve
    })
    ;(window.api.terminalAttach as ReturnType<typeof vi.fn>).mockReturnValue(attachPromise)

    await act(async () => {
      root?.render(
        createElement(TerminalView, {
          terminalId: 'term-1',
          agentId: 'agent-1'
        })
      )
    })

    expect(window.api.onTerminalData).toHaveBeenCalled()
    expect(terminalDataListener).toBeTruthy()

    act(() => {
      terminalDataListener?.({ id: 'term-1', data: 'CHUNK-B' })
    })

    expect(writtenChunks).toEqual([])

    await act(async () => {
      resolveAttach?.({ terminalId: 'term-1', scrollback: 'SCROLLBACK-A' })
    })

    expect(writtenChunks).toEqual(['SCROLLBACK-A', 'CHUNK-B'])
  })

  it('dispatches meow:composer-insert event with fenced code block on send selection to chat', async () => {    mockSelection = 'npm test\nall passed'
    let dispatchedDetail: { agentId: string; text: string } | null = null

    const onInsert = (e: Event) => {
      dispatchedDetail = (e as CustomEvent).detail
    }
    window.addEventListener('meow:composer-insert', onInsert)

    try {
      await act(async () => {
        root?.render(
          createElement(TerminalView, {
            terminalId: 'term-1',
            agentId: 'agent-test'
          })
        )
      })

      const viewContainer = container?.querySelector<HTMLDivElement>('.terminal-view-container')!
      act(() => {
        viewContainer.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            clientX: 100,
            clientY: 100
          })
        )
      })

      const sendSelectionBtn = document.querySelector<HTMLButtonElement>(
        '.base-dropdown-menu button'
      )
      expect(sendSelectionBtn).toBeTruthy()
      expect(sendSelectionBtn?.textContent).toContain('Send selection to chat')

      act(() => {
        sendSelectionBtn?.click()
      })

      expect(dispatchedDetail).toEqual({
        agentId: 'agent-test',
        text: '```text\nnpm test\nall passed\n```'
      })
    } finally {
      window.removeEventListener('meow:composer-insert', onInsert)
    }
  })

  it('lets Ctrl+C reach xterm as 0x03 instead of writing a carriage return', async () => {
    await act(async () => {
      root?.render(createElement(TerminalView, { terminalId: 'term-1', agentId: 'agent-1' }))
    })

    const ctrlC = new KeyboardEvent('keydown', { key: 'c', code: 'KeyC', ctrlKey: true })
    expect(keyHandler?.(ctrlC)).toBe(true)
    expect(window.api.terminalWrite).not.toHaveBeenCalledWith('term-1', '\r')
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled()
  })

  it('copies the selection on Ctrl+C instead of interrupting the shell', async () => {
    mockSelection = 'npm test'
    await act(async () => {
      root?.render(createElement(TerminalView, { terminalId: 'term-1', agentId: 'agent-1' }))
    })

    const ctrlC = new KeyboardEvent('keydown', { key: 'c', code: 'KeyC', ctrlKey: true })
    expect(keyHandler?.(ctrlC)).toBe(false)
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('npm test')
    expect(window.api.terminalWrite).not.toHaveBeenCalled()
  })

  it('leaves Ctrl+V and Ctrl+U to xterm so paste keeps bracketed mode and no newline is added', async () => {
    await act(async () => {
      root?.render(createElement(TerminalView, { terminalId: 'term-1', agentId: 'agent-1' }))
    })

    for (const key of ['v', 'u']) {
      expect(keyHandler?.(new KeyboardEvent('keydown', { key, code: `Key${key.toUpperCase()}`, ctrlKey: true }))).toBe(true)
    }
    expect(navigator.clipboard.readText).not.toHaveBeenCalled()
    expect(window.api.terminalWrite).not.toHaveBeenCalled()
  })
})