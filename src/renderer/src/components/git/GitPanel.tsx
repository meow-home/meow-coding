import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, CloudOff, FileList, GitBranch, RefreshCw } from '../icons'
import type { GitStatusDetail } from '@shared/types'
import PaneToolbar from '../pane/PaneToolbar'
import GitChangesView from './GitChangesView'
import GitHistoryView from './GitHistoryView'
import { t, useT } from '../../i18n'

interface Props {
  projectPath: string
}

type Tab = 'changes' | 'history'

interface GitError {
  error: string
  command: string
}

/** Everything a status refresh can change; an unchanged key means nothing to reload. */
function statusKeyOf(status: GitStatusDetail | null): string {
  if (!status) return 'none'
  const files = status.files
    .map(f => `${f.path}:${f.status}:${f.staged ? 's' : ''}${f.unstaged ? 'w' : ''}`)
    .join('|')
  return `${status.branch}|${status.upstream}|${status.ahead}|${status.behind}|${files}`
}

/** How often the open panel re-reads the repo, so a commit made by the agent lands by itself. */
const POLL_MS = 2500

/** One sentence for the branch chip's tooltip: pushed, unpushed, behind or unpublished. */
function syncTitle(status: GitStatusDetail): string {
  const name = status.branch ?? 'HEAD'
  if (!status.upstream) return t('{name} is not published — no upstream branch', { name })
  if (status.ahead > 0 && status.behind > 0) {
    return t(status.ahead === 1
      ? '{ahead} commit not pushed, {behind} behind {upstream}'
      : '{ahead} commits not pushed, {behind} behind {upstream}', {
      ahead: status.ahead, behind: status.behind, upstream: status.upstream
    })
  }
  if (status.ahead > 0) {
    return t(status.ahead === 1 ? '{ahead} commit not pushed to {upstream}' : '{ahead} commits not pushed to {upstream}', {
      ahead: status.ahead, upstream: status.upstream
    })
  }
  if (status.behind > 0) {
    return t(status.behind === 1 ? '{behind} commit behind {upstream}' : '{behind} commits behind {upstream}', {
      behind: status.behind, upstream: status.upstream
    })
  }
  return t('Up to date with {upstream}', { upstream: status.upstream })
}

/**
 * The body of the Git pane tab: a read-only view of the working tree and the commit log.
 * It never stages, commits or switches branches.
 */
