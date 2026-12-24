import { describe, expect, it } from 'vitest'
import { marked } from 'marked'
import markedKatex from 'marked-katex-extension'
import { escapeSingleDollars } from '../../src/renderer/src/components/chat/markdownMath'

marked.use(markedKatex({ throwOnError: false, nonStandard: true }))

/** Renders the way `MarkdownText` does, minus the sanitizer/DOMPurify pass. */
function render(text: string): string {
  return marked.parse(escapeSingleDollars(text), { async: false }) as string
}

describe('escapeSingleDollars', () => {
  it('escapes a lone dollar so two prices in one sentence stay prose', () => {
    const text = 'nếu bạn nhận cả 10 đầu việc với $10 thì chắc chắn họ giao hết — và bạn mất 2 ngày cho $10. Giờ'
    const html = render(text)
    expect(html).not.toContain('katex')
    expect(html).toContain('$10 thì chắc chắn')
    expect(html).toContain('$10. Giờ')
  })

  it('keeps $$…$$ math working, inline and as a block', () => {
    expect(render('Euler: $$E = mc^2$$')).toContain('katex')
    expect(render('$$\n\\frac{a}{b}\n$$')).toContain('katex-display')
  })

  it('leaves code alone: fenced blocks, inline spans and an existing escape', () => {
    const fenced = '```sh\necho $HOME and $PATH\n```'
    expect(escapeSingleDollars(fenced)).toBe(fenced)
    const inline = 'run `echo $HOME` now'
    expect(escapeSingleDollars(inline)).toBe(inline)
    expect(escapeSingleDollars('already \\$5')).toBe('already \\$5')
  })

  it('does not touch a line that only has one price', () => {
    expect(render('The price is $100 for this item.')).not.toContain('katex')
  })
})
