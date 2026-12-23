import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { AgentMode, Command, FileSuggestion, ImageAttachment } from '@shared/types'
import { ArrowRight, Paperclip, X } from 'lucide-react'
import { useT } from '../../i18n'
import AddMenu from './AddMenu'
import MeowPet from './MeowPet'
import type { MeowPetEvent } from './MeowPet'
import ModePicker from './ModePicker'
import ModelPicker from './ModelPicker'
import VariantPicker from './VariantPicker'
import { parseCommandInput } from './parseCommandInput'
import { attachmentMeta } from './attachment-meta'
import FileIcon from '../files/file-icon'

export interface ChatInputHandle {
  /** Opens the native file picker to attach files (driven by the composer's "+" menu). */
  openFilePicker(): void
  /** Inserts text at current caret (or replaces selection) without submitting. */
  insertText(text: string): void
  /** Replaces the draft (text + attachments), e.g. a queued message pulled back for editing. */
  setDraft(text: string, images?: ImageAttachment[]): void
}

interface Props {
  agentId: string
  running: boolean
  /** One-shot mascot reaction pushed by the panel when a turn ends. */
  petEvent?: MeowPetEvent | null
  /** Which half of the running turn: waiting for the first token, or streaming it. */
  phase?: 'thinking' | 'typing'
  mode: AgentMode
  commands: Command[]
  variant: string
  variants: string[]
  /** Queued messages waiting behind the running turn (enables Alt+Enter). */
  queuedCount: number
  onSubmit(text: string, images: ImageAttachment[]): void
  onStop(): void
  onVariantChange?(v: string): void
  onModeChange?(m: AgentMode): void
  /** Send the first queued message now instead of waiting for the turn to end. */
  onSendQueuedNow?(): void
}

const MAX_MENU_ITEMS = 12
const MAX_IMAGE_SIZE = 5 * 1024 * 1024
const MAX_FILE_SIZE = 100 * 1024 * 1024
const MAX_ATTACHMENTS = 20
const MENTION_DEBOUNCE_MS = 150
// Trailing @mention being typed: "@prefix" after start or whitespace.
const MENTION_RE = /(?:^|\s)@([\w./\\-]*)$/

// Item renders its own closures against `command.name`, so the parent can pass
// stable callbacks and React.memo actually skips re-rendering unchanged items.
const CommandMenuItem = memo(function CommandMenuItem({
  command, selected, onSelect, onPick, itemRef
}: {
  command: Command
  selected: boolean
  onSelect: (name: string) => void
  onPick: (name: string) => void
  itemRef?: (el: HTMLButtonElement | null) => void
}) {
  return (
    <button
      ref={itemRef}
      className={`command-item ${selected ? 'selected' : ''}`}
      onMouseEnter={() => onSelect(command.name)}
      onClick={() => onPick(command.name)}
    >
      <span className="command-name">/{command.name}</span>
      <span className="command-desc">{command.description}</span>
    </button>
  )
})