export default function GitPanel({ projectPath }: Props) {
  const t = useT()
  const [tab, setTab] = useState<Tab>('changes')
  const [status, setStatus] = useState<GitStatusDetail | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [gitError, setGitError] = useState<GitError | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [listOpen, setListOpen] = useState(true)

  // The composer's diff stats ask for this view even when the pane is already
  // mounted on History, so the shortcut always lands on the working tree.
  useEffect(() => {
    const showChanges = () => setTab('changes')
    window.addEventListener('meow:git-changes', showChanges)
    return () => window.removeEventListener('meow:git-changes', showChanges)
  }, [])
  const dirtyCount = status?.files.length ?? 0
  // Last applied signature: a poll that changes nothing must not collapse an open
  // diff or commit, so state only moves when the repo actually moved.
  const appliedKey = useRef('')

  const applyStatus = useCallback((next: GitStatusDetail | null) => {
    const key = statusKeyOf(next)
    if (key === appliedKey.current) return
    appliedKey.current = key
    setStatus(next)
    setReloadToken(token => token + 1)
  }, [])

  const refresh = useCallback(async () => {
    setBusy(true)
    setGitError(null)
    try {
      const next = await window.api.gitGetStatusDetail(projectPath)
      appliedKey.current = statusKeyOf(next)
      setStatus(next)
      setLoaded(true)
      // A manual refresh always reloads the log, even when the key looks unchanged.
      setReloadToken(token => token + 1)
    } catch (err) {
      setGitError({ error: err instanceof Error ? err.message : String(err), command: 'status' })
      setLoaded(true)
    } finally {
      setBusy(false)
    }
  }, [projectPath])

  useEffect(() => {
    let cancelled = false
    const tick = async () => {
      try {
        const next = await window.api.gitGetStatusDetail(projectPath)
        if (cancelled) return
        applyStatus(next)
        setLoaded(true)
      } catch {
        // A failed poll keeps the last good state; the Refresh button reports errors.
      }
    }
    void tick()
    const timer = setInterval(() => void tick(), POLL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [applyStatus, projectPath])

  const views = (
    <div className="git-views" role="tablist" aria-label={t('Git views')}>
      <button
        role="tab"
        aria-selected={tab === 'changes'}
        className={`git-view${tab === 'changes' ? ' active' : ''}`}
        title={t('Working tree changes')}
        onClick={() => setTab('changes')}
      >
        {t('Changes')}
        {dirtyCount > 0 && <span className="git-view-count">{dirtyCount}</span>}
      </button>
      <button
        role="tab"
        aria-selected={tab === 'history'}
        className={`git-view${tab === 'history' ? ' active' : ''}`}
        title={t('Commit history')}
        onClick={() => setTab('history')}
      >
        {t('History')}
      </button>
    </div>
  )

  const actions = (
    <>
      {views}
      {status?.branch && (
        <span className="git-branch-chip" title={syncTitle(status)}>
          <GitBranch size={13} aria-hidden="true" />
          <span className="git-branch-name">{status.branch}</span>
          {status.ahead > 0 && (
            <span className="git-sync-ahead" title={t(status.ahead === 1 ? '{ahead} commit not pushed' : '{ahead} commits not pushed', { ahead: status.ahead })}>
              ↑{status.ahead}
            </span>
          )}
          {status.behind > 0 && (
            <span className="git-sync-behind" title={t(status.behind === 1 ? '{behind} commit behind' : '{behind} commits behind', { behind: status.behind })}>
              ↓{status.behind}
            </span>
          )}
          {!status.upstream && <CloudOff size={12} className="git-sync-local" aria-hidden="true" />}
        </span>
      )}
      {tab === 'changes' && dirtyCount > 0 && (
        <button
          className={`icon-btn${listOpen ? ' active' : ''}`}
          title={listOpen ? t('Hide changed files') : t('Show changed files')}
          aria-label={t('Toggle changed files')}
          aria-pressed={listOpen}
          onClick={() => setListOpen(open => !open)}
        >
          <FileList size={14} aria-hidden="true" />
        </button>
      )}
      <button
        className="icon-btn"
        title={t('Refresh')}
        aria-label={t('Refresh Git status')}
        disabled={busy}
        onClick={() => void refresh()}
      >
        <RefreshCw size={14} className={busy ? 'spin' : undefined} aria-hidden="true" />
      </button>
    </>
  )

  return (
    <div className="git-panel">
      <PaneToolbar>{actions}</PaneToolbar>

      {gitError && (
        <div className="git-error-banner">
          <AlertTriangle size={14} aria-hidden="true" />
          <div className="git-error-body">
            <div className="git-error-command">git {gitError.command}</div>
            <pre className="git-error-text">{gitError.error}</pre>
          </div>
          <div className="git-error-actions">
            <button className="btn small" onClick={() => setGitError(null)}>{t('Dismiss')}</button>
          </div>
        </div>
      )}

      {!loaded ? (
        <div className="git-inline-loading">{t('Loading Git status…')}</div>
      ) : status === null ? (
        <div className="git-empty">
          <GitBranch size={22} aria-hidden="true" />
          <div className="git-empty-title">{t('Not a Git repository')}</div>
          <div className="git-empty-sub">{t('Open a folder that is tracked by Git to see its changes.')}</div>
        </div>
      ) : tab === 'changes' ? (
        <GitChangesView projectPath={projectPath} status={status} listOpen={listOpen} />
      ) : (
        <GitHistoryView projectPath={projectPath} reloadToken={reloadToken} upstream={status.upstream} />
      )}
    </div>
  )
}
