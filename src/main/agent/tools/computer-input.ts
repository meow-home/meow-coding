/** Names of the actions of Claude's computer tool, which many models know, → the fields of `computer_screen_act`. */
const CLICKS: Record<string, Record<string, unknown>> = {
  left_click: { type: 'click' },
  right_click: { type: 'click', button: 'right' },
  middle_click: { type: 'click', button: 'middle' },
  double_click: { type: 'click', count: 2 },
  triple_click: { type: 'click', count: 3 }
}
const OTHER_NAMES: Record<string, string> = {
  mouse_move: 'move', left_click_drag: 'drag', hold_key: 'key', press: 'key', keypress: 'key', type_text: 'type', input: 'type'
}

const MODIFIER = /^(?:ctrl|control|alt|shift|win|windows|cmd|meta|super)$/
const NUMBERS = ['x', 'y', 'toX', 'toY', 'element', 'count', 'repeat', 'amount', 'seconds']

type Fields = Record<string, unknown>

const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

/** `[430, 38]`, `"430,38"`, `"(430, 38)"` or `{ x: 430, y: 38 }` → numbers. */
export function toNumbers(value: unknown, length: number): number[] | undefined {
  const list = typeof value === 'string' ? value.match(/-?\d+(?:\.\d+)?/g) ?? []
    : isFields(value) ? (length === 4 ? [value.x, value.y, Number(value.x) + Number(value.width), Number(value.y) + Number(value.height)] : [value.x, value.y])
      : Array.isArray(value) ? value : []
  const numbers = list.map(item => (typeof item === 'number' || (typeof item === 'string' && item.trim() !== '') ? Number(item) : NaN))
  return numbers.length === length && numbers.every(Number.isFinite) ? numbers : undefined
}

function toArea(value: unknown): Fields | undefined {
  const [left, top, right, bottom] = toNumbers(value, 4) ?? []
  return left === undefined ? undefined : { x: left, y: top, width: right - left, height: bottom - top }
}

/**
 * Smaller models write the action list as text, forget the list around one action, quote numbers or use the words of
 * another tool. What they mean is clear, so it is put in the form of the schema, which still checks it.
 */
export function lenientActions(input: Fields): Fields {
  return mapActions(input, lenientAction)
}

/** For the background, which has only the plain left click. Any other is left for the schema to refuse, not turned into one. */
export function lenientAppActions(input: Fields): Fields {
  return mapActions(input, raw => {
    const action = lenientAction(raw)
    if (action.type !== 'click') return action
    if (action.button !== undefined && action.button !== 'left') return { ...action, type: `${action.button}_click` }
    return Number(action.count ?? 1) > 1 ? { ...action, type: 'double_click' } : action
  })
}

function mapActions(input: Fields, each: (raw: Fields) => Fields): Fields {
  let { actions } = input
  if (typeof actions === 'string') {
    try {
      actions = JSON.parse(actions)
    } catch {
      return input
    }
  }
  if (isFields(actions)) actions = [actions]
  if (!Array.isArray(actions)) return input
  let target: Fields = {}
  const list = actions.map(raw => {
    if (!isFields(raw)) return raw
    const action = each(raw)
    // After a click on a field, text and keys are for that field.
    if ((action.type === 'type' || action.type === 'key') && action.element === undefined && action.x === undefined) return { ...target, ...action }
    if (action.element !== undefined) target = { element: action.element }
    else if (action.x !== undefined) target = { x: action.x, y: action.y }
    return action
  })
  return { ...input, actions: list, summary: input.summary || 'Working in the app' }
}

function lenientAction(raw: Fields): Fields {
  const action: Fields = { ...raw }
  const name = String(raw.type ?? raw.action ?? '').trim().toLowerCase()
  if (name) Object.assign(action, { type: OTHER_NAMES[name] ?? name }, CLICKS[name])
  delete action.action
  const point = toNumbers(raw.coordinate, 2)
  const start = toNumbers(raw.start_coordinate, 2)
  if (action.type === 'drag' && start && point) Object.assign(action, { x: start[0], y: start[1], toX: point[0], toY: point[1] })
  else if (point && raw.x === undefined) Object.assign(action, { x: point[0], y: point[1] })
  if (action.type === 'key' && raw.key === undefined && typeof raw.text === 'string') {
    action.key = raw.text
    delete action.text
  }
  action.direction ??= raw.scroll_direction
  action.amount ??= raw.scroll_amount
  action.seconds ??= raw.duration
  if (action.type === 'zoom' && (Array.isArray(raw.region) || typeof raw.region === 'string')) action.region = toArea(raw.region)
  for (const field of NUMBERS) {
    const value = action[field]
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) action[field] = Number(value)
  }
  // Fields that belong to other actions are often filled with null.
  for (const [field, value] of Object.entries(action)) if (value === null || value === undefined) delete action[field]
  return action
}

/** A call of `computer_use` → one action of `computer_screen_act`. */
export function toOneAction(input: Fields): Fields {
  const { summary: _summary, display: _display, ...fields } = input
  const action = lenientAction(fields)
  const names = typeof fields.text === 'string' ? fields.text.toLowerCase().split('+').map(name => name.trim()) : []
  // Some models describe the target here, which is no key.
  if (action.type === 'click' && names.length && names.every(name => MODIFIER.test(name))) {
    action.modifiers = names.map(name => (name === 'control' ? 'ctrl' : name))
  }
  if (action.type === 'click' || action.type === 'scroll') delete action.text
  return action
}

/** Same as `lenientActions`, for the fields of `computer_use`. */
export function lenientUse(input: Fields): Fields {
  const use: Fields = { ...input, action: input.action ?? input.type }
  if (use.action === 'click') use.action = 'left_click'
  if (use.action === 'move') use.action = 'mouse_move'
  if (use.action === 'drag') use.action = 'left_click_drag'
  use.coordinate = toNumbers(input.coordinate ?? { x: input.x, y: input.y }, 2)
  use.start_coordinate = toNumbers(input.start_coordinate, 2)
  use.region = toNumbers(input.region, 4)
  use.text ??= input.key
  for (const field of ['scroll_amount', 'duration', 'repeat']) if (typeof use[field] === 'string') use[field] = Number(use[field])
  if (typeof use.display === 'number') use.display = String(use.display)
  for (const [field, value] of Object.entries(use)) if (value === null || value === undefined || value === '') delete use[field]
  return use
}
