import { useEffect, useState } from 'react'
import {
  Folder,
  FolderSymlink,
  Code,
  GitBranch,
  Bot,
  Globe,
  Tag,
  CheckCircle2,
  RefreshCw,
  Radio,
  ShieldAlert,
  ArrowUpCircle,
  DownloadCloud
} from './icons'
import type { AgentState, GitStatus, UpdaterStatusEvent } from '@shared/types'
import type { BrowserStatusInfo } from '@shared/browser-types'
import { browserPillLabel } from './browserPillLabel'
import { t, useT } from '../i18n'

interface Props {
  workspaceName: string | null
  projectPath?: string | null
  git: GitStatus | null
  agents: AgentState[]
  browser?: BrowserStatusInfo | null
  browserBackend?: 'builtin' | 'chrome'
  update?: UpdaterStatusEvent | null
  onUpdateClick?: () => void
  onBrowserClick?: () => void
  onGitClick?: () => void
}

/** Tooltip for the git pill: branch, sync state and dirty count in one line. */
function gitSyncTitle(git: GitStatus): string {
  const parts = [git.branch || 'HEAD']
  if (!git.upstream) parts.push(t('not published (no upstream branch)'))
  else if (git.ahead > 0 && git.behind > 0) {
    parts.push(t('{ahead} not pushed, {behind} behind {upstream}', {
      ahead: git.ahead, behind: git.behind, upstream: git.upstream
    }))
  } else if (git.ahead > 0) {
    parts.push(t('{count} commit(s) not pushed to {upstream}', { count: git.ahead, upstream: git.upstream }))
  } else if (git.behind > 0) {
    parts.push(t('{count} commit(s) behind {upstream}', { count: git.behind, upstream: git.upstream }))
  } else parts.push(t('up to date with {upstream}', { upstream: git.upstream }))
  if (git.dirtyCount > 0) parts.push(t('{count} changed file(s)', { count: git.dirtyCount }))
  return parts.join(' · ')
}

