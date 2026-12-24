export interface Chord {
  /** Virtual key codes, in the order they are pressed. */
  codes: number[]
  /** Reaches Windows itself, whichever app is in front. */
  system: boolean
  /** One key that moves, confirms or cancels, without a modifier. */
  navigation: boolean
}

const MODIFIERS: Record<string, number> = { ctrl: 0x11, control: 0x11, alt: 0x12, shift: 0x10, win: 0x5b, windows: 0x5b, super: 0x5b, meta: 0x5b, cmd: 0x5b }

const NAVIGATION: Record<string, number> = {
  enter: 0x0d, return: 0x0d, tab: 0x09, escape: 0x1b, esc: 0x1b, backspace: 0x08, delete: 0x2e, del: 0x2e, insert: 0x2d,
  home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22, left: 0x25, up: 0x26, right: 0x27, down: 0x28
}

/** Positions of a US keyboard. Text is entered with `type`, which does not depend on the layout. */
const OTHERS: Record<string, number> = {
  space: 0x20, menu: 0x5d, plus: 0xbb, '=': 0xbb, minus: 0xbd, '-': 0xbd, ',': 0xbc, '.': 0xbe, '/': 0xbf, '`': 0xc0, ';': 0xba,
  '[': 0xdb, '\\': 0xdc, ']': 0xdd, "'": 0xde
}

const ORDER = ['win', 'ctrl', 'alt', 'shift']

/** The only shortcuts of Windows that Meow may press. Others lock the computer, record it or run commands. */
const SYSTEM = new Set([
  'win', 'win+d', 'win+e', 'win+s', 'win+up', 'win+down', 'win+left', 'win+right', 'win+tab', 'alt+tab', 'alt+shift+tab', 'ctrl+escape'
])
const REFUSED = new Set(['ctrl+shift+escape', 'ctrl+alt+delete', 'alt+escape', 'alt+space'])

/** `ctrl+shift+s` → key codes, or what is wrong with it as text. */
export function parseChord(text: string): Chord | string {
  const parts = text.trim().toLowerCase().split('+').map(part => part.trim())
  // "ctrl++" means the plus key.
  if (parts.length > 1 && parts.at(-1) === '') parts.splice(-2, 2, 'plus')
  const modifiers = new Set<string>()
  let key: { name: string; code: number } | undefined
  for (const part of parts) {
    const modifier = MODIFIERS[part]
    if (modifier !== undefined) {
      modifiers.add(ORDER.find(name => MODIFIERS[name] === modifier)!)
      continue
    }
    if (key) return `"${text}" has more than one key`
    const code = NAVIGATION[part] ?? OTHERS[part] ?? functionKey(part) ?? (/^[a-z0-9]$/.test(part) ? part.toUpperCase().charCodeAt(0) : undefined)
    if (code === undefined) return `unknown key "${part}"; use "type" for text`
    key = { name: Object.keys(NAVIGATION).find(name => NAVIGATION[name] === code) ?? part, code }
  }
  if (!key && !(modifiers.size === 1 && modifiers.has('win'))) return `"${text}" has no key besides the modifiers`
  const held = ORDER.filter(name => modifiers.has(name))
  const name = [...held, ...(key ? [key.name] : [])].join('+')
  const system = SYSTEM.has(name)
  if (!system && (modifiers.has('win') || REFUSED.has(name))) {
    return `"${text}" is a shortcut of Windows that Meow may not press${/s$|printscreen/.test(name) ? '; take pictures with the action "screenshot"' : ''}`
  }
  return {
    codes: [...held.map(modifier => MODIFIERS[modifier]), ...(key ? [key.code] : [])],
    system,
    navigation: held.length === 0 && key !== undefined && key.name in NAVIGATION
  }
}

export function modifierCodes(names: string[]): number[] {
  return names.map(name => MODIFIERS[name]).filter(code => code !== undefined)
}

function functionKey(name: string): number | undefined {
  const n = Number(/^f(\d{1,2})$/.exec(name)?.[1])
  return n >= 1 && n <= 12 ? 0x6f + n : undefined
}