const ChatInput = forwardRef<ChatInputHandle, Props>(function ChatInput({
  agentId, running, petEvent, phase, mode, commands, variant, variants, queuedCount,
  onSubmit, onStop, onVariantChange, onModeChange, onSendQueuedNow
}: Props, ref) {
  const t = useT()
  const fieldRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const selectedRef = useRef<HTMLButtonElement | null>(null)
  const fileSelectedRef = useRef<HTMLButtonElement | null>(null)
  const mentionDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [menu, setMenu] = useState<{ open: boolean; prefix: string }>({ open: false, prefix: '' })
  const [selectedName, setSelectedName] = useState('')
  const [images, setImages] = useState<ImageAttachment[]>([])
  const [mentions, setMentions] = useState<string[]>([])
  // The field is uncontrolled, so its emptiness is mirrored here rather than read
  // from React state. It only changes on the empty <-> non-empty transition, which
  // keeps the composer free of per-keystroke re-renders.
  const [hasText, setHasText] = useState(false)
  const [fileMenu, setFileMenu] = useState<{ open: boolean; items: FileSuggestion[]; selected: number }>({
    open: false, items: [], selected: 0
  })

  const filtered = useMemo(() => {
    if (!menu.open) return []
    const list = menu.prefix
      ? commands.filter(c => c.name.toLowerCase().startsWith(menu.prefix))
      : commands
    return list.slice(0, MAX_MENU_ITEMS)
  }, [commands, menu])

  const selectedIndex = filtered.findIndex(c => c.name === selectedName)

  // Scroll only when the highlighted item moves, not while typing.
  useEffect(() => {
    if (!menu.open) return
    selectedRef.current?.scrollIntoView({ block: 'nearest' })
  }, [selectedName, menu.open])

  // Keep the menu state in sync with the raw textarea value. Typing plain text
  // (no "/") leaves menu {open:false,prefix:''} unchanged — setMenu's bail-out
  // returns the same object reference, so React skips re-rendering entirely.
  const syncMenu = useCallback((raw: string) => {
    const { isCommand, prefix } = parseCommandInput(raw)
    setMenu(prev => (prev.open === isCommand && prev.prefix === prefix ? prev : { open: isCommand, prefix }))
    if (isCommand) setSelectedName('')
  }, [])

  const closeFileMenu = useCallback(() => {
    setFileMenu(prev => (prev.open ? { open: false, items: [], selected: 0 } : prev))
  }, [])

  // Detects a trailing "@prefix" and fetches suggestions with a debounce so a
  // burst of keystrokes issues at most one IPC round-trip per 150ms.
  const syncMentions = useCallback((raw: string) => {
    if (mentionDebounceRef.current) clearTimeout(mentionDebounceRef.current)
    const m = MENTION_RE.exec(raw)
    if (!m) {
      closeFileMenu()
      return
    }
    const prefix = m[1]
    mentionDebounceRef.current = setTimeout(() => {
      void window.api.suggestFiles(agentId, prefix).then(items => {
        setFileMenu(prev => (prev.open || items.length > 0
          ? { open: items.length > 0, items, selected: 0 }
          : prev))
      })
    }, MENTION_DEBOUNCE_MS)
  }, [agentId, closeFileMenu])

  useImperativeHandle(ref, () => ({
    openFilePicker: () => fileInputRef.current?.click(),
    insertText: (text: string) => {
      const el = fieldRef.current
      if (!el) return
      const start = el.selectionStart ?? el.value.length
      const end = el.selectionEnd ?? el.value.length
      const val = el.value
      const before = val.slice(0, start)
      const after = val.slice(end)
      const needsLeadingNewline = before.length > 0 && !before.endsWith('\n')
      const needsTrailingNewline = after.length > 0 && !after.startsWith('\n')
      const insertion = `${needsLeadingNewline ? '\n' : ''}${text}${needsTrailingNewline ? '\n' : ''}`
      const nextVal = before + insertion + after
      el.value = nextVal
      setHasText(nextVal.trim().length > 0)
      const newPos = start + insertion.length
      el.selectionStart = newPos
      el.selectionEnd = newPos
      el.focus()
    },
    setDraft: (text: string, images?: ImageAttachment[]) => {
      const el = fieldRef.current
      if (!el) return
      el.value = text
      setHasText(text.trim().length > 0)
      setImages(images ?? [])
      syncMenu(text)
      syncMentions(text)
      el.focus()
      el.setSelectionRange(text.length, text.length)
    }
  }), [syncMenu, syncMentions])

  const onInput = useCallback((raw: string) => {
    setHasText(prev => {
      const next = raw.trim().length > 0
      return prev === next ? prev : next
    })
    syncMenu(raw)
    syncMentions(raw)
  }, [syncMenu, syncMentions])

  useEffect(() => () => {
    if (mentionDebounceRef.current) clearTimeout(mentionDebounceRef.current)
  }, [])

  const pickFile = useCallback((item: FileSuggestion) => {
    const field = fieldRef.current
    if (!field) return
    const raw = field.value
    const m = MENTION_RE.exec(raw)
    if (!m) return
    const atIndex = m.index + m[0].indexOf('@')
    const caret = field.selectionStart ?? raw.length
    const next = raw.slice(0, atIndex) + `@${item.path} ` + raw.slice(caret)
    field.value = next
    setHasText(next.trim().length > 0)
    field.focus()
    const pos = atIndex + item.path.length + 2
    field.setSelectionRange(pos, pos)
    closeFileMenu()
    syncMenu(next)
    syncMentions(next)
    setMentions(prev => (prev.includes(item.path) ? prev : [...prev, item.path]))
  }, [closeFileMenu, syncMenu, syncMentions])

  const removeMention = useCallback((path: string) => {
    const field = fieldRef.current
    if (field) {
      field.value = field.value.replace(new RegExp(`@${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s?`), '')
      setHasText(field.value.trim().length > 0)
    }
    setMentions(prev => prev.filter(p => p !== path))
    closeFileMenu()
  }, [closeFileMenu])

  // Images (≤ MAX_IMAGE_SIZE) are read into dataURLs so the model sees them;
  // every other file — or an image too large to inline — is attached by path.
  // A file with no path on disk (pasted from the clipboard) is first saved
  // under userData by main. Capped at MAX_ATTACHMENTS per message.
  const addFiles = useCallback((files: File[]) => {
    setImages(prev => {
      const next = [...prev]
      for (const file of files) {
        if (next.length >= MAX_ATTACHMENTS) break
        const id = crypto.randomUUID()
        const name = file.name || 'paste'
        const base: ImageAttachment = { id, name, mimeType: file.type, dataUrl: '', size: file.size }
        if (file.type.startsWith('image/') && file.size <= MAX_IMAGE_SIZE) {
          const reader = new FileReader()
          reader.onload = () => {
            const dataUrl = String(reader.result ?? '')
            setImages(cur => cur.map(img => (img.id === id ? { ...img, dataUrl } : img)))
          }
          next.push(base)
          reader.readAsDataURL(file)
          continue
        }
        const path = window.api.getPathForFile(file)
        if (path) {
          next.push({ ...base, path })
          continue
        }
        if (file.size > MAX_FILE_SIZE) continue
        next.push(base)
        void file.arrayBuffer()
          .then(buf => window.api.saveAttachment(name, new Uint8Array(buf)))
          .then(saved => setImages(cur => cur.map(img => (img.id === id ? { ...img, path: saved } : img))))
          .catch(() => setImages(cur => cur.filter(img => img.id !== id)))
      }
      return next
    })
  }, [])

  const removeImage = useCallback((id: string) => {
    setImages(prev => prev.filter(img => img.id !== id))
  }, [])

  // Drag-and-drop: the whole composer card is a drop target and an overlay says so.
  // dragenter/dragleave fire again for every child the pointer crosses, so count
  // the pairs instead of toggling on each event (otherwise the overlay flickers).
  const dragDepth = useRef(0)
  const [dragActive, setDragActive] = useState(false)
  const onDragEnter = useCallback((e: React.DragEvent) => {
    if (!Array.from(e.dataTransfer.types).includes('Files')) return
    e.preventDefault()
    dragDepth.current += 1
    setDragActive(true)
  }, [])
  const onDragOver = useCallback((e: React.DragEvent) => {
    if (!Array.from(e.dataTransfer.types).includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }, [])
  const onDragLeave = useCallback(() => {
    if (dragDepth.current === 0) return
    dragDepth.current -= 1
    if (dragDepth.current === 0) setDragActive(false)
  }, [])
  const onDrop = useCallback((e: React.DragEvent) => {
    if (!Array.from(e.dataTransfer.types).includes('Files')) return
    e.preventDefault()
    dragDepth.current = 0
    setDragActive(false)
    const files = Array.from(e.dataTransfer.files)
    if (files.length > 0) addFiles(files)
  }, [addFiles])

  const isImageLoading = images.some(img => !img.dataUrl && !img.path)
  const canSubmit = (hasText || images.length > 0) && !isImageLoading

  const submit = useCallback(() => {
    const text = (fieldRef.current?.value ?? '').trim()
    if ((!text && images.length === 0) || isImageLoading) return
    if (fieldRef.current) fieldRef.current.value = ''
    setHasText(false)
    setMenu({ open: false, prefix: '' })
    setSelectedName('')
    setMentions([])
    closeFileMenu()
    onSubmit(text, images)
    setImages([])
  }, [onSubmit, images, isImageLoading, closeFileMenu])

  const applyCommand = useCallback((cmd: Command) => {
    if (fieldRef.current) fieldRef.current.value = `/${cmd.name} `
    setHasText(true)
    setMenu({ open: false, prefix: '' })
    setSelectedName('')
    fieldRef.current?.focus()
  }, [])

  // Stable handlers — items pass their own name back.
  const onSelect = useCallback((name: string) => setSelectedName(name), [])
  const onPick = useCallback((name: string) => {
    const cmd = commands.find(c => c.name === name)
    if (cmd) applyCommand(cmd)
  }, [commands, applyCommand])

  const move = useCallback((delta: number) => {
    if (filtered.length === 0) return
    const cur = selectedIndex < 0 ? 0 : selectedIndex
    const next = (cur + delta + filtered.length) % filtered.length
    setSelectedName(filtered[next].name)
  }, [filtered, selectedIndex])

  const moveFile = useCallback((delta: number) => {
    setFileMenu(prev => {
      if (!prev.open || prev.items.length === 0) return prev
      const next = (prev.selected + delta + prev.items.length) % prev.items.length
      return { ...prev, selected: next }
    })
  }, [])

  // Scroll the highlighted file item into view only when the selection moves.
  useEffect(() => {
    if (fileMenu.open) fileSelectedRef.current?.scrollIntoView({ block: 'nearest' })
  }, [fileMenu.open, fileMenu.selected])

  return (
    <div
      className={`chat-input${dragActive ? ' drop-active' : ''}`}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <MeowPet className="meow-pet--edge" running={running} phase={phase} event={petEvent} />
      {dragActive && (
        <div className="chat-input-drop" aria-hidden="true">
          <span className="chat-input-drop-icon"><Paperclip size={16} aria-hidden="true" /></span>
          <span className="chat-input-drop-title">{t('Drop to attach')}</span>
          <span className="chat-input-drop-hint">{t('Images up to 5 MB · other files are linked from disk')}</span>
        </div>
      )}
      {menu.open && filtered.length > 0 && (
        <div className="command-menu">
          {filtered.map(c => (
            <CommandMenuItem
              key={c.name}
              command={c}
              selected={c.name === selectedName}
              itemRef={c.name === selectedName ? el => { selectedRef.current = el } : undefined}
              onSelect={onSelect}
              onPick={onPick}
            />
          ))}
          {commands.length > MAX_MENU_ITEMS && (
            <div className="command-more">{t('… more commands')}</div>
          )}
        </div>
      )}
      {fileMenu.open && fileMenu.items.length > 0 && (
        <div className="command-menu file-menu">
          {fileMenu.items.map((item, i) => (
            <button
              key={item.path}
              ref={i === fileMenu.selected ? el => { fileSelectedRef.current = el } : undefined}
              className={`command-item ${i === fileMenu.selected ? 'selected' : ''}`}
              onMouseEnter={() => setFileMenu(prev => ({ ...prev, selected: i }))}
              onClick={() => pickFile(item)}
            >
              <span className="command-name">{item.isDirectory ? '📁' : '📄'} {item.name}</span>
              <span className="command-desc">{item.path}</span>
            </button>
          ))}
        </div>
      )}
      {images.length > 0 && (
        <div className="chat-input-chips">
          {images.map(img => (
            <span key={img.id} className="chat-attachment">
              {img.dataUrl
                ? <img src={img.dataUrl} alt={img.name} className="chat-attachment-thumb" />
                : img.path
                  ? <span className="chat-attachment-thumb chat-attachment-file"><FileIcon name={img.name} size={17} /></span>
                  : <span className="chat-attachment-thumb chat-attachment-loading" />}
              <span className="chat-attachment-text">
                <span className="chat-attachment-name" title={img.path ?? img.name}>{img.name}</span>
                <span className="chat-attachment-meta">{attachmentMeta(img.name, img.size, img.mimeType)}</span>
              </span>
              <button
                className="chat-attachment-remove"
                aria-label={t('remove {name}', { name: img.name })}
                title={t('Remove attachment')}
                onClick={() => removeImage(img.id)}
              >
                <X size={12} aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      )}
      {mentions.length > 0 && (
        <div className="chat-input-chips">
          {mentions.map(path => (
            <span key={path} className="chat-mention-chip">
              <span className="chat-mention-name">@{path}</span>
              <button
                className="chat-attachment-remove"
                aria-label={t('remove @{path}', { path })}
                onClick={() => removeMention(path)}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <textarea
        ref={fieldRef}
        className={`chat-input-field mode-${mode}`}
        placeholder={running ? t('Processing...') : t('Ask anything, @ to mention, / for actions')}
        rows={1}
        onInput={e => onInput((e.target as HTMLTextAreaElement).value)}
        onPaste={e => {
          const files = Array.from(e.clipboardData.items)
            .map(item => item.getAsFile())
            .filter((f): f is File => f !== null)
          if (files.length > 0) {
            e.preventDefault()
            addFiles(files)
          }
        }}
        onKeyDown={e => {
          if (menu.open && filtered.length > 0) {
            if (e.key === 'ArrowDown') { e.preventDefault(); move(1); return }
            if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); return }
            if (e.key === 'Tab') { e.preventDefault(); onPick(filtered[selectedIndex < 0 ? 0 : selectedIndex].name); return }
            if (e.key === 'Enter') {
              e.preventDefault()
              onPick(filtered[selectedIndex < 0 ? 0 : selectedIndex].name)
              return
            }
          }
          if (fileMenu.open && fileMenu.items.length > 0) {
            if (e.key === 'ArrowDown') { e.preventDefault(); moveFile(1); return }
            if (e.key === 'ArrowUp') { e.preventDefault(); moveFile(-1); return }
            if (e.key === 'Tab' || e.key === 'Enter') {
              e.preventDefault()
              pickFile(fileMenu.items[fileMenu.selected] ?? fileMenu.items[0])
              return
            }
          }
          // Alt+Enter sends the next queued message now, without reaching for
          // the queue card's arrow.
          if (e.key === 'Enter' && e.altKey && queuedCount > 0 && onSendQueuedNow) {
            e.preventDefault()
            onSendQueuedNow()
            return
          }
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            submit()
          }
          if (e.key === 'Escape') {
            setMenu(prev => (prev.open ? { open: false, prefix: '' } : prev))
            closeFileMenu()
          }
        }}
      />
      <div className="chat-input-bar">
        <AddMenu onAddFiles={() => fileInputRef.current?.click()} />
        <ModelPicker agentId={agentId} />
        {variants.length > 0 && (
          <VariantPicker variants={variants} value={variant} onChange={v => onVariantChange?.(v)} />
        )}
        <div className="chat-input-bar-right">
          <ModePicker value={mode} onChange={m => onModeChange?.(m)} />
          {!running && (
            <button
              className="chat-input-send"
              title={t('Send (Enter)')}
              aria-label={t('Send')}
              disabled={!canSubmit}
              onMouseDown={e => e.preventDefault()}
              onClick={submit}
            >
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          )}
          {running && (
            <button className="chat-input-stop" title={t('Stop')} aria-label={t('Stop')} onClick={onStop}>
              <span className="chat-stop-glyph" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={e => {
          addFiles(Array.from(e.target.files ?? []))
          e.target.value = ''
        }}
      />
    </div>
  )
})

export default memo(ChatInput)
