import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react'
import { Activity, ChevronDown, Folder, GitBranch, Globe, Pin, Plus, SquareTerminal, X } from '../icons'
import BaseDropdown from '../common/BaseDropdown'
import { useT } from '../../i18n'
import type { PaneTabRef } from './pane-tabs'

export type PaneNewKind = 'terminal' | 'browser' | 'tasks' | 'git'

export interface PaneStripTab {
  key: string
  kind: PaneTabRef['kind']
  label: ReactNode
  title?: string
  icon: ReactNode
  dirty?: boolean
  preview?: boolean
  pinned?: boolean
}

export interface PaneContextAction {
  id: string
  label: string
  disabled?: boolean
  danger?: boolean
  onSelect: () => void
}

interface Props {
  tabs: PaneStripTab[]
  activeKey: string | null
  onSelect: (key: string) => void
  onClose: (keys: string[]) => void
  onMove?: (key: string, toIndex: number) => void
  onNew: (kind: PaneNewKind) => void
  /** The + menu's Files entry: show the Files tree (it is not a tab of its own). */
  onOpenFiles?: () => void
  newDisabled?: Partial<Record<PaneNewKind, string>>
  contextActions?: (key: string) => PaneContextAction[]
  onDoubleClick?: (key: string) => void
}

const NEW_ITEMS: Array<{ kind: PaneNewKind | 'files'; label: string; icon: ReactNode }> = [
  { kind: 'terminal', label: 'New terminal', icon: <SquareTerminal size={15} aria-hidden="true" /> },
  { kind: 'browser', label: 'New browser tab', icon: <Globe size={15} aria-hidden="true" /> },
  { kind: 'files', label: 'Files', icon: <Folder size={15} aria-hidden="true" /> },
  { kind: 'tasks', label: 'Background tasks', icon: <Activity size={15} aria-hidden="true" /> },
  { kind: 'git', label: 'Git', icon: <GitBranch size={15} aria-hidden="true" /> }
]

/** Key of the tab `delta` steps from the active one, wrapping around; null when there is nothing to step to. */
export function stepTabKey(keys: string[], activeKey: string | null, delta: number): string | null {
  if (keys.length === 0) return null
  const from = activeKey === null ? -1 : keys.indexOf(activeKey)
  const next = from < 0 ? (delta > 0 ? 0 : keys.length - 1) : (from + delta + keys.length) % keys.length
  return keys[next]
}

