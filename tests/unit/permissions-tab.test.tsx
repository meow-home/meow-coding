// @vitest-environment jsdom
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PermissionRule } from '@shared/types'
import PermissionsTab from '../../src/renderer/src/components/settings/PermissionsTab'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const BASE: Record<string, PermissionRule> = {
  read: 'allow',
  bash: 'ask',
  'browser_*': 'allow'
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

function render(permission: Record<string, PermissionRule>) {
  const onChange = vi.fn()
  act(() => root.render(createElement(PermissionsTab, { permission, onChange })))
  return onChange
}

function rowFor(tool: string): HTMLElement {
  const row = [...container.querySelectorAll<HTMLElement>('.permission-row')]
    .find(r => r.querySelector('.permission-tool')?.textContent === tool)
  if (!row) throw new Error(`no row for ${tool}`)
  return row
}

function badgeOf(tool: string): string {
  return rowFor(tool).querySelector('.permission-badge-label')?.textContent ?? ''
}

function pickRule(tool: string, label: string): void {
  const trigger = rowFor(tool).querySelector<HTMLButtonElement>('button[role="combobox"]')!
  act(() => { trigger.click() })
  const item = [...document.querySelectorAll<HTMLButtonElement>('button.permission-menu-item')]
    .find(b => b.querySelector('.permission-menu-title')?.textContent === label)
  if (!item) throw new Error(`no menu item ${label}`)
  act(() => { item.click() })
}

describe('PermissionsTab browser tools', () => {
  it('shows the gated browser tools as asking while only the default browser_* allow is present', () => {
    render(BASE)
    expect(badgeOf('browser_*')).toBe('Allow')
    expect(badgeOf('browser_evaluate')).toBe('Ask')
    expect(badgeOf('browser_click')).toBe('Ask')
  })

  it('shows an explicit per-tool rule once chosen', () => {
    render({ ...BASE, browser_evaluate: 'allow' })
    expect(badgeOf('browser_evaluate')).toBe('Allow')
  })

  it('picking Allow on browser_evaluate writes its own allow rule', () => {
    const onChange = render(BASE)
    pickRule('browser_evaluate', 'Allow')
    expect(onChange).toHaveBeenCalledWith({ ...BASE, browser_evaluate: 'allow' })
  })

  it('picking Allow on browser_* allows the gated browser tools too', () => {
    const onChange = render(BASE)
    pickRule('browser_*', 'Allow')
    expect(onChange).toHaveBeenCalledWith({
      ...BASE,
      'browser_*': 'allow',
      browser_evaluate: 'allow',
      browser_click: 'allow',
      browser_type: 'allow',
      browser_select: 'allow'
    })
  })

  it('picking Ask or Deny on browser_* drops the per-tool rules so they inherit again', () => {
    const permission = {
      ...BASE,
      browser_evaluate: 'allow',
      browser_click: 'allow',
      browser_type: 'allow',
      browser_select: 'allow'
    }
    const onChange = render(permission)
    pickRule('browser_*', 'Deny')
    expect(onChange).toHaveBeenCalledWith({ read: 'allow', bash: 'ask', 'browser_*': 'deny' })
  })
})
