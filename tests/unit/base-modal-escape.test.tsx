// @vitest-environment jsdom
import { act, createElement, Fragment } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import BaseModal from '../../src/renderer/src/components/common/BaseModal'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('Escape closes only the top modal, even after the one below re-rendered', async () => {
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  const below = vi.fn()
  const top = vi.fn()
  const render = (withTop: boolean) => act(async () => root.render(createElement(Fragment, null,
    createElement(BaseModal, { key: 'below', onClose: () => below() }, 'below'),
    withTop ? createElement(BaseModal, { key: 'top', onClose: top }, 'top') : null)))
  await render(false)
  await render(true)
  await render(true)
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
  expect(top).toHaveBeenCalledTimes(1)
  expect(below).not.toHaveBeenCalled()
  await render(false)
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
  expect(below).toHaveBeenCalledTimes(1)
  act(() => root.unmount())
})
