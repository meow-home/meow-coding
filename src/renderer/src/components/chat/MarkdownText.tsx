import { useMemo } from 'react'
import { marked } from 'marked'
import markedKatex from 'marked-katex-extension'
import DOMPurify from 'dompurify'
import { normalizeMarkdownTables } from './markdownTable'
import { escapeSingleDollars } from './markdownMath'
import { isPathLike } from './markdownPaths'
import { shellLanguage } from './commandBlocks'
import { useT } from '../../i18n'

interface Props {
  text: string
  onOpenFile?: (path: string) => void
  onRunCommand?: (command: string) => void
}

marked.setOptions({ gfm: true, breaks: true })
marked.use(markedKatex({ throwOnError: false, nonStandard: true }))

const DOMPURIFY_CONFIG = {
  ADD_TAGS: [
    'math',
    'annotation',
    'semantics',
    'mtext',
    'mn',
    'mo',
    'mi',
    'mspace',
    'mover',
    'munder',
    'munderover',
    'msup',
    'msub',
    'msubsup',
    'mfrac',
    'mroot',
    'msqrt',
    'mtable',
    'mtr',
    'mtd',
    'mlabeledtr',
    'mrow'
  ],
  ADD_ATTR: ['aria-hidden', 'tabindex', 'style', 'encoding', 'mathvariant']
}

// Static icons for the command box. Built with the DOM API after sanitizing,
// so they never travel through the markdown HTML string.
const ICON_ATTRS =
  'xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" ' +
  'stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"'
const ICON_RUN = `<svg ${ICON_ATTRS}><path fill="currentColor" stroke="none" d="M7 6.2c0-1.8 1.9-2.9 3.4-2l9 5.8a2.4 2.4 0 0 1 0 4l-9 5.8c-1.5.9-3.4-.2-3.4-2V6.2Z"/></svg>`
const ICON_COPY = `<svg ${ICON_ATTRS}><path fill="currentColor" stroke="none" d="M12 8.5h4.5a4 4 0 0 1 4 4v4a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4v-4a4 4 0 0 1 4-4ZM7.5 3.5H12A4 4 0 0 1 15.8 6.8H12A5.7 5.7 0 0 0 6.3 12.5v3.3A4 4 0 0 1 3.5 12V7.5a4 4 0 0 1 4-4Z"/></svg>`
const ICON_CHECK = `<svg ${ICON_ATTRS}><path d="M20 6 9 17l-5-5"/></svg>`

function commandButton(doc: Document, action: 'run' | 'copy', label: string, icon: string): HTMLButtonElement {
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = 'chat-cmd-btn'
  btn.dataset.cmdAction = action
  btn.title = label
  btn.setAttribute('aria-label', label)
  btn.innerHTML = icon
  return btn
}

// Wraps a shell fence in a command box: the code on the left, Run/Copy on the
// right. The command itself stays the code element's text, so the buttons read
// it back instead of duplicating it into an attribute (multi-line safe).
function decorateCommandBlock(doc: Document, pre: Element, runLabel: string, copyLabel: string): void {
  pre.classList.add('chat-cmd-text')
  const box = doc.createElement('div')
  box.className = 'chat-cmd'
  const actions = doc.createElement('div')
  actions.className = 'chat-cmd-actions'
  actions.append(
    commandButton(doc, 'run', runLabel, ICON_RUN),
    commandButton(doc, 'copy', copyLabel, ICON_COPY)
  )
  pre.replaceWith(box)
  box.append(pre, actions)
}

// Every other fence becomes a code panel: a header with the fence's language and
// a Copy button over the code. The code scrolls below the header, so Copy stays
// in place on long lines.
function decorateCodeBlock(doc: Document, pre: Element, language: string, copyLabel: string): void {
  pre.classList.add('chat-code-text')
  const box = doc.createElement('div')
  box.className = 'chat-code'
  const head = doc.createElement('div')
  head.className = 'chat-code-head'
  const lang = doc.createElement('span')
  lang.className = 'chat-code-lang'
  lang.textContent = language
  const copy = doc.createElement('button')
  copy.type = 'button'
  copy.className = 'chat-code-copy'
  copy.dataset.codeCopy = ''
  setCopyContent(copy, ICON_COPY, copyLabel)
  head.append(lang, copy)
  pre.replaceWith(box)
  box.append(head, pre)
}

