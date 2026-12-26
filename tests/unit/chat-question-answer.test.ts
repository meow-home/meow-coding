import { describe, expect, test } from 'vitest'
import type { ToolCallData } from '../../src/shared/types'
import { answeredQuestion, buildQuestionAnswer } from '../../src/renderer/src/components/chat/questionAnswer'

describe('buildQuestionAnswer', () => {
  test('text-only question (no options) submits the typed answer', () => {
    const text = buildQuestionAnswer({
      options: undefined,
      customInput: false,
      questionText: 'nguyen.vana',
      selectedOptions: []
    })
    expect(text).toBe('nguyen.vana')
  })

  test('text-only question with empty text returns empty', () => {
    const text = buildQuestionAnswer({
      options: undefined,
      customInput: false,
      questionText: '   ',
      selectedOptions: []
    })
    expect(text).toBe('')
  })

  test('selected options are kept when custom input is not active', () => {
    const text = buildQuestionAnswer({
      options: [{ label: 'Option A' }, { label: 'Option B' }],
      customInput: false,
      questionText: '',
      selectedOptions: ['Option A']
    })
    expect(text).toBe('Option A')
  })

  test('custom input text is appended after selected options', () => {
    const text = buildQuestionAnswer({
      options: [{ label: 'Option A' }],
      customInput: true,
      questionText: 'custom answer',
      selectedOptions: ['Option A']
    })
    expect(text).toBe('Option A, custom answer')
  })

  test('multiple selected options are joined with comma', () => {
    const text = buildQuestionAnswer({
      options: [{ label: 'A' }, { label: 'B' }],
      customInput: false,
      questionText: '',
      selectedOptions: ['A', 'B']
    })
    expect(text).toBe('A, B')
  })
})

describe('answeredQuestion', () => {
  const call = (input: Record<string, unknown>, rest: Partial<ToolCallData> = {}): ToolCallData =>
    ({ id: 'q1', tool: 'question', input: { question: 'Which?', ...input }, permission: 'allowed', ...rest })
  const answered = (input: Record<string, unknown>, answer: string) =>
    answeredQuestion(call(input, { output: `User answered: ${answer}`, metadata: { answer } }))

  test('marks the picked option', () => {
    expect(answered({ options: [{ label: 'A' }, { label: 'B' }] }, 'B')).toMatchObject({ selected: ['B'], custom: '', answer: 'B' })
  })

  test('splits several picks and typed text, with labels that contain commas', () => {
    const options = [{ label: 'Red' }, { label: 'Red, dark' }, { label: 'Blue' }]
    expect(answered({ options, multiple: true }, 'Red, dark, Blue, and a, b'))
      .toMatchObject({ selected: ['Red, dark', 'Blue'], custom: 'and a, b' })
  })

  test('a typed answer to a single choice stays whole', () => {
    expect(answered({ options: [{ label: 'A' }] }, 'A, but later')).toMatchObject({ selected: [], custom: 'A, but later' })
  })

  test('splits the question after its first paragraph, but not inside a code fence', () => {
    expect(answered({ question: 'Title\n\nMore\n\nEnd' }, 'x')).toMatchObject({ title: 'Title', detail: 'More\n\nEnd' })
    expect(answered({ question: '```\na\n\nb\n```' }, 'x')?.detail).toBe('')
  })

  test('a skipped question has no answer, even with a harness note on the error', () => {
    expect(answeredQuestion(call({}, { error: 'question: user did not answer\nnote' }))).toMatchObject({ answer: null, selected: [] })
  })

  test('leaves waiting, failed and malformed calls to the tool cluster', () => {
    expect(answeredQuestion(call({}, { permission: 'pending' }))).toBeNull()
    expect(answeredQuestion(call({}, { error: 'boom' }))).toBeNull()
    expect(answeredQuestion(call({ question: 3 }, { metadata: { answer: 'x' } }))).toBeNull()
    expect(answered({ options: 'A' }, 'x')).toMatchObject({ options: [], custom: 'x' })
  })
})
