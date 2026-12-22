import { describe, expect, it } from 'vitest'
import {
  MAX_EVALUATE_RESULT_CHARS, evaluateParams, evaluatePrompt, formatEvaluateResult
} from '../../../src/shared/browser-evaluate'

describe('browser evaluate helpers', () => {
  it('evaluates like a console: awaited, by value, repl mode, no user gesture', () => {
    expect(evaluateParams('1')).toEqual({
      expression: '1', awaitPromise: true, returnByValue: true, replMode: true, userGesture: false
    })
  })

  it('returns JSON values with their type', () => {
    expect(formatEvaluateResult({ result: { type: 'object', value: { a: [1, 2] } } }))
      .toEqual({ ok: true, data: { type: 'object', value: { a: [1, 2] } } })
    expect(formatEvaluateResult({ result: { type: 'undefined' } }))
      .toEqual({ ok: true, data: { type: 'undefined', value: null } })
    expect(formatEvaluateResult({ result: { type: 'number', unserializableValue: 'NaN' } }))
      .toEqual({ ok: true, data: { type: 'number', value: 'NaN' } })
  })

  it('truncates a large value and says so', () => {
    const big = 'x'.repeat(MAX_EVALUATE_RESULT_CHARS + 10)
    const result = formatEvaluateResult({ result: { type: 'string', value: big } })
    expect(result).toEqual({
      ok: true,
      data: { type: 'string', truncated: true, length: big.length, value: big.slice(0, MAX_EVALUATE_RESULT_CHARS) }
    })
  })

  it('maps an exception to an error, preferring its description', () => {
    expect(formatEvaluateResult({ exceptionDetails: { text: 'Uncaught', exception: { description: 'TypeError: x' } } }))
      .toEqual({ ok: false, error: 'script error: TypeError: x' })
    expect(formatEvaluateResult({ exceptionDetails: { text: 'Uncaught', exception: { value: 'thrown string' } } }))
      .toEqual({ ok: false, error: 'script error: thrown string' })
    expect(formatEvaluateResult({ exceptionDetails: { text: 'Uncaught' } }))
      .toEqual({ ok: false, error: 'script error: Uncaught' })
  })

  it('shows a long script in the prompt only up to a limit', () => {
    const prompt = evaluatePrompt('https://example.com', 'a'.repeat(5_000))
    expect(prompt.question).toContain('browser_evaluate on https://example.com')
    expect(prompt.question).toContain('(1000 more characters)')
    expect(prompt.options.map(o => o.label)).toEqual(['Run once', 'Always allow', 'Deny'])
  })
})
