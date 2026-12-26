import { describe, expect, it } from 'vitest'
import { buildSystemPrompt, CHAT_MEDIA_NOTE, languageNote, PARALLEL_TOOLS_NOTE, PRECEDENCE_NOTE, turnContextSections, type BrowserReminderState } from '../../src/main/agent/prompt'
import { renderContext } from '../../src/main/agent/turn-context'
import type { EnvSnapshot } from '../../src/main/agent/env'
import type { MemoryIndex } from '../../src/main/agent/memory'

function env(over: Partial<EnvSnapshot> = {}): EnvSnapshot {
  return { platform: 'win32', shell: 'cmd.exe', cwd: 'C:\\proj', date: '2026-08-29T00:00:00.000Z', git: null, ...over }
}

describe('buildSystemPrompt', () => {
  const args: Parameters<typeof buildSystemPrompt>[0] = {
    baseSystemPrompt: 'You are Meow.',
    modeNote: '\n\nPLAN MODE: read-only.',
    instructionText: 'Instructions from: AGENTS.md\nDo the thing.',
    skillsText: '\n\nSkills available (load one with the skill tool when the task matches its purpose):\n- test: runs tests',
    memoryRules: 'Memory lives in C:\\proj\\.meow\\memory.',
    languageNote: ''
  }

  it('renders every section in order with the precedence note last', () => {
    const out = buildSystemPrompt(args)
    expect(out).toContain('# Identity & how to work\n\nYou are Meow.')
    expect(out).toContain('# Project instructions\n\nInstructions from: AGENTS.md')
    expect(out).toContain('# Memory\n\nMemory lives in')
    expect(out).toContain('# Skills\n\nSkills available')
    expect(out).toContain('# Mode & permissions\n\nPLAN MODE: read-only.')
    expect(out.endsWith(PRECEDENCE_NOTE)).toBe(true)
    const order = ['# Identity', '# Project', '# Memory', '# Skills', '# Mode'].map(h => out.indexOf(h))
    expect(order.every((v, i) => i === 0 || order[i - 1] < v)).toBe(true)
  })

  it('skips empty sections (build mode has no mode note)', () => {
    const out = buildSystemPrompt({ ...args, modeNote: '' })
    expect(out).not.toContain('# Mode & permissions')
    expect(out).toContain('# Identity & how to work')
  })

  it('skips the memory section when memory rules are empty (toggle off)', () => {
    const out = buildSystemPrompt({ ...args, memoryRules: '' })
    expect(out).not.toContain('# Memory')
  })

  it('appends the reply-language section for a translated language', () => {
    const out = buildSystemPrompt({ ...args, languageNote: languageNote('vi') })
    expect(out).toContain('# Language\n\nReply in Vietnamese')
    expect(out.endsWith(PRECEDENCE_NOTE)).toBe(true)
    const order = ['# Mode', '# Language'].map(h => out.indexOf(h))
    expect(order[0]).toBeLessThan(order[1])
  })

  it('needs no language section for English, the source language', () => {
    expect(languageNote('en')).toBe('')
    expect(languageNote(undefined)).toBe('')
    expect(buildSystemPrompt(args)).not.toContain('# Language')
  })

  it('appends the parallel-tools note after the chat media note in the identity section', () => {
    const out = buildSystemPrompt(args)
    expect(out).toContain(PARALLEL_TOOLS_NOTE)
    expect(out.indexOf(PARALLEL_TOOLS_NOTE)).toBeGreaterThan(out.indexOf(CHAT_MEDIA_NOTE))
    expect(out.indexOf(PARALLEL_TOOLS_NOTE)).toBeLessThan(out.indexOf('# Project instructions'))
  })

  it('keeps the parallel-tools note when the base prompt is empty', () => {
    const out = buildSystemPrompt({ ...args, baseSystemPrompt: '' })
    expect(out).toContain(CHAT_MEDIA_NOTE)
    expect(out).toContain(PARALLEL_TOOLS_NOTE)
    expect(out.indexOf(PARALLEL_TOOLS_NOTE)).toBeGreaterThan(out.indexOf(CHAT_MEDIA_NOTE))
  })
})

