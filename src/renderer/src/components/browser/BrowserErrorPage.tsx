import type { BrowserLoadError } from '@shared/browser-types'
import { AlertCircle, RotateCw } from '../icons'
import { useT, type TranslateFn } from '../../i18n'

interface Props {
  error: BrowserLoadError
  /** The agent owns the tab: the user cannot reload it. */
  locked: boolean
  onReload: () => void
}

function hostOf(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}

export function describeLoadError(error: BrowserLoadError, t: TranslateFn): { title: string; detail: string } {
  const host = hostOf(error.url)
  const unreachable = t("This site can't be reached")
  const notWorking = t("This page isn't working")
  const code = error.code
  if (/^ERR_CERT_|^ERR_SSL_/.test(code)) {
    return { title: t("Your connection isn't private"), detail: t('{host} did not provide a valid security certificate.', { host }) }
  }
  switch (code) {
    case 'ERR_NAME_NOT_RESOLVED':
    case 'ERR_NAME_RESOLUTION_FAILED':
      return { title: unreachable, detail: t("{host}'s server address could not be found. Check the address for typos.", { host }) }
    case 'ERR_CONNECTION_REFUSED':
      return { title: unreachable, detail: t('{host} refused to connect.', { host }) }
    case 'ERR_CONNECTION_TIMED_OUT':
    case 'ERR_TIMED_OUT':
      return { title: unreachable, detail: t('{host} took too long to respond.', { host }) }
    case 'ERR_CONNECTION_RESET':
    case 'ERR_CONNECTION_CLOSED':
      return { title: unreachable, detail: t('{host} closed the connection.', { host }) }
    case 'ERR_INTERNET_DISCONNECTED':
      return { title: t('No internet'), detail: t('Check your network connection, then reload the page.') }
    case 'ERR_FILE_NOT_FOUND':
      return { title: t('File not found'), detail: t('It may have been moved, renamed or deleted.') }
    case 'ERR_ACCESS_DENIED':
      return { title: t('Access denied'), detail: t('This file cannot be read.') }
    case 'ERR_TOO_MANY_REDIRECTS':
      return { title: notWorking, detail: t('{host} redirected too many times.', { host }) }
    case 'ERR_EMPTY_RESPONSE':
      return { title: notWorking, detail: t('{host} did not send any data.', { host }) }
    case 'ERR_HTTP_RESPONSE_CODE_FAILURE':
      return { title: notWorking, detail: t('{host} returned an error with no page.', { host }) }
    default:
      return { title: unreachable, detail: t('The page may be temporarily down or may have moved to a new address.') }
  }
}

export default function BrowserErrorPage({ error, locked, onReload }: Props) {
  const t = useT()
  const { title, detail } = describeLoadError(error, t)
  return (
    <div className="browser-error-page" role="alert">
      <div className="browser-error-content">
        <AlertCircle size={36} aria-hidden="true" />
        <h2 className="browser-error-title">{title}</h2>
        <p className="browser-error-detail">{detail}</p>
        <p className="browser-error-url">{error.url}</p>
        <p className="browser-error-code">{error.code}</p>
        <button className="btn" disabled={locked} onClick={onReload}>
          <RotateCw size={14} aria-hidden="true" />
          <span>{t('Reload')}</span>
        </button>
      </div>
    </div>
  )
}
