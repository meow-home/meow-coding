import { describe, expect, it } from 'vitest'
import { applyTextEdit, missHint, planTextEdit } from '../../src/main/agent/tools/text-match'

const edit = (source: string, from: string, to: string) => {
  const plan = planTextEdit(source, from, to)
  return { count: plan.matches.length, text: applyTextEdit(source, plan) }
}

describe('planTextEdit', () => {
  it('replaces an exact match', () => {
    expect(edit('one\ntwo', 'two', '2')).toEqual({ count: 1, text: 'one\n2' })
  })
  it('maps an LF search onto a CRLF file and keeps CRLF', () => {
    expect(edit('one\r\ntwo\r\nthree', 'two\nthree', 'a\nb')).toEqual({ count: 1, text: 'one\r\na\r\nb' })
  })
  it('counts every match and finds none for an empty search', () => {
    expect(edit('x\r\nx\r\n', 'x', 'yy')).toEqual({ count: 2, text: 'yy\r\nyy\r\n' })
    expect(planTextEdit('x', '', 'y').matches).toEqual([])
  })
  it('keeps the endings of unchanged lines in a mixed-ending file', () => {
    expect(edit('a\r\nb\nc\r\nd', 'a\nb\nc', 'a\nB\nc').text).toBe('a\r\nB\nc\r\nd')
  })
  it('folds typographic quotes, dashes and spaces', () => {
    expect(edit('say(“hi”) — it’s\u00A0ok', 'say("hi") - it\'s ok', 'x')).toEqual({ count: 1, text: 'x' })
  })
  it('ignores trailing whitespace on whole lines only', () => {
    expect(edit('if (a) {  \n  b\t\n}\n', 'if (a) {\n  b\n}', 'c')).toEqual({ count: 1, text: 'c\n' })
    // Leading indentation still has to match: it decides which block is meant.
    expect(planTextEdit('    b\n', '  b\n  c', 'x').matches).toEqual([])
  })
  it('prefers an exact match over a tolerant one', () => {
    expect(edit("‘a’\n'a'", "'a'", 'z')).toEqual({ count: 1, text: '‘a’\nz' })
  })
  it('does not match a search made of blank lines tolerantly', () => {
    expect(planTextEdit('a\n  \n\t\nb', ' \n ', 'x').matches).toEqual([])
  })
})

describe('missHint', () => {
  it('says when the new text is already there', () => {
    expect(missHint('const total = sum(items)\n', 'const total = 0', 'const total = sum(items)')).toMatch(/already in the file/)
  })
  it('shows the closest lines when indentation differs', () => {
    const hint = missHint('x\nfunction f() {\n\t\treturn 1\n}\n', 'function f() {\n  return 1\n}', 'y')
    expect(hint).toContain('2: function f() {')
    expect(hint).toContain('3: \t\treturn 1')
  })
  it('stays silent when nothing is close', () => {
    expect(missHint('alpha\nbeta\n', 'gamma\ndelta', 'y')).toBe('')
  })
})
