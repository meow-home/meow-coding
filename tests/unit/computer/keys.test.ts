import { describe, expect, it } from 'vitest'
import { modifierCodes, parseChord } from '../../../src/main/computer/keys'

const codes = (text: string): unknown => {
  const chord = parseChord(text)
  return typeof chord === 'string' ? chord : chord.codes
}

describe('parseChord', () => {
  it('reads keys and modifiers in any spelling and order', () => {
    expect(codes('Ctrl+S')).toEqual([0x11, 0x53])
    expect(codes('shift + control + F12')).toEqual([0x11, 0x10, 0x7b])
    expect(codes('ctrl++')).toEqual([0x11, 0xbb])
    expect(codes('Return')).toEqual([0x0d])
    expect(codes('5')).toEqual([0x35])
  })

  it('tells what is wrong', () => {
    for (const text of ['', 'ctrl', 'ctrl+alt', 'a+b', 'hello', 'f13']) expect(codes(text)).toEqual(expect.any(String))
  })

  it('allows the shortcuts of Windows that open and switch apps', () => {
    for (const text of ['win', 'win+d', 'alt+tab', 'ctrl+esc', 'win+left']) expect(parseChord(text)).toMatchObject({ system: true })
    expect(parseChord('alt+f4')).toMatchObject({ system: false })
  })

  it('refuses those that lock, record or run commands, however they are written', () => {
    for (const text of ['win+r', 'win+x', 'win+l', 'win+h', 'win+g', 'windows+shift+s', 'shift+cmd+s', 'ctrl+shift+esc', 'alt+ctrl+del', 'win+ctrl+d', 'alt+space']) {
      expect(codes(text), text).toContain('may not press')
    }
    expect(codes('win+shift+s')).toContain('screenshot')
  })

  it('marks keys that cannot write text', () => {
    expect(parseChord('enter')).toMatchObject({ navigation: true })
    for (const text of ['a', 'space', 'ctrl+v', 'shift+tab']) expect(parseChord(text)).toMatchObject({ navigation: false })
  })
})

it('modifierCodes', () => expect(modifierCodes(['ctrl', 'shift'])).toEqual([0x11, 0x10]))
