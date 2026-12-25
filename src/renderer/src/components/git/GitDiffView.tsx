import { useMemo, useState } from 'react'
import { parseUnifiedDiff, type DiffHunk, type DiffLine } from './parseDiff'
import { Diff } from '../icons'
import { useT } from '../../i18n'

interface Props {
  raw: string
}

// A hunk longer than this starts folded: the first screen of a big change is
// the useful part, and "Show N more lines" opens the rest on demand.
const MAX_VISIBLE_LINES = 24

function LineNumbers({ line }: { line: DiffLine }) {
  return (
    <span className="git-diff-num" aria-hidden="true">
      <span className="old-num">{line.oldLine ?? ''}</span>
      <span className="new-num">{line.newLine ?? ''}</span>
    </span>
  )
}

function HunkBody({ hunk }: { hunk: DiffHunk }) {
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  const visible = expanded ? hunk.lines : hunk.lines.slice(0, MAX_VISIBLE_LINES)
  const hidden = hunk.lines.length - visible.length
  return (
    <div className="git-hunk-body">
      {visible.map((line, li) => (
        <div key={li} className={`git-diff-line ${line.type}`}>
          <LineNumbers line={line} />
          <span className="git-diff-sign" aria-hidden="true">
            {line.type === 'add' ? '+' : line.type === 'del' ? '-' : line.type === 'meta' ? '\\' : ' '}
          </span>
          <span className="git-diff-text">{line.text || ' '}</span>
        </div>
      ))}
      {hidden > 0 && (
        <button type="button" className="git-diff-more" onClick={() => setExpanded(true)}>
          {t(hidden === 1 ? 'Show {n} more line' : 'Show {n} more lines', { n: hidden })}
        </button>
      )}
    </div>
  )
}

export default function GitDiffView({ raw }: Props) {
  const t = useT()
  const hunks = useMemo(() => parseUnifiedDiff(raw), [raw])

  if (hunks.length === 0) {
    return (
      <div className="git-diff-empty">
        <span className="git-diff-empty-icon" aria-hidden="true"><Diff size={22} /></span>
        <div className="git-diff-empty-title">{t('No changes to display')}</div>
        <p className="git-diff-empty-sub">{t('The file content matches between the compared states.')}</p>
      </div>
    )
  }

  return (
    <div className="git-diff-view">
      {hunks.map((hunk, hi) => {
        const prev = hunks[hi - 1]
        // Lines between two hunks are unchanged and not in the diff: name the
        // gap instead of silently jumping the line numbers.
        const gap = prev ? hunk.oldStart - (prev.oldStart + prev.oldCount) : 0
        return (
          <div className="git-hunk-wrap" key={hi}>
            {gap > 0 && (
              <div className="git-diff-gap">
                {t(gap === 1 ? '{n} unmodified line' : '{n} unmodified lines', { n: gap.toLocaleString() })}
              </div>
            )}
            <div className="git-hunk">
              <div className="git-hunk-header">
                <span className="git-hunk-tag">@@</span>
                <span className="git-hunk-title">{hunk.header.replace(/^@@.*@@\s*/, '') || hunk.header}</span>
              </div>
              <HunkBody hunk={hunk} />
            </div>
          </div>
        )
      })}
    </div>
  )
}
