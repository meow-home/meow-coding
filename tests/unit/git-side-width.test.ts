import { describe, expect, it } from 'vitest'
import {
  GIT_MAIN_MIN_WIDTH, GIT_SIDE_MIN_WIDTH, clampGitSideWidth
} from '../../src/renderer/src/components/git/git-side-width'

describe('clampGitSideWidth', () => {
  it('widens the column when the pointer moves left', () => {
    expect(clampGitSideWidth({ startWidth: 240, startX: 500, clientX: 440, bodyWidth: 1200 })).toBe(300)
  })

  it('narrows the column when the pointer moves right', () => {
    expect(clampGitSideWidth({ startWidth: 240, startX: 500, clientX: 540, bodyWidth: 1200 })).toBe(200)
  })

  it('never goes under the column minimum', () => {
    expect(clampGitSideWidth({ startWidth: 240, startX: 500, clientX: 900, bodyWidth: 1200 }))
      .toBe(GIT_SIDE_MIN_WIDTH)
  })

  it('stops at the width that keeps the diff pane above its minimum', () => {
    expect(clampGitSideWidth({ startWidth: 240, startX: 500, clientX: 100, bodyWidth: 600 }))
      .toBe(600 - GIT_MAIN_MIN_WIDTH)
  })

  it('falls back to the column minimum when the pane cannot fit both minimums', () => {
    expect(clampGitSideWidth({ startWidth: 240, startX: 500, clientX: 100, bodyWidth: 300 }))
      .toBe(GIT_SIDE_MIN_WIDTH)
  })
})
