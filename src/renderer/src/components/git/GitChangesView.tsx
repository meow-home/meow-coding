import { useCallback, useEffect, useRef, useState } from 'react'
import { CheckCircle2, ChevronRight, GitBranch, PanelRight } from 'lucide-react'
import type { GitFileChange, GitStatusDetail } from '@shared/types'
import { beginOcclusion, endOcclusion } from '../common/useBrowserOcclusion'
import { FileIcon } from '../files/file-icon'
import GitDiffView from './GitDiffView'
import {
  GIT_MAIN_MIN_WIDTH, GIT_SIDE_MIN_WIDTH, GIT_SIDE_WIDTH_KEY, clampGitSideWidth
} from './git-side-width'
import { useT } from '../../i18n'

interface Props {
  projectPath: string
  status: GitStatusDetail | null
}

interface Selection {
  key: string
  path: string
  staged: boolean
}

const STATUS: Record<GitFileChange['status'], { char: string; label: string; cls: string }> = {
  added: { char: 'A', label: 'Added', cls: 'add' },
  deleted: { char: 'D', label: 'Deleted', cls: 'del' },
  renamed: { char: 'R', label: 'Renamed', cls: 'mod' },
  untracked: { char: '?', label: 'Untracked', cls: 'unt' },
  typechange: { char: 'T', label: 'Type changed', cls: 'mod' },
  modified: { char: 'M', label: 'Modified', cls: 'mod' }
}

/**
 * Split a changed path into the file name and the directory it sits in. A
 * porcelain directory entry ("dir/") keeps its slash on the directory label so
 * it never renders as a file whose name is the whole path.
 */
export function splitChangePath(path: string): { name: string; dir: string } {
  const trimmed = path.replace(/[\\/]+$/, '')
  const name = trimmed.split(/[\\/]/).pop() || trimmed
  return { name, dir: trimmed.slice(0, trimmed.length - name.length) }
}

const sideKey = (path: string, staged: boolean): string => `${staged ? 'staged' : 'work'}:${path}`

function loadWidth(): number | null {
  try {
    const v = Number(localStorage.getItem(GIT_SIDE_WIDTH_KEY))
    return Number.isFinite(v) && v >= GIT_SIDE_MIN_WIDTH ? v : null
  } catch {
    return null
  }
}

function saveWidth(width: number | null): void {
  try {
    if (width === null) localStorage.removeItem(GIT_SIDE_WIDTH_KEY)
    else localStorage.setItem(GIT_SIDE_WIDTH_KEY, String(Math.round(width)))
  } catch {}
}

/**
 * The Changes tab: a diff pane on the left and the working tree on the right
 * (staged above unstaged). Selecting a file loads its diff in place, so the
 * list never scrolls away from what is being read.
 */
