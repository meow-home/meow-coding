import type { BrowserCommandResult } from './browser-types'

/** Structurally a `QuestionPrompt`; kept local so the extension build does not pull in `types.ts`. */
export interface EvaluatePrompt {
  header: string
  question: string
  options: Array<{ label: string; description?: string }>
  custom: false
}

export const MAX_EVALUATE_EXPRESSION_CHARS = 20_000
export const MAX_EVALUATE_RESULT_CHARS = 50_000
const MAX_PROMPT_SCRIPT_CHARS = 4_000

export const EVALUATE_RUN_ONCE = 'Run once'
export const EVALUATE_ALWAYS = 'Always allow'
export const EVALUATE_DENY = 'Deny'

/** The per-call approval prompt: the user sees where the script runs and the script itself. */
export function evaluatePrompt(site: string, expression: string): EvaluatePrompt {
  const shown = expression.length > MAX_PROMPT_SCRIPT_CHARS
    ? `${expression.slice(0, MAX_PROMPT_SCRIPT_CHARS)}\n… (${expression.length - MAX_PROMPT_SCRIPT_CHARS} more characters)`
    : expression
  return {
    header: 'Run a script in this page?',
    question: 'Run a script in this page? It acts with your signed-in session on this site.\n' +
      `browser_evaluate on ${site}\n\n${shown}`,
    options: [
      { label: EVALUATE_RUN_ONCE, description: 'Run this script only this time' },
      { label: EVALUATE_ALWAYS, description: 'Stop asking for browser_evaluate in this project' },
      { label: EVALUATE_DENY, description: 'Do not run the script' }
    ],
    custom: false
  }
}

/**
 * `Runtime.evaluate` parameters shared by the built-in browser and the Chrome
 * extension. `replMode` lets the script use top-level `await` and return its
 * last expression, the way a DevTools console does.
 */
export function evaluateParams(expression: string): Record<string, unknown> {
  return {
    expression,
    awaitPromise: true,
    returnByValue: true,
    replMode: true,
    userGesture: false
  }
}

interface EvaluateResponse {
  result?: { type?: string; subtype?: string; value?: unknown; description?: string; unserializableValue?: string }
  exceptionDetails?: { text?: string; exception?: { description?: string; value?: unknown } }
}

/** Turns a `Runtime.evaluate` response into a bounded command result. */
export function formatEvaluateResult(raw: unknown): BrowserCommandResult {
  const res = (raw ?? {}) as EvaluateResponse
  if (res.exceptionDetails) {
    const details = res.exceptionDetails
    const message = details.exception?.description
      ?? (details.exception?.value !== undefined ? String(details.exception.value) : undefined)
      ?? details.text
      ?? 'script threw'
    return { ok: false, error: `script error: ${message.slice(0, 2_000)}` }
  }
  const result = res.result ?? {}
  const type = result.subtype ? `${result.type}:${result.subtype}` : String(result.type ?? 'undefined')
  let value: unknown
  if (result.unserializableValue !== undefined) value = result.unserializableValue
  else if ('value' in result) value = result.value
  else value = result.description ?? null
  let text: string
  try {
    text = typeof value === 'string' ? value : JSON.stringify(value) ?? 'null'
  } catch {
    text = String(value)
  }
  if (text.length <= MAX_EVALUATE_RESULT_CHARS) {
    return { ok: true, data: { type, value: value ?? null } }
  }
  return {
    ok: true,
    data: { type, truncated: true, length: text.length, value: text.slice(0, MAX_EVALUATE_RESULT_CHARS) }
  }
}
