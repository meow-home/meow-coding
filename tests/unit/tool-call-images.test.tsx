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
