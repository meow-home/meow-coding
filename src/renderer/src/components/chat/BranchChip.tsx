import type { GitStatus } from '@shared/types'
import { GitBranch } from '../icons'
import { t as translate, useT } from '../../i18n'

/** Tooltip of the chip: branch, sync state and changed files in one line. */
export function gitSyncTitle(git: GitStatus, t: typeof translate = translate): string {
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

/** Branch, push state and changed files under the composer; opens the Git view. */
export default function BranchChip({ git, onOpen }: { git: GitStatus; onOpen: () => void }) {
  const t = useT()
  return (
    <button
      className="chat-footer-branch"
      title={`${gitSyncTitle(git, t)} — ${t('open the Git view')}`}
      onClick={onOpen}
    >
      <GitBranch size={13} aria-hidden="true" />
      <span className="chat-footer-branch-name">{git.branch}</span>
      {git.ahead > 0 && <span className="chat-footer-sync ahead">↑{git.ahead}</span>}
      {git.behind > 0 && <span className="chat-footer-sync behind">↓{git.behind}</span>}
      {git.dirtyCount > 0 && (
        <span className="chat-footer-dirty">
          {t(git.dirtyCount === 1 ? '{count} file changed' : '{count} files changed', { count: git.dirtyCount })}
        </span>
      )}
    </button>
  )
}
