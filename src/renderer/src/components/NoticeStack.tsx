import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import type { BrowserStatusInfo } from '@shared/browser-types'
import { ArrowUpCircle, Compass, type LucideIcon } from './icons'
import { overlapsBrowserViewport, useBrowserOcclusion } from './common/useBrowserOcclusion'
import { useT } from '../i18n'

interface Props {
  browser: BrowserStatusInfo | null
  /** The agent asked for the user's Chrome and no extension is connected. */
  chromeNeeded: boolean
  onOpenBrowserSettings: () => void
  onDismissChrome: () => void
  /** Version of an update that finished downloading in the background. */
  updateVersion: string | null
  onRestart: () => void
  onOpenUpdate: () => void
  onDismissUpdate: () => void
  /** Anything that moves the chat column (pane open, maximized, sidebar). */
  layoutKey: string
}

interface NoticeProps {
  icon: LucideIcon
  tone: 'amber' | 'blue' | 'green'
  title: string
  body: string
  onOpen?: () => void
  openLabel?: string
  primary: { label: string; onClick: () => void }
  secondary: { label: string; onClick: () => void }
  busy?: boolean
}

function Notice({ icon: Icon, tone, title, body, onOpen, openLabel, primary, secondary, busy }: NoticeProps) {
  const text = (
    <>
      <span className="notice-title">{title}</span>
      <span className="notice-body">{body}</span>
    </>
  )
  return (
    <section className="notice" role="status" aria-label={title}>
      <div className="notice-head">
        <span className={`notice-icon ${tone}`}><Icon size={18} aria-hidden="true" /></span>
        {onOpen
          ? <button type="button" className="notice-text" title={openLabel} onClick={onOpen}>{text}</button>
          : <div className="notice-text">{text}</div>}
      </div>
      <div className="notice-actions">
        <button type="button" className="btn primary" disabled={busy} onClick={primary.onClick}>{primary.label}</button>
        <button type="button" className="btn" disabled={busy} onClick={secondary.onClick}>{secondary.label}</button>
      </div>
    </section>
  )
}

/**
 * Non-modal cards above the composer, shown only while something needs the user: a Chrome
 * extension asking to connect, an agent waiting for Chrome, an update ready to install.
 */
export default function NoticeStack({
  browser, chromeNeeded, onOpenBrowserSettings, onDismissChrome,
  updateVersion, onRestart, onOpenUpdate, onDismissUpdate, layoutKey
}: Props) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const [right, setRight] = useState<number | null>(null)
  const [covers, setCovers] = useState(false)
  const [deciding, setDeciding] = useState(false)
  const pending = browser?.pendingExtension
  const needsChrome = chromeNeeded && !pending && !browser?.paired
  const showUpdate = !!updateVersion && !pending
  const visible = !!pending || needsChrome || showUpdate

  // The cards sit on the chat column, clear of the pane: its native browser page paints
  // above HTML and would hide them.
  useLayoutEffect(() => {
    if (!visible) return
    const place = (): void => {
      const lane = document.querySelector('.main-panes')?.getBoundingClientRect()
      setRight(lane && lane.width > 0 ? Math.max(0, window.innerWidth - lane.right) : 0)
    }
    place()
    const observer = new ResizeObserver(place)
    const lane = document.querySelector('.main-panes')
    if (lane) observer.observe(lane)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
    }
  }, [visible, layoutKey])

  useLayoutEffect(() => {
    setCovers(visible && overlapsBrowserViewport(ref.current?.getBoundingClientRect() ?? null))
  }, [visible, right, layoutKey])
  useBrowserOcclusion(covers, 'overlay')

  if (!visible) return null

  const decide = async (approve: boolean): Promise<void> => {
    if (!pending) return
    setDeciding(true)
    try {
      if (approve) await window.api.approveBrowserExtension(pending.extensionId)
      else await window.api.denyBrowserExtension(pending.extensionId)
    } finally {
      setDeciding(false)
    }
  }

  return (
    <div className={pending ? 'notice-stack urgent' : 'notice-stack'} ref={ref} style={{ '--notice-right': `${right ?? 0}px` } as CSSProperties}>
      {showUpdate && (
        <Notice
          icon={ArrowUpCircle}
          tone="green"
          title={t('Update ready')}
          body={t('v{version} is downloaded. It installs when you quit, or restart now to use it.', { version: updateVersion ?? '' })}
          onOpen={onOpenUpdate}
          openLabel={t('Show update details')}
          primary={{ label: t('Restart now'), onClick: onRestart }}
          secondary={{ label: t('Later'), onClick: onDismissUpdate }}
        />
      )}
      {needsChrome && (
        <Notice
          icon={Compass}
          tone="blue"
          title={t('The agent needs Chrome')}
          body={t('Chrome is the chosen browser, but its extension is not connected yet.')}
          primary={{ label: t('Open settings'), onClick: onOpenBrowserSettings }}
          secondary={{ label: t('Later'), onClick: onDismissChrome }}
        />
      )}
      {pending && (
        <Notice
          icon={Compass}
          tone="amber"
          title={t('Chrome wants to connect')}
          body={t('Allow it once and this extension connects on its own next time. ID: {id}', { id: pending.extensionId })}
          primary={{ label: t('Allow'), onClick: () => void decide(true) }}
          secondary={{ label: t('Deny'), onClick: () => void decide(false) }}
          busy={deciding}
        />
      )}
    </div>
  )
}
