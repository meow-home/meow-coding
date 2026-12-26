import type { QuestionOption } from './types'

// The model sometimes returns `options` as a non-array (e.g. a string) or as
// an array of plain strings instead of `{ label }` objects. The schema is only
// used to build the input schema sent to the model, never to validate the
// actual arguments, so a malformed value used to flow straight through to the
// UI and crash the renderer (`options.map is not a function`) or render no
// choices at all. Coerce every shape to a valid `{ label }` array (or drop it)
// before it reaches the prompt.
export function normalizeOptions(options: unknown): QuestionOption[] | undefined {
  if (!Array.isArray(options)) return undefined
  const valid: QuestionOption[] = []
  for (const o of options) {
    if (typeof o === 'string' && o.trim()) {
      valid.push({ label: o.trim() })
    } else if (o && typeof o === 'object' && typeof (o as QuestionOption).label === 'string') {
      valid.push({ label: (o as QuestionOption).label, description: (o as QuestionOption).description })
    }
  }
  return valid.length > 0 ? valid : undefined
}

// The `question` tool's error when the user skipped the question or stopped the turn.
export const QUESTION_UNANSWERED = 'question: user did not answer'
