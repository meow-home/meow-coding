import { useCallback, useEffect, useRef, useState } from 'react'
import { ListCollapse, RefreshCw, Search } from 'lucide-react'
import { beginOcclusion, endOcclusion } from '../common/useBrowserOcclusion'
import { useT } from '../../i18n'
import FilesTree from './FilesTree'

export const FILES_SIDE_MIN_WIDTH = 160
// The tab body keeps at least this much room when the sidebar is dragged wider.
export const FILES_MAIN_MIN_WIDTH = 160
const WIDTH_KEY = 'meow.pane.filesWidth'

function loadWidth(): number | null {
  try {
    const v = Number(localStorage.getItem(WIDTH_KEY))
    return Number.isFinite(v) && v >= FILES_SIDE_MIN_WIDTH ? v : null
  } catch {
    return null
  }
}

function saveWidth(width: number | null): void {
  try {
    if (width === null) localStorage.removeItem(WIDTH_KEY)
    else localStorage.setItem(WIDTH_KEY, String(Math.round(width)))
  } catch {}
}

interface Props {
  projectPath: string
  /** The active file tab, highlighted in the tree. */
  activePath: string | null
  hidden: boolean
  /** Bumping it focuses the filter. */
  focusToken: number
  /** A single click opens a preview tab, a double click a permanent one. */
  onOpen: (path: string, permanent: boolean) => void
}

/** The project's file tree on the pane's right edge. Hidden, never unmounted, so expanded folders survive. */
export default function FilesSidebar({ projectPath, activePath, hidden, focusToken, onOpen }: Props) {
  const t = useT()
  const [query, setQuery] = useState('')
  const [reloadToken, setReloadToken] = useState(0)
  const [collapseToken, setCollapseToken] = useState(0)
  // null = the CSS default width until the user drags the splitter.
  const [width, setWidth] = useState<number | null>(loadWidth)
  const sideRef = useRef<HTMLDivElement>(null)
  const filterRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (focusToken > 0 && !hidden) filterRef.current?.focus()
  }, [focusToken, hidden])

  const startDrag = useCallback((e: React.MouseEvent) => {
    const side = sideRef.current
    const body = side?.parentElement
    if (!side || !body) return
    e.preventDefault()
    const startX = e.clientX
    const startWidth = side.getBoundingClientRect().width
    let latest: number | null = null
    const onMove = (ev: MouseEvent) => {
      const max = Math.max(FILES_SIDE_MIN_WIDTH, body.getBoundingClientRect().width - FILES_MAIN_MIN_WIDTH)
      // The sidebar sits on the right, so dragging left (a smaller clientX) widens it.
      latest = Math.min(max, Math.max(FILES_SIDE_MIN_WIDTH, startWidth + startX - ev.clientX))
      setWidth(latest)
    }
    const onUp = () => {
      endOcclusion('files-splitter')
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      document.body.classList.remove('col-resizing')
      if (latest !== null) saveWidth(latest)
    }
    beginOcclusion('files-splitter', 'overlay')
    document.body.classList.add('col-resizing')
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }, [])

  return (
    <div
      className="files-side"
      ref={sideRef}
      hidden={hidden}
      style={width !== null ? { flexBasis: width, maxWidth: `calc(100% - ${FILES_MAIN_MIN_WIDTH}px)` } : undefined}
    >
      <div
        className="files-side-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label={t('Resize file tree')}
        title={t('Drag to resize, double-click to reset')}
        onMouseDown={startDrag}
        onDoubleClick={() => {
          setWidth(null)
          saveWidth(null)
        }}
      />
      <div className="files-filter">
        <Search size={13} aria-hidden="true" />
        <input
          ref={filterRef}
          className="files-filter-input"
          placeholder={t('Filter, or ? to search in files')}
          value={query}
          spellCheck={false}
          onChange={e => setQuery(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Escape' && query) {
              e.stopPropagation()
              setQuery('')
            }
          }}
        />
        <button className="icon-btn" title={t('Refresh')} aria-label={t('Refresh files')} onClick={() => setReloadToken(v => v + 1)}>
          <RefreshCw size={13} aria-hidden="true" />
        </button>
        <button className="icon-btn" title={t('Collapse all')} aria-label={t('Collapse all folders')} onClick={() => setCollapseToken(v => v + 1)}>
          <ListCollapse size={13} aria-hidden="true" />
        </button>
      </div>
      <FilesTree
        projectPath={projectPath}
        query={query}
        activePath={activePath}
        onOpenFile={path => onOpen(path, false)}
        onOpenFilePermanent={path => onOpen(path, true)}
        reloadToken={reloadToken}
        collapseToken={collapseToken}
      />
    </div>
  )
}