export default function PaneTabStrip({
  tabs, activeKey, onSelect, onClose, onMove, onNew, onOpenFiles, newDisabled = {}, contextActions, onDoubleClick
}: Props) {
  const t = useT()
  const stripRef = useRef<HTMLDivElement>(null)
  const [overflowing, setOverflowing] = useState(false)
  const [newOpen, setNewOpen] = useState(false)
  const [listOpen, setListOpen] = useState(false)
  const [menu, setMenu] = useState<{ key: string; x: number; y: number } | null>(null)
  const dragKey = useRef<string | null>(null)

  useLayoutEffect(() => {
    const el = stripRef.current
    if (!el) return
    const measure = () => setOverflowing(el.scrollWidth > el.clientWidth + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [tabs])

  useEffect(() => {
    if (activeKey === null) return
    const el = stripRef.current?.querySelector<HTMLElement>('.pane-tab.active')
    el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [activeKey, tabs.length])

  const keys = tabs.map(tab => tab.key)

  const closeMany = (key: string, scope: 'self' | 'others' | 'right') => {
    const index = keys.indexOf(key)
    const targets = scope === 'self' ? [key]
      : scope === 'others' ? keys.filter(k => k !== key)
        : keys.slice(index + 1)
    if (targets.length > 0) onClose(targets)
    setMenu(null)
  }

  const onKeyDown = (e: KeyboardEvent, key: string) => {
    if (e.target !== e.currentTarget) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onSelect(key)
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault()
      const next = stepTabKey(keys, key, e.key === 'ArrowRight' ? 1 : -1)
      if (next) {
        onSelect(next)
        stripRef.current
          ?.querySelectorAll<HTMLElement>('.pane-tab')
          .forEach(el => { if (el.dataset.tabKey === next) el.focus() })
      }
    } else if (e.key === 'Tab' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      const next = stepTabKey(keys, activeKey, e.shiftKey ? -1 : 1)
      if (next) onSelect(next)
    }
  }

  const menuActions = menu ? contextActions?.(menu.key) ?? [] : []

  return (
    <div className="pane-tabs-row">
      <div className="pane-tabs" role="tablist" aria-label={t('Pane tabs')} ref={stripRef}>
        {tabs.map((tab, index) => {
          const selected = tab.key === activeKey
          return (
            <div
              key={tab.key}
              role="tab"
              tabIndex={selected ? 0 : -1}
              data-tab-key={tab.key}
              aria-selected={selected}
              title={tab.title}
              draggable={Boolean(onMove)}
              className={`pane-tab${selected ? ' active' : ''}${tab.preview ? ' preview' : ''}${tab.dirty ? ' dirty' : ''}`}
              onClick={() => onSelect(tab.key)}
              onDoubleClick={() => onDoubleClick?.(tab.key)}
              onMouseDown={(e: MouseEvent) => {
                if (e.button === 1) e.preventDefault()
              }}
              onAuxClick={(e: MouseEvent) => {
                if (e.button === 1) {
                  e.preventDefault()
                  onClose([tab.key])
                }
              }}
              onContextMenu={(e: MouseEvent) => {
                e.preventDefault()
                setMenu({ key: tab.key, x: e.clientX, y: e.clientY })
              }}
              onKeyDown={(e) => onKeyDown(e, tab.key)}
              onDragStart={(e) => {
                dragKey.current = tab.key
                e.dataTransfer?.setData('text/plain', tab.key)
              }}
              onDragOver={(e) => {
                if (dragKey.current) e.preventDefault()
              }}
              onDrop={(e) => {
                e.preventDefault()
                if (dragKey.current && dragKey.current !== tab.key) onMove?.(dragKey.current, index)
                dragKey.current = null
              }}
              onDragEnd={() => { dragKey.current = null }}
            >
              <span className="pane-tab-icon">{tab.icon}</span>
              {tab.pinned && <Pin size={11} className="pane-tab-pin" aria-label={t('Pinned')} />}
              <span className="pane-tab-label">{tab.label}</span>
              <button
                className="pane-tab-close"
                aria-label={t('Close {name}', { name: tab.title ?? tab.key })}
                title={t('Close')}
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation()
                  onClose([tab.key])
                }}
              >
                {tab.dirty && <span className="pane-tab-dirty" aria-label={t('Unsaved changes')} />}
                <X size={13} aria-hidden="true" />
              </button>
            </div>
          )
        })}
      </div>

      <BaseDropdown
        open={newOpen}
        onOpenChange={setNewOpen}
        placement="bottom-start"
        menuClassName="sidebar-menu-dropdown"
        trigger={(
          <button className="icon-btn pane-add" title={t('New tab')} aria-label={t('New tab')}>
            <Plus size={15} aria-hidden="true" />
          </button>
        )}
      >
        {NEW_ITEMS.filter(item => item.kind !== 'files' || onOpenFiles).map(item => {
          const reason = item.kind === 'files' ? undefined : newDisabled[item.kind]
          return (
            <button
              key={item.kind}
              className="menu-item"
              disabled={Boolean(reason)}
              title={reason}
              onClick={() => {
                setNewOpen(false)
                if (item.kind === 'files') onOpenFiles?.()
                else onNew(item.kind)
              }}
            >
              {item.icon}
              {t(item.label)}
            </button>
          )
        })}
      </BaseDropdown>

      {overflowing && (
        <BaseDropdown
          open={listOpen}
          onOpenChange={setListOpen}
          placement="bottom-end"
          menuClassName="sidebar-menu-dropdown"
          trigger={(
            <button className="icon-btn pane-overflow" title={t('All tabs')} aria-label={t('All tabs')}>
              <ChevronDown size={15} aria-hidden="true" />
            </button>
          )}
        >
          {tabs.map(tab => (
            <button
              key={tab.key}
              className={`menu-item${tab.key === activeKey ? ' active' : ''}`}
              onClick={() => {
                setListOpen(false)
                onSelect(tab.key)
              }}
            >
              {tab.icon}
              <span className="menu-item-label">{tab.title ?? tab.key}</span>
            </button>
          ))}
        </BaseDropdown>
      )}

      <BaseDropdown
        menuClassName="sidebar-menu-dropdown"
        open={Boolean(menu)}
        onOpenChange={(open) => {
          if (!open) setMenu(null)
        }}
        anchorPoint={menu ? { x: menu.x, y: menu.y } : undefined}
      >
        {menu && (
          <>
            <button className="menu-item" onClick={() => closeMany(menu.key, 'self')}>{t('Close')}</button>
            <button
              className="menu-item"
              disabled={tabs.length < 2}
              onClick={() => closeMany(menu.key, 'others')}
            >
              {t('Close others')}
            </button>
            <button
              className="menu-item"
              disabled={keys.indexOf(menu.key) >= tabs.length - 1}
              onClick={() => closeMany(menu.key, 'right')}
            >
              {t('Close to the right')}
            </button>
            {menuActions.map(action => (
              <button
                key={action.id}
                className={`menu-item${action.danger ? ' danger' : ''}`}
                disabled={action.disabled}
                onClick={() => {
                  setMenu(null)
                  action.onSelect()
                }}
              >
                {action.label}
              </button>
            ))}
          </>
        )}
      </BaseDropdown>
    </div>
  )
}
