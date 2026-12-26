import { describe, expect, it } from 'vitest'
import { parseServerFrame, requestParams } from '../../src/main/remote/frames'
import fixture from '../fixtures/remote-protocol-v1.json'

/** A frame the desktop would act on: a known shape and, for a request, a known method with allowed params. */
function usable(raw: object): boolean {
  const frame = parseServerFrame(JSON.stringify(raw))
  if (!frame) return false
  if (frame.t !== 'req') return true
  if (!Object.hasOwn(requestParams, frame.method)) return false
  return requestParams[frame.method as keyof typeof requestParams].safeParse(frame.params).success
}

describe('remote protocol frames from the server', () => {
  it.each(fixture.valid.server.map(f => [JSON.stringify(f).slice(0, 90), f]))('accepts %s', (_name, f) => {
    expect(usable(f)).toBe(true)
  })

  it.each(fixture.invalid.server.map(f => [JSON.stringify(f).slice(0, 90), f]))('refuses %s', (_name, f) => {
    expect(usable(f)).toBe(false)
  })

  it('has a fixture frame for every method', () => {
    const methods = fixture.valid.server.flatMap(f => 'method' in f ? [f.method] : [])
    expect([...new Set(methods)].sort()).toEqual(Object.keys(requestParams).sort())
  })

  it('refuses text that is not JSON, without throwing', () => {
    expect(parseServerFrame('{oops')).toBeNull()
  })

  it('refuses a blank message', () => {
    expect(requestParams['session.send'].safeParse({ clientId: 'c', text: '  \n' }).success).toBe(false)
  })
})
