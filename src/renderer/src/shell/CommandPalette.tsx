import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Check, Folder, GitBranch, Globe, PanelsTopLeft, Plus, Search, Settings, SquareTerminal, Sun
} from 'lucide-react'
import BaseModal from '../components/common/BaseModal'
import {
  paletteItems,
  type PaletteActionId,
  type PaletteInput,
  type PaletteItem,
  type PaletteSectionId
} from './palette-items'

const ACTION_ICONS: Record<PaletteActionId, ReactNode> = {
  'new-session': <Plus size={15} aria-hidden="true" />,
  'open-terminal': <SquareTerminal size={15} aria-hidden="true" />,
  'open-browser': <Globe size={15} aria-hidden="true" />,
  'review-changes': <GitBranch size={15} aria-hidden="true" />,
  'open-files': <Folder size={15} aria-hidden="true" />,
  settings: <Settings size={15} aria-hidden="true" />,
  'toggle-theme': <Sun size={15} aria-hidden="true" />,
  'switch-layout': <PanelsTopLeft size={15} aria-hidden="true" />
}

interface Props {
  data: Omit<PaletteInput, 'section'>
  /** The shelf overflow opens the palette filtered to Sessions. */
  initialSection?: PaletteSectionId | null
  onClose: () => void
  onRun: (item: PaletteItem) => void
}

export default function CommandPalette({ data, initialSection = null, onClose, onRun }: Props) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const sections = useMemo(
    () => paletteItems({ ...data, section: initialSection }, query),
    [data, initialSection, query]
  )
  const flat = useMemo(() => sections.flatMap(section => section.items), [sections])
  const indexOf = useMemo(() => new Map(flat.map((item, index) => [item.id, index])), [flat])

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    setSelected(0)
  }, [query])

  useEffect(() => {
    listRef.current
      ?.querySelector('[data-selected="true"]')
      ?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const run = (item: PaletteItem | undefined): void => {
    if (!item) return
    onRun(item)
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setSelected(index => (flat.length ? (index + 1) % flat.length : 0))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setSelected(index => (flat.length ? (index - 1 + flat.length) % flat.length : 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      run(flat[selected])
    }
  }

  const renderItem = (item: PaletteItem): ReactNode => {
    const index = indexOf.get(item.id) ?? 0
    const isSelected = index === selected
    return (
      <button
        key={item.id}
        type="button"
        id={`palette-option-${index}`}
        role="option"
        aria-selected={isSelected}
        data-selected={isSelected || undefined}
        className={`palette-item${isSelected ? ' selected' : ''}`}
        onMouseEnter={() => setSelected(index)}
        onClick={() => run(item)}
      >
        {item.action ? (
          <span className={`palette-icon action-${item.action}`}>{ACTION_ICONS[item.action]}</span>
        ) : (
          <span
            className={`palette-dot${item.status ? ` ${item.status}` : ''}`}
            style={{ background: item.color }}
            aria-hidden="true"
          />
        )}
        <span className="palette-item-title">{item.title}</span>
        {item.detail && <small className="palette-item-detail">{item.detail}</small>}
        {item.current && <Check size={14} className="palette-item-current" aria-label="Current room" />}
        {item.shortcut && <kbd>{item.shortcut}</kbd>}
      </button>
    )
  }

  return (
    <BaseModal
      className="command-palette"
      size="lg"
      onClose={onClose}
      showCloseButton={false}
      closeOnBackdropClick
      closeOnEscape
    >
      <BaseModal.Body noPadding>
        <div className="palette-search">
          <Search size={16} className="palette-search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            className="palette-input"
            placeholder="Search or run…"
            value={query}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            aria-label="Search or run"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-list"
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="palette-list" id="command-palette-list" role="listbox" ref={listRef}>
          {sections.length === 0 && <div className="palette-empty">No matches</div>}
          {sections.map(section => (
            <div key={section.id} className="palette-section">
              <div className="palette-section-label">{section.label}</div>
              {section.items.map(renderItem)}
            </div>
          ))}
        </div>
        <div className="palette-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
          <span><kbd>↵</kbd> run</span>
          <span><kbd>Esc</kbd> close</span>
        </div>
      </BaseModal.Body>
    </BaseModal>
  )
}
