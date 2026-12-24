import { describe, expect, it } from 'vitest'
import { GRANT_IDLE_MS, GRANT_MAX_MS, GrantStore } from '../../../src/main/computer/grants'

const notepad = { id: 'c:\\windows\\notepad.exe', name: 'Notepad', tier: 'full' as const }

function setup() {
  let now = 1_000
  const grants = new GrantStore(() => now)
  return { grants, advance: (ms: number) => { now += ms } }
}

describe('GrantStore', () => {
  it('expires two hours after the last use', () => {
    const { grants, advance } = setup()
    grants.add('s1', notepad)
    advance(GRANT_IDLE_MS - 1)
    expect(grants.use('s1', notepad.id)?.name).toBe('Notepad')
    advance(GRANT_IDLE_MS - 1)
    expect(grants.use('s1', notepad.id)).not.toBeNull()
    advance(GRANT_IDLE_MS)
    expect(grants.use('s1', notepad.id)).toBeNull()
  })

  it('does not count listing as use', () => {
    const { grants, advance } = setup()
    grants.add('s1', notepad)
    advance(GRANT_IDLE_MS - 1)
    expect(grants.list('s1')).toHaveLength(1)
    advance(1)
    expect(grants.list('s1')).toEqual([])
  })

  it('expires after 24 hours however often it is used', () => {
    const { grants, advance } = setup()
    grants.add('s1', notepad)
    const step = GRANT_IDLE_MS / 2
    for (let t = step; t < GRANT_MAX_MS; t += step) {
      advance(step)
      expect(grants.use('s1', notepad.id)).not.toBeNull()
    }
    advance(step)
    expect(grants.use('s1', notepad.id)).toBeNull()
  })

  it('keeps owners apart', () => {
    const { grants } = setup()
    grants.add('s1', notepad)
    expect(grants.use('s2', notepad.id)).toBeNull()
    grants.add('s2', notepad)
    grants.clearOwner('s1')
    expect(grants.use('s1', notepad.id)).toBeNull()
    expect(grants.use('s2', notepad.id)).not.toBeNull()
  })
})