export default function StatusBar({
  workspaceName,
  projectPath,
  git,
  agents,
  browser,
  browserBackend,
  update,
  onUpdateClick,
  onBrowserClick,
  onGitClick
}: Props) {
  const t = useT()
  const [version, setVersion] = useState('')
  const running = agents.filter(a => a.status === 'running' || a.status === 'spawning').length

  useEffect(() => {
    void window.api.getAppVersion().then(setVersion)
  }, [])

  const pill = browserPillLabel(browserBackend, browser)
  const updateReady = update?.type === 'downloaded' ? update.version : null
  const updateAvailable = update?.type === 'update-available' ? update.version : null
  const updatePercent = update?.type === 'download-progress' ? update.percent : null
  const updateVersion = update?.type === 'download-progress' ? update.version : updateAvailable
  const updateActive = updateReady !== null || updateAvailable !== null || updatePercent !== null
  const updateLabel = updateReady
    ? t('Restart to update')
    : updatePercent !== null
      ? t('Updating {percent}%', { percent: updatePercent })
      : t('Update available')
  const updateTitle = updateReady
    ? t('v{version} is downloaded — click to restart and apply it', { version: updateReady })
    : updatePercent !== null
      ? updateVersion
        ? t('Downloading v{version} in the background ({percent}%) — click for details', {
          version: updateVersion, percent: updatePercent
        })
        : t('Downloading the update in the background ({percent}%) — click for details', { percent: updatePercent })
      : t('v{version} is available — downloading in the background. Click for details', { version: String(updateVersion) })
  const paired = pill.tone === 'paired'
  const pending = Boolean(browser?.pendingExtension)
  const waiting = pill.tone === 'waiting' && !pending

  return (
    <footer className="status-bar">
      {/* Left items: Workspace & Actions & Git */}
      <div className="sb-group sb-left">
        <div className="sb-status-indicator" title={t('Meow Engine Active')} />

        {workspaceName && (
          <div className="sb-workspace-group">
            <div
              className="sb-item sb-workspace"
              title={projectPath
                ? t('Current Workspace: {name} ({path})', { name: workspaceName, path: projectPath })
                : t('Current Workspace: {name}', { name: workspaceName })}
            >
              <Folder size={13} className="sb-icon sb-icon-accent" />
              <span className="sb-label sb-mono">{workspaceName}</span>
            </div>

            {projectPath && (
              <>
                <button
                  className="sb-item sb-button sb-action-btn"
                  onClick={() => void window.api.openFolder(projectPath)}
                  title={t('Open project folder in File Explorer')}
                >
                  <FolderSymlink size={13} className="sb-icon" />
                  <span className="sb-label sb-mono">{t('Folder')}</span>
                </button>
                <button
                  className="sb-item sb-button sb-action-btn"
                  onClick={() => void window.api.openInEditor(projectPath)}
                  title={t('Open project in VS Code')}
                >
                  <Code size={13} className="sb-icon" />
                  <span className="sb-label sb-mono">VS Code</span>
                </button>
              </>
            )}
          </div>
        )}

        {git && (
          <button
            className="sb-item sb-button sb-git"
            onClick={onGitClick}
            title={gitSyncTitle(git)}
          >
            <GitBranch size={13} className="sb-icon" />
            <span className="sb-label sb-mono">{git.branch || 'HEAD'}</span>
            {git.ahead > 0 && (
              <span className="sb-sync ahead" title={t('{count} commit(s) not pushed', { count: git.ahead })}>↑{git.ahead}</span>
            )}
            {git.behind > 0 && (
              <span className="sb-sync behind" title={t('{count} commit(s) behind the remote', { count: git.behind })}>↓{git.behind}</span>
            )}
            {git.dirtyCount > 0 && (
              <span className="sb-dirty-badge" title={t('{count} modified file(s)', { count: git.dirtyCount })}>
                <span className="sb-dirty-count">● {git.dirtyCount}</span>
                <span className="sb-dirty-text">{t('{count} changed file(s)', { count: git.dirtyCount })}</span>
              </span>
            )}
          </button>
        )}
      </div>

      {/* Right items: Sessions, Browser Bridge, App Version */}
      <div className="sb-group sb-right">
        <div className="sb-item sb-sessions" title={t('{count} active session(s)', { count: running })}>
          <Bot size={13} className="sb-icon" />
          <span className="sb-label sb-mono">
            {running === 0 ? t('0 active') : t('{count} running', { count: running })}
          </span>
          {running > 0 && <span className="sb-pulse-dot" />}
        </div>

        <button
          className={`sb-item sb-button sb-browser ${pill.tone}`}
          onClick={onBrowserClick}
          title={t('Open browser settings, status and extension approval')}
        >
          <Globe size={13} className="sb-icon" />
          <span className="sb-label sb-mono">{pill.text}</span>
          {paired ? (
            <CheckCircle2 size={12} className="sb-status-icon ok" />
          ) : pending ? (
            <ShieldAlert size={12} className="sb-status-icon waiting" />
          ) : waiting ? (
            <RefreshCw size={12} className="sb-status-icon spin waiting" />
          ) : (
            <Radio size={12} className="sb-status-icon off" />
          )}
        </button>

        {updateActive ? (
          <button
            className={`sb-item sb-button sb-update ${updateReady ? 'ready' : 'downloading'}`}
            onClick={onUpdateClick}
            title={updateTitle}
          >
            {updateReady ? (
              <ArrowUpCircle size={13} className="sb-icon sb-icon-accent" />
            ) : (
              <DownloadCloud size={13} className="sb-icon sb-icon-accent" />
            )}
            <span className="sb-label sb-mono">{updateLabel}</span>
            {updateReady && <span className="sb-pulse-dot" />}
          </button>
        ) : (
          version && (
            <div className="sb-item sb-version" title={`Meow Coding v${version}`}>
              <Tag size={12} className="sb-icon sb-dim" />
              <span className="sb-label sb-mono sb-dim">v{version}</span>
            </div>
          )
        )}
      </div>
    </footer>
  )
}
