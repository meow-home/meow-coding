import { describe, expect, it } from 'vitest'
import {
  bufferFor, dirtyPaths, dropBuffer, dropProject, isDirty, markSaved, setBuffer, type FileBuffers
} from '../../src/renderer/src/components/pane/file-buffers'

const P = '/proj'
const A = '/proj/a.ts'
const B = '/proj/b.ts'

describe('file buffers', () => {
  it('a fresh load is clean', () => {
    const buffers = setBuffer({}, P, A, 'hello')
    expect(bufferFor(buffers, P, A)).toEqual({ content: 'hello', saved: 'hello' })
    expect(isDirty(buffers, P, A)).toBe(false)
  })

  it('an edit keeps the saved text and becomes dirty', () => {
    let buffers = setBuffer({}, P, A, 'hello')
    buffers = setBuffer(buffers, P, A, 'hello world')
    expect(bufferFor(buffers, P, A)).toEqual({ content: 'hello world', saved: 'hello' })
    expect(isDirty(buffers, P, A)).toBe(true)
    expect(dirtyPaths(buffers, P)).toEqual([A])
  })

  it('editing back to the saved text is clean again', () => {
    let buffers = setBuffer({}, P, A, 'hello')
    buffers = setBuffer(buffers, P, A, 'x')
    buffers = setBuffer(buffers, P, A, 'hello')
    expect(isDirty(buffers, P, A)).toBe(false)
  })

  it('markSaved makes the working text the saved text', () => {
    let buffers = setBuffer(setBuffer({}, P, A, 'a'), P, A, 'b')
    buffers = markSaved(buffers, P, A)
    expect(bufferFor(buffers, P, A)).toEqual({ content: 'b', saved: 'b' })
    expect(markSaved(buffers, P, A)).toBe(buffers)
  })

  it('keeps projects apart and survives unrelated updates', () => {
    let buffers: FileBuffers = setBuffer({}, P, A, 'one')
    buffers = setBuffer(buffers, '/other', A, 'two')
    buffers = setBuffer(buffers, P, A, 'one!')
    expect(bufferFor(buffers, '/other', A)?.content).toBe('two')
    expect(dirtyPaths(buffers, '/other')).toEqual([])
  })

  it('returns the same object when nothing changes', () => {
    const buffers = setBuffer({}, P, A, 'x')
    expect(setBuffer(buffers, P, A, 'x')).toBe(buffers)
  })

  it('drops one buffer, and a project when its last one goes', () => {
    let buffers = setBuffer(setBuffer({}, P, A, 'a'), P, B, 'b')
    buffers = dropBuffer(buffers, P, A)
    expect(bufferFor(buffers, P, A)).toBeUndefined()
    expect(bufferFor(buffers, P, B)).toBeDefined()
    buffers = dropBuffer(buffers, P, B)
    expect(buffers).toEqual({})
    expect(dropBuffer(buffers, P, B)).toBe(buffers)
  })

  it('drops a whole project', () => {
    const buffers = setBuffer(setBuffer({}, P, A, 'a'), '/other', A, 'z')
    expect(dropProject(buffers, P)).toEqual({ '/other': { [A]: { content: 'z', saved: 'z' } } })
  })
})
