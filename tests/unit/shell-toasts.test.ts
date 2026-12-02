import { describe, expect, it } from 'vitest'
import {
  MAX_TOASTS,
  dismissToast,
  enqueueToast,
  finishedToast,
  needsInputToast,
  updateToastItem,
  type ToastItem
} from '../../src/renderer/src/shell/toast-queue'

const session = {
  agentId: 'a1',
  projectPath: 'E:/work/alpha',
  projectName: 'alpha',
  title: 'fix-auth'
}

function toast(id: string): ToastItem {
  return { id, kind: 'finished', title: id }
}

describe('toast queue', () => {
  it('appends the newest toast last', () => {
    const list = enqueueToast(enqueueToast([], toast('a')), toast('b'))
    expect(list.map(item => item.id)).toEqual(['a', 'b'])
  })

  it('caps the stack at three, dropping the oldest', () => {
    let list: ToastItem[] = []
    for (const id of ['a', 'b', 'c', 'd']) list = enqueueToast(list, toast(id))
    expect(list.map(item => item.id)).toEqual(['b', 'c', 'd'])
    expect(list).toHaveLength(MAX_TOASTS)
  })

  it('dedupes by id and moves the repeated toast to the end', () => {
    const list = enqueueToast(enqueueToast([toast('a')], toast('b')), toast('a'))
    expect(list.map(item => item.id)).toEqual(['b', 'a'])
  })

  it('dismisses a toast and leaves the list untouched for an unknown id', () => {
    const list = [toast('a'), toast('b')]
    expect(dismissToast(list, 'a').map(item => item.id)).toEqual(['b'])
    expect(dismissToast(list, 'zzz')).toBe(list)
  })
})

describe('toast builders', () => {
  it('builds a finished toast with the project and the diff action', () => {
    const item = finishedToast(session, true, 7)
    expect(item).toMatchObject({
      id: 'finished:a1:7',
      kind: 'finished',
      title: 'fix-auth finished',
      body: 'alpha',
      agentId: 'a1',
      projectPath: 'E:/work/alpha',
      canReviewDiff: true
    })
    expect(finishedToast(session, false, 8).canReviewDiff).toBe(false)
  })

  it('uses a per-session id for a needs-input toast', () => {
    expect(needsInputToast(session)).toMatchObject({
      id: 'needs-input:a1',
      kind: 'needs-input',
      title: 'fix-auth needs your reply',
      body: 'alpha'
    })
  })

  it('builds an update toast keyed by version', () => {
    expect(updateToastItem('1.2.3')).toMatchObject({
      id: 'update:1.2.3',
      kind: 'update',
      title: 'v1.2.3 is ready',
      version: '1.2.3'
    })
  })
})
