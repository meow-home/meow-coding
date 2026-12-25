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

  it('previews only the hovered image with its name and position', () => {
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

    // The header keeps its four thumbnails; the caption counts all five.
    const thumbs = host.querySelectorAll('.tool-cluster-thumb')
    expect(thumbs).toHaveLength(4)
    act(() => { thumbs[0].dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    act(() => { vi.advanceTimersByTime(150) })

    const menu = document.querySelector('.cluster-thumbs-menu') as HTMLElement
    expect(menu).not.toBeNull()
    expect(menu.querySelectorAll('.cluster-thumb-preview-shot')).toHaveLength(1)
    expect(menu.querySelector('.cluster-thumb-preview-shot img')?.getAttribute('src')).toBe(mediaUrl('/repo/out/a.png'))
    expect(menu.querySelector('.cluster-thumbs-name')?.textContent).toBe('a.png')
    expect(menu.querySelector('.cluster-thumbs-count')?.textContent).toBe('1 of 5')

    // Moving the pointer from the thumbnail into the portaled preview keeps it open.
    const preview = menu.querySelector('.cluster-thumb-preview') as HTMLElement
    act(() => {
      thumbs[0].dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: preview }))
      preview.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: thumbs[0] }))
    })
    act(() => { vi.advanceTimersByTime(300) })
    expect(document.querySelector('.cluster-thumbs-menu')).not.toBeNull()

    // Hovering another thumbnail swaps the preview to that image.
    act(() => {
      preview.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: thumbs[2] }))
      thumbs[2].dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: preview }))
    })
    act(() => { vi.advanceTimersByTime(300) })
    expect(document.querySelector('.cluster-thumbs-menu')).not.toBeNull()
    expect(menu.querySelectorAll('.cluster-thumb-preview-shot')).toHaveLength(1)
    expect(menu.querySelector('.cluster-thumb-preview-shot img')?.getAttribute('src')).toBe(mediaUrl('/repo/out/c.png'))
    expect(menu.querySelector('.cluster-thumbs-name')?.textContent).toBe('c.png')
    expect(menu.querySelector('.cluster-thumbs-count')?.textContent).toBe('3 of 5')

    // Clicking the preview opens the lightbox for that image and closes the popup.
    act(() => { (menu.querySelector('.cluster-thumb-preview-shot') as HTMLElement).click() })
    expect(onOpenImage).toHaveBeenCalledWith(mediaUrl('/repo/out/c.png'))
    expect(document.querySelector('.cluster-thumbs-menu')).toBeNull()
  })
})
