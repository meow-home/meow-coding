export function appendStreamDelta(buffer: string, delta: string): string {
  return buffer + delta
}

/** Fill `{name}` placeholders; unknown keys are left untouched. */
export function interpolate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (
    params[key] === undefined ? match : String(params[key])
  ))
}