function setCopyContent(button: HTMLElement, icon: string, label: string): void {
  const text = button.ownerDocument.createElement('span')
  text.textContent = label
  button.innerHTML = icon
  button.append(text)
}

function commandText(button: HTMLElement): string {
  const code = button.closest('.chat-cmd')?.querySelector('.chat-cmd-text')
  return (code?.textContent ?? '').replace(/\s+$/, '')
}

export default function MarkdownText({ text, onOpenFile, onRunCommand }: Props) {
  const t = useT()
  const canRun = Boolean(onRunCommand)
  const runLabel = t('Run in terminal')
  const copyLabel = t('Copy command')
  const copyCodeLabel = t('Copy')
  const copiedLabel = t('Copied!')
  const codeLabel = t('Code')
  const html = useMemo(() => {
    const raw = marked.parse(escapeSingleDollars(normalizeMarkdownTables(text)), { async: false }) as string
    const sanitized = DOMPurify.sanitize(raw, DOMPURIFY_CONFIG)
    // Post-process instead of a custom marked renderer: keeps the default
    // renderer for link text/escaping and avoids global marked.use mutations.
    const doc = new DOMParser().parseFromString(sanitized, 'text/html')
    doc.querySelectorAll('a[href]').forEach(a => {
      const href = a.getAttribute('href') ?? ''
      if (href.startsWith('#') || /^(https?|mailto):/i.test(href)) return
      if (isPathLike(href)) {
        a.setAttribute('href', '#')
        a.setAttribute('data-file', href)
        a.classList.add('chat-file-link')
      }
    })
    doc.querySelectorAll('code').forEach(code => {
      // Code blocks (fenced/indented) are never file links — only inline code
      // can reference a path. Without this a long block whose last line ends
      // in .ext gets underlined like a link.
      if (code.closest('pre')) return
      const codeText = code.textContent?.trim() ?? ''
      if (isPathLike(codeText)) {
        code.setAttribute('data-file', codeText)
        code.classList.add('chat-file-link')
      }
    })
    doc.querySelectorAll('pre > code').forEach(code => {
      const pre = code.parentElement
      if (!pre) return
      const language = code.className.match(/(?:^|\s)language-(\S+)/)?.[1]
      if (canRun && shellLanguage(language)) {
        decorateCommandBlock(doc, pre, runLabel, copyLabel)
      } else {
        decorateCodeBlock(doc, pre, language ?? codeLabel, copyCodeLabel)
      }
    })
    return doc.body.innerHTML
  }, [text, canRun, runLabel, copyLabel, copyCodeLabel, codeLabel])

  const onClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd-action]')
    if (btn) {
      const command = commandText(btn)
      if (!command) return
      if (btn.dataset.cmdAction === 'run') {
        onRunCommand?.(command)
      } else {
        void navigator.clipboard.writeText(command).then(() => {
          btn.classList.add('copied')
          btn.innerHTML = ICON_CHECK
          setTimeout(() => {
            btn.classList.remove('copied')
            btn.innerHTML = ICON_COPY
          }, 1500)
        }).catch(() => {})
      }
      return
    }
    const copyBtn = (e.target as HTMLElement).closest<HTMLElement>('[data-code-copy]')
    if (copyBtn) {
      const code = copyBtn.closest('.chat-code')?.querySelector('.chat-code-text')?.textContent ?? ''
      void navigator.clipboard.writeText(code.replace(/\n$/, '')).then(() => {
        copyBtn.classList.add('copied')
        setCopyContent(copyBtn, ICON_CHECK, copiedLabel)
        setTimeout(() => {
          copyBtn.classList.remove('copied')
          setCopyContent(copyBtn, ICON_COPY, copyCodeLabel)
        }, 1500)
      }).catch(() => {})
      return
    }
    if (!onOpenFile) return
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-file]')
    if (!el) return
    const p = el.getAttribute('data-file')
    if (p) {
      e.preventDefault()
      onOpenFile(p)
    }
  }

  return (
    <div className="chat-text chat-md" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
  )
}