export default function GitChangesView({ projectPath, status }: Props) {
  const t = useT()
  const [selected, setSelected] = useState<Selection | null>(null)
  const [diff, setDiff] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [listOpen, setListOpen] = useState(true)
  // null = the CSS default width until the user drags the splitter.
  const [width, setWidth] = useState<number | null>(loadWidth)
  const sideRef = useRef<HTMLDivElement>(null)
  const loadToken = useRef(0)

  const startDrag = useCallback((e: React.MouseEvent) => {
    const side = sideRef.current
    const body = side?.parentElement
    if (!side || !body) return
    e.preventDefault()
    const startX = e.clientX
    const startWidth = side.getBoundingClientRect().width
    let latest: number | null = null
    const onMove = (ev: MouseEvent) => {
      latest = clampGitSideWidth({
        startWidth, startX, clientX: ev.clientX, bodyWidth: body.getBoundingClientRect().width
      })
      setWidth(latest)
    }
    const onUp = () => {
      endOcclusion('git-splitter')
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      document.body.classList.remove('col-resizing')
      if (latest !== null) saveWidth(latest)
    }
    beginOcclusion('git-splitter', 'overlay')
    document.body.classList.add('col-resizing')
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }, [])

  const load = useCallback(async (next: Selection) => {
    const token = ++loadToken.current
    setDiff(null)
    setError(null)
    setLoading(true)
    try {
      const raw = await window.api.gitGetDiff(projectPath, next.path, next.staged)
      if (token === loadToken.current) setDiff(raw)
    } catch (err) {
      if (token === loadToken.current) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (token === loadToken.current) setLoading(false)
    }
  }, [projectPath])

  // A refresh (or a new working tree) keeps the selection only while that file
  // still exists on the same side, and re-reads its diff.
  useEffect(() => {
    if (!selected) return
    const stillThere = status?.files.some(f =>
      f.path === selected.path && (selected.staged ? f.staged : f.unstaged))
    if (!stillThere) {
      loadToken.current++
      setSelected(null)
      setDiff(null)
      setError(null)
      setLoading(false)
      return
    }
    void load(selected)
    // Only a status change re-reads: selecting a file already loaded it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status])

  const select = useCallback((file: GitFileChange, staged: boolean) => {
    const key = sideKey(file.path, staged)
    if (selected?.key === key) {
      loadToken.current++
      setSelected(null)
      setDiff(null)
      setError(null)
      setLoading(false)
      return
    }
    const next = { key, path: file.path, staged }
    setSelected(next)
    void load(next)
  }, [selected, load])

  const files = status?.files ?? []
  const staged = files.filter(f => f.staged)
  const unstaged = files.filter(f => f.unstaged)

  if (files.length === 0) {
    return (
      <div className="git-empty">
        <CheckCircle2 size={22} aria-hidden="true" />
        <div className="git-empty-title">{t('Working tree clean')}</div>
        <div className="git-empty-sub">{t('No uncommitted changes.')}</div>
      </div>
    )
  }

  const statsOf = (key: string): { additions: number; deletions: number } | undefined => status?.stats?.[key]

  const renderRow = (file: GitFileChange, stagedSide: boolean) => {
    const badge = STATUS[file.status]
    const key = sideKey(file.path, stagedSide)
    const active = selected?.key === key
    const { name, dir } = splitChangePath(file.path)
    const stats = statsOf(key)
    return (
      <button
        key={key}
        className={`git-file-row${active ? ' open' : ''}`}
        onClick={() => select(file, stagedSide)}
        aria-pressed={active}
        title={file.path}
      >
        <span className={`git-file-status ${badge.cls}`} title={t(badge.label)}>{badge.char}</span>
        <FileIcon name={name} size={14} className="git-file-icon" />
        <span className="git-file-name">
          <span className="git-file-base">{name}</span>
          {dir && <span className="git-file-dir"><bdi>{dir}</bdi></span>}
        </span>
        {stats && (
          <span className="git-file-stats">
            <span className="git-stat-add">+{stats.additions.toLocaleString()}</span>
            <span className="git-stat-del">−{stats.deletions.toLocaleString()}</span>
          </span>
        )}
      </button>
    )
  }

  const selectedStats = selected ? statsOf(selected.key) : undefined
  const selectedName = selected ? splitChangePath(selected.path) : null

  return (
    <div className={`git-changes${listOpen ? '' : ' list-hidden'}`}>
      <div className="git-changes-main">
        <div className="git-changes-head">
          <GitBranch size={13} aria-hidden="true" />
          <span className="git-changes-branch">{status?.branch ?? 'HEAD'}</span>
          <ChevronRight size={12} className="git-changes-arrow" aria-hidden="true" />
          <span className="git-changes-target">{t('working tree')}</span>
          {selected && selectedName && (
            <>
              <span className="git-changes-sep" aria-hidden="true" />
              <span className="git-changes-file" title={selected.path}>
                <span className="git-changes-file-name">{selectedName.name}</span>
                {selectedStats && (
                  <span className="git-file-stats">
                    <span className="git-stat-add">+{selectedStats.additions.toLocaleString()}</span>
                    <span className="git-stat-del">−{selectedStats.deletions.toLocaleString()}</span>
                  </span>
                )}
              </span>
            </>
          )}
          <span className="git-changes-grow" />
          <button
            className={`icon-btn${listOpen ? ' active' : ''}`}
            title={listOpen ? t('Hide changed files') : t('Show changed files')}
            aria-label={t('Toggle changed files')}
            aria-pressed={listOpen}
            onClick={() => setListOpen(open => !open)}
          >
            <PanelRight size={14} aria-hidden="true" />
          </button>
        </div>
        <div className="git-changes-diff">
          {!selected ? (
            <div className="git-diff-empty">
              <div className="git-diff-empty-title">{t('Select a file')}</div>
              <p className="git-diff-empty-sub">{t('Pick a changed file to read its diff here.')}</p>
            </div>
          ) : error ? (
            <div className="git-inline-error">{error}</div>
          ) : loading || diff === null ? (
            <div className="git-inline-loading">{t('Loading diff…')}</div>
          ) : (
            <div className="git-inline-diff">
              <GitDiffView raw={diff} />
            </div>
          )}
        </div>
      </div>
      {listOpen && (
        <div
          className="git-changes-side"
          ref={sideRef}
          style={width !== null ? { flexBasis: width, maxWidth: `calc(100% - ${GIT_MAIN_MIN_WIDTH}px)` } : undefined}
        >
          <div
            className="git-side-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label={t('Resize changed files')}
            title={t('Drag to resize, double-click to reset')}
            onMouseDown={startDrag}
            onDoubleClick={() => {
              setWidth(null)
              saveWidth(null)
            }}
          />
          <div className="git-side-scroll">
            {staged.length > 0 && (
              <>
                <div className="git-group-label">
                  <span>{t('Staged')}</span>
                  <span className="git-group-count">{staged.length}</span>
                </div>
                {staged.map(file => renderRow(file, true))}
              </>
            )}
            {unstaged.length > 0 && (
              <>
                <div className="git-group-label">
                  <span>{t('Changes')}</span>
                  <span className="git-group-count">{unstaged.length}</span>
                </div>
                {unstaged.map(file => renderRow(file, false))}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
