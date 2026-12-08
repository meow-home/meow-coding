import { describe, expect, it } from 'vitest'
import type { TerminalInfo } from '../../src/shared/types'
import { pickTerminalForCommand } from '../../src/renderer/src/components/terminal/terminal-routing'

const term = (id: string, status: 'running' | 'exited'): TerminalInfo => ({
  id, agentId: 'a', title: id, cwd: '/p', status, createdAt: 1
})

describe('pickTerminalForCommand', () => {
  it('writes to the active terminal when it is running', () => {
    const list = [term('t1', 'running'), term('t2', 'running')]
    expect(pickTerminalForCommand(list, 't2')).toEqual({ kind: 'write', id: 't2' })
  })

  it('falls back to the first running terminal', () => {
    const list = [term('t1', 'exited'), term('t2', 'running'), term('t3', 'running')]
    expect(pickTerminalForCommand(list, 't1')).toEqual({ kind: 'write', id: 't2' })
    expect(pickTerminalForCommand(list, null)).toEqual({ kind: 'write', id: 't2' })
  })

  it('restarts the active exited terminal, else the first one', () => {
    const list = [term('t1', 'exited'), term('t2', 'exited')]
    expect(pickTerminalForCommand(list, 't2')).toEqual({ kind: 'restart', id: 't2' })
    expect(pickTerminalForCommand(list, null)).toEqual({ kind: 'restart', id: 't1' })
  })

  it('creates a terminal when there is none', () => {
    expect(pickTerminalForCommand([], null)).toEqual({ kind: 'create' })
  })
})