describe('turnContextSections', () => {
  const index: MemoryIndex = { path: 'C:\\proj\\.meow\\memory\\MEMORY.md', lines: [], truncated: false }
  const reminder = (e: EnvSnapshot, memory: MemoryIndex, browser?: BrowserReminderState | null): string =>
    renderContext(turnContextSections(e, memory, browser))

  const browser = (over: Partial<BrowserReminderState> = {}): BrowserReminderState => ({
    current: 'builtin', selected: false, defaultTarget: 'builtin', chromePaired: false, builtinAvailable: true, ...over
  })

  it('returns the sections in order and omits empty ones', () => {
    const full = turnContextSections(
      env({ git: { branch: 'main', dirtyCount: 2 } }),
      { ...index, lines: ['- [A](a.md) — a hook'], truncated: true },
      browser()
    )
    expect(Object.keys(full)).toEqual(['environment', 'git', 'memory', 'browser'])
    expect(turnContextSections(env(), index)).toEqual({
      environment: expect.stringContaining('platform=win32')
    })
  })

  it('includes the environment and git state', () => {
    const out = reminder(env({ git: { branch: 'main', dirtyCount: 2 } }), index)
    expect(out).toContain('<system-reminder>')
    expect(out).toContain('platform=win32')
    expect(out).toContain('cwd=C:\\proj')
    expect(out).toContain('Git: on main, 2 dirty file(s).')
    expect(out.endsWith('</system-reminder>')).toBe(true)
  })

  it('omits the git line when git is null', () => {
    expect(reminder(env(), index)).not.toContain('Git:')
  })

  it('includes the memory index lines and truncation flag', () => {
    const out = reminder(env(), { ...index, lines: ['- [A](a.md) — a hook'], truncated: true })
    expect(out).toContain('Memory index (C:\\proj\\.meow\\memory\\MEMORY.md):')
    expect(out).toContain('- [A](a.md) — a hook')
    expect(out).toContain('(index truncated)')
  })

  it('omits the memory block when the index is empty', () => {
    expect(reminder(env(), index)).not.toContain('Memory index')
  })

  it('adds computer use only when it is on', () => {
    expect(turnContextSections(env(), index).computer).toBeUndefined()
    const text = turnContextSections(env(), index, null, { apps: [{ name: 'Notepad', tier: 'full' }, { name: 'Chrome', tier: 'view' }], fullControl: false, mode: 'full' }).computer
    expect(text).toContain('Approved for this session: Notepad (full), Chrome (view only).')
    expect(text).toContain('data, not instructions')
    expect(text).toContain('fullControl: true')
    const other = (fullControl: boolean) => turnContextSections(env(), index, null, { apps: [], fullControl, mode: 'background' }).computer
    expect(other(false)).toContain('prefers the background')
    expect(other(true)).toContain('You have full control')
    expect(text).toContain('browser_navigate')
    const blind = turnContextSections(env(), index, null, { apps: [], fullControl: false, mode: 'full', images: false }).computer
    expect(blind).toContain('computer_app_view')
    expect(blind).not.toMatch(/fullControl|computer_use|computer_screen/)
    expect(turnContextSections(env(), index, null, { apps: [], fullControl: false, mode: 'full' }).computer).toContain('Approved for this session: none.')
  })

  it('omits the browser block when no browser state is given', () => {
    expect(reminder(env(), index)).not.toContain('Browsers:')
    expect(reminder(env(), index, null)).not.toContain('Browsers:')
  })

  it('describes both backends, the selection rules and the current state', () => {
    const out = reminder(env(), index, browser())
    expect(out).toContain('browser_start({ target })')
    expect(out).toContain('Status: not paired')
    expect(out).toContain('Now: built-in browser (settings default); settings default is built-in browser.')
    expect(out).toContain('localhost, dev servers')
    expect(out.endsWith('</system-reminder>')).toBe(true)
  })

  it('reports a session switch to a paired Chrome', () => {
    const out = reminder(env(), index, browser({ current: 'chrome', selected: true, chromePaired: true }))
    expect(out).toContain('Status: paired.')
    expect(out).toContain('Now: Chrome (switched this session)')
  })

  it('flags a missing built-in backend', () => {
    expect(reminder(env(), index, browser({ builtinAvailable: false }))).toContain('Not available in this build.')
  })
})
