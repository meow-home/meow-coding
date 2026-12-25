// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FONT_SIZE_EVENT, FONT_SIZE_STORAGE_KEY, applyFontSize, getFontSize, setFontSize, watchWheelZoom
} from '../../src/renderer/src/font'

describe('Ctrl+wheel app zoom', () => {
  let detach: () => void

  beforeEach(() => {
    localStorage.clear()
    applyFontSize()
    detach = watchWheelZoom()
  })

  afterEach(() => {
    detach()
    document.querySelectorAll('.chat-lightbox, .zoom-wheel-target').forEach(el => el.remove())
    document.documentElement.style.fontSize = ''
    document.body.style.fontSize = ''
  })

  function wheel(deltaY: number, init: WheelEventInit = {}, target: Element = document.body): WheelEvent {
    const event = new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true, ...init })
    target.dispatchEvent(event)
    return event
  }

  it('steps the app font size by 1px per wheel notch and persists it', () => {
    expect(getFontSize()).toBe(13)
    const up = wheel(-100, { ctrlKey: true })
    expect(up.defaultPrevented).toBe(true)
    expect(getFontSize()).toBe(14)
    expect(document.documentElement.style.fontSize).toBe('14px')
    expect(localStorage.getItem(FONT_SIZE_STORAGE_KEY)).toBe('14')

    wheel(-100, { ctrlKey: true })
    expect(getFontSize()).toBe(15)

    wheel(100, { ctrlKey: true })
    expect(getFontSize()).toBe(14)
    expect(document.documentElement.style.fontSize).toBe('14px')
  })

  it('ignores wheel events without Ctrl and plain horizontal scrolling', () => {
    const plain = wheel(-100)
    expect(plain.defaultPrevented).toBe(false)
    expect(getFontSize()).toBe(13)

    const horizontal = wheel(0, { ctrlKey: true })
    expect(horizontal.defaultPrevented).toBe(false)
    expect(getFontSize()).toBe(13)
  })

  it('clamps the zoom to the 8–40px range', () => {
    setFontSize(40)
    wheel(-100, { ctrlKey: true })
    expect(getFontSize()).toBe(40)
    setFontSize(8)
    wheel(100, { ctrlKey: true })
    expect(getFontSize()).toBe(8)
  })

  it('keeps the wheel gesture from scrolling anything underneath while zooming', () => {
    const target = document.createElement('div')
    target.className = 'zoom-wheel-target'
    document.body.appendChild(target)
    const onWheel = vi.fn()
    target.addEventListener('wheel', onWheel)

    wheel(-100, { ctrlKey: true }, target)
    expect(onWheel).not.toHaveBeenCalled()
    expect(getFontSize()).toBe(14)
  })

  it('accumulates a smooth trackpad gesture into a 1px step', () => {
    for (let i = 0; i < 4; i++) wheel(-10, { ctrlKey: true })
    expect(getFontSize()).toBe(13)
    wheel(-10, { ctrlKey: true })
    expect(getFontSize()).toBe(14)
  })

  it('leaves Ctrl+wheel to the open image lightbox', () => {
    const lightbox = document.createElement('div')
    lightbox.className = 'chat-lightbox'
    document.body.appendChild(lightbox)
    const event = wheel(-100, { ctrlKey: true }, lightbox)
    expect(event.defaultPrevented).toBe(false)
    expect(getFontSize()).toBe(13)
  })

  it('notifies listeners so an open Settings tab shows the new size', () => {
    const seen: number[] = []
    const onFontSize = (e: Event) => seen.push((e as CustomEvent<number>).detail)
    window.addEventListener(FONT_SIZE_EVENT, onFontSize)
    try {
      wheel(-100, { ctrlKey: true })
      expect(seen).toEqual([14])
    } finally {
      window.removeEventListener(FONT_SIZE_EVENT, onFontSize)
    }
  })
})
