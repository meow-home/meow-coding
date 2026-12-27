import { useState } from 'react'
import { ChevronDown } from '../icons'
import { useT } from '../../i18n'
import MarkdownText from './MarkdownText'

/** The line where older messages were summarized for the model. Opened, it shows that summary. */
export default function CompactionRow({ running, failed, summary }: { running?: boolean; failed?: boolean; summary?: string }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  if (running) return <div className="chat-compacted running">{t('Compacting context…')}</div>
  if (failed) return <div className="chat-compacted failed">{t('Context compaction failed')}</div>
  if (!summary) return <div className="chat-compacted">{t('Context compacted')}</div>
  return (
    <div className="chat-compaction">
      <div className="chat-compacted">
        <button
          type="button"
          className="chat-compacted-toggle"
          aria-expanded={open}
          title={t('Meow remembers everything above through this summary')}
          onClick={() => setOpen(o => !o)}
        >
          {t('Context compacted')}
          <ChevronDown size={12} className={open ? 'open' : ''} />
        </button>
      </div>
      {open && <div className="chat-compaction-summary"><MarkdownText text={summary} /></div>}
    </div>
  )
}
