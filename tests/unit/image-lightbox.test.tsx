// @vitest-environment jsdom
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ImageLightbox, { clampView, fitZoom, panLimits, zoomAt, MAX_ZOOM, ZOOM_STEP } from '../../src/renderer/src/components/chat/ImageLightbox'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const NATURAL = { w: 1600, h: 900 }
const BOX = { w: 1000, h: 800 }

describe('image lightbox zoom math', () => {
  it('fits inside the pane with a pad and never upscales a small picture', () => {
    expect(fitZoom(NATURAL, BOX)).toBeCloseTo((BOX.w - 64) / NATURAL.w, 6)
    expect(fitZoom({ w: 120, h: 80 }, BOX)).toBe(1)
    expect(fitZoom(NATURAL, { w: 0, h: 0 })).toBe(1)
  })

  it('reports no pan room while the picture fits, and half the overflow once zoomed past it', () => {
    expect(panLimits(NATURAL, BOX, 0.5)).toEqual({ x: 0, y: 0 })
    expect(panLimits(NATURAL, BOX, 1)).toEqual({ x: (1600 - 1000) / 2, y: (900 - 800) / 2 })
  })

  it('clamps a pan so an edge never leaves the pane', () => {
    expect(clampView({ zoom: 1, x: 9999, y: -9999 }, NATURAL, BOX)).toEqual({ zoom: 1, x: 300, y: -50 })
    expect(clampView({ zoom: 0.5, x: 40, y: 40 }, NATURAL, BOX)).toEqual({ zoom: 0.5, x: 0, y: 0 })
  })

  it('keeps the point under the cursor fixed while zooming', () => {
    const box = { w: 800, h: 600 }
    const next = zoomAt({ zoom: 1, x: 0, y: 0 }, 2, { x: 100, y: 50 }, NATURAL, box)
    expect(next.zoom).toBe(2)
    expect((100 - next.x) / next.zoom).toBeCloseTo(100, 6)
    expect((50 - next.y) / next.zoom).toBeCloseTo(50, 6)
  })

  it('clamps zoom to the 10%–800% range', () => {
    expect(zoomAt({ zoom: 7, x: 0, y: 0 }, 4, { x: 0, y: 0 }, NATURAL, BOX).zoom).toBe(MAX_ZOOM)
    expect(zoomAt({ zoom: 0.2, x: 0, y: 0 }, 0.1, { x: 0, y: 0 }, NATURAL, BOX).zoom).toBe(0.1)
  })
})

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', { configurable: true, get: () => NATURAL.w })
  Object.defineProperty(HTMLImageElement.prototype, 'naturalHeight', { configurable: true, get: () => NATURAL.h })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => BOX.w })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => BOX.h })
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  delete (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver
})

function render(onClose = vi.fn()): { onClose: ReturnType<typeof vi.fn>; host: HTMLElement; img: HTMLImageElement } {
  act(() => root.render(createElement(ImageLightbox, { url: 'data:image/png;base64,AA', onClose })))
  const host = container.querySelector('.chat-lightbox') as HTMLElement
  const img = container.querySelector('img') as HTMLImageElement
  act(() => { img.dispatchEvent(new Event('load')) })
  return { onClose, host, img }
}

function press(el: Element, type: string, x = 10, y = 10): void {
  act(() => {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }))
  })
}

describe('image lightbox', () => {
  it('shows the fitted zoom and steps with the toolbar buttons', () => {
    const { img } = render()
    const label = container.querySelector('.chat-lightbox-zoom') as HTMLButtonElement
    const fit = Math.round(fitZoom(NATURAL, BOX) * 100)
    expect(label.textContent).toBe(`${fit}%`)

    const zoomIn = container.querySelector('[aria-label="Zoom in"]') as HTMLButtonElement
    act(() => zoomIn.click())
    expect(label.textContent).toBe(`${Math.round(fitZoom(NATURAL, BOX) * ZOOM_STEP * 100)}%`)

    act(() => label.click())
    expect(label.textContent).toBe(`${fit}%`)
    expect(img.style.transform).toContain('scale(')
  })

  it('closes from the round button, Escape and a backdrop click', () => {
    const { onClose, host } = render()
    const close = container.querySelector('.chat-lightbox-close') as HTMLButtonElement
    act(() => close.click())
    expect(onClose).toHaveBeenCalledTimes(1)

    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(onClose).toHaveBeenCalledTimes(2)

    press(host, 'pointerdown')
    press(host, 'pointerup')
    expect(onClose).toHaveBeenCalledTimes(3)
  })

  it('does not close when the press was on the picture or turned into a drag', () => {
    const { onClose, host, img } = render()
    press(img, 'pointerdown')
    press(img, 'pointerup')
    expect(onClose).not.toHaveBeenCalled()

    press(img, 'pointerdown')
    press(img, 'pointermove', 60, 60)
    press(host, 'pointerup', 60, 60)
    expect(onClose).not.toHaveBeenCalled()
  })
})
