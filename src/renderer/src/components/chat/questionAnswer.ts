import { normalizeOptions, QUESTION_UNANSWERED } from '@shared/question'
import type { QuestionOption, ToolCallData } from '@shared/types'

// Builds the submitted answer text for a question prompt. The typed input
// counts as the answer whenever the input is visible: either the user
// explicitly opened custom input, or the question has no options at all
// (pure text question) — in which case the input is shown by default.
export function buildQuestionAnswer(args: {
  options?: QuestionOption[]
  customInput: boolean
  questionText: string
  selectedOptions: string[]
}): string {
  const parts = [...args.selectedOptions]
  const inputVisible = args.customInput || !args.options?.length
  if (inputVisible && args.questionText.trim()) parts.push(args.questionText.trim())
  return parts.join(', ')
}

export interface AnsweredQuestion {
  /** First paragraph of the question, always visible. */
  title: string
  /** The rest of the question, shown when the row is open. */
  detail: string
  options: QuestionOption[]
  /** Labels the user picked. */
  selected: string[]
  /** Text the user typed instead of, or on top of, the options. */
  custom: string
  /** The answer as it was sent; null when the question was skipped. */
  answer: string | null
}

function splitQuestion(question: string): { title: string; detail: string } {
  const text = question.trim()
  const gap = /\n\s*\n/.exec(text)
  // A blank line inside a code fence is not a paragraph break.
  if (!gap || text.slice(0, gap.index).includes('```')) return { title: text, detail: '' }
  return { title: text.slice(0, gap.index), detail: text.slice(gap.index + gap[0].length) }
}

// Reverses buildQuestionAnswer. Labels may contain ", " themselves, so known
// labels are matched off the front, longest first, instead of splitting.
function splitAnswer(answer: string, options: QuestionOption[], multiple: boolean): { selected: string[]; custom: string } {
  const labels = options.map(o => o.label)
  if (labels.includes(answer)) return { selected: [answer], custom: '' }
  if (!multiple) return { selected: [], custom: answer }
  const left = [...labels].sort((a, b) => b.length - a.length)
  const selected: string[] = []
  let rest = answer
  while (rest) {
    const i = left.findIndex(l => rest === l || rest.startsWith(`${l}, `))
    if (i < 0) break
    const [label] = left.splice(i, 1)
    selected.push(label)
    rest = rest.slice(label.length + 2)
  }
  return { selected, custom: rest }
}

/** A finished `question` call as the feed shows it; null while it waits, or when it failed for another reason. */
export function answeredQuestion(call: ToolCallData): AnsweredQuestion | null {
  if (call.tool !== 'question' || call.permission !== 'allowed') return null
  const { question, options: rawOptions, multiple } = call.input ?? {}
  if (typeof question !== 'string' || !question.trim()) return null
  const answer = typeof call.metadata?.answer === 'string' ? call.metadata.answer : null
  // startsWith: the loop may append a harness note to the error.
  if (answer === null && !call.error?.startsWith(QUESTION_UNANSWERED)) return null
  const options = normalizeOptions(rawOptions) ?? []
  return {
    ...splitQuestion(question),
    options,
    ...(answer === null ? { selected: [], custom: '' } : splitAnswer(answer, options, multiple === true)),
    answer
  }
}
