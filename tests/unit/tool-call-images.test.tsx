// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ToolCallCard from '../../src/renderer/src/components/chat/ToolCallCard'
import ToolCluster from '../../src/renderer/src/components/chat/ToolCluster'
import { mediaUrl } from '../../src/shared/media'
import type { ToolCallData } from '../../src/shared/types'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const file = 'C:\\data\\tool-images\\s1\\a.jpg'
const call = (dropped?: boolean): ToolCallData => ({
  id: 'c1', tool: 'shot', input: {}, output: 'taken', permission: 'allowed',
  images: [{ path: file, mimeType: 'image/jpeg', width: 100, height: 50, ...(dropped ? { dropped } : {}) }]
})

describe('images in a tool card', () => {
  let host: HTMLDivElement
  let root: Root
  const image = (): HTMLImageElement | null => host.querySelector('.tool-call-image')

  beforeEach(() => {
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })

  it('shows a thumbnail and opens it in the lightbox', () => {
    const onOpenImage = vi.fn()
    act(() => root.render(createElement(ToolCallCard, { call: call(), onOpenImage })))
    expect(image()?.getAttribute('src')).toBe(mediaUrl(file))
    act(() => image()!.click())
    expect(onOpenImage).toHaveBeenCalledWith(mediaUrl(file))
  })

  it('still shows an image that is no longer sent to the model', () => {
    act(() => root.render(createElement(ToolCallCard, { call: call(true) })))
    expect(image()).not.toBeNull()
  })

  it('shows a short text when the file is gone', () => {
    act(() => root.render(createElement(ToolCallCard, { call: call() })))
    act(() => { image()!.dispatchEvent(new Event('error')) })
    expect(image()).toBeNull()
    expect(host.textContent).toContain('Image no longer available')
  })

  it('passes the lightbox through a cluster', () => {
    const onOpenImage = vi.fn()
    act(() => root.render(createElement(ToolCluster, { steps: [{ kind: 'tool', call: call() }], firstId: 'c1', onOpenImage })))
    act(() => image()!.click())
    expect(onOpenImage).toHaveBeenCalledWith(mediaUrl(file))
  })
})

describe('cluster thumbnail hover preview', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.useRealTimers()
  })

  it('opens every touched image on hover and follows the hovered tile in the caption', () => {
    vi.useFakeTimers()
    const onOpenImage = vi.fn()
    const files = ['out/a.png', 'out/b.png', 'out/c.png', 'out/d.png', 'out/e.png']
    const steps = files.map((filePath, i) => ({
      kind: 'tool' as const,
      call: { id: `c${i}`, tool: 'read', input: { file_path: filePath }, permission: 'allowed' as const }
    }))
    act(() => root.render(createElement(ToolCluster, {
      steps, firstId: 'c0', cwd: '/repo', onOpenImage
    })))

    // The header keeps its four thumbnails; the preview counts all five.
    expect(host.querySelectorAll('.tool-cluster-thumb')).toHaveLength(4)
    const trigger = host.querySelector('.tool-cluster-thumbs') as HTMLElement
    act(() => { trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    act(() => { vi.advanceTimersByTime(150) })

    const menu = document.querySelector('.cluster-thumbs-menu') as HTMLElement
    expect(menu).not.toBeNull()
    const body = menu.querySelector('.cluster-thumbs-body') as HTMLElement
    expect(menu.querySelectorAll('.cluster-thumbs-tile')).toHaveLength(5)
    expect(menu.querySelector('.cluster-thumbs-name')?.textContent).toBe('a.png')
    expect(menu.querySelector('.cluster-thumbs-count')?.textContent).toBe('1 of 5')

    // Moving the pointer from the trigger into the portaled menu keeps it open.
    act(() => {
      trigger.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: body }))
      body.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: trigger }))
    })
    act(() => { vi.advanceTimersByTime(300) })
    expect(document.querySelector('.cluster-thumbs-menu')).not.toBeNull()

    const tiles = menu.querySelectorAll('.cluster-thumbs-tile')
    act(() => { tiles[4].dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    expect(menu.querySelector('.cluster-thumbs-name')?.textContent).toBe('e.png')
    expect(menu.querySelector('.cluster-thumbs-count')?.textContent).toBe('5 of 5')

    act(() => { (tiles[4] as HTMLElement).click() })
    expect(onOpenImage).toHaveBeenCalledWith(mediaUrl('/repo/out/e.png'))
    expect(document.querySelector('.cluster-thumbs-menu')).toBeNull()
  })
})
