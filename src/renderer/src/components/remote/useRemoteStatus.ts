import { useCallback, useEffect, useState } from 'react'
import type { RemoteStatus } from '@shared/remote-types'

/** Remote control state, kept current by main. `run` applies the state a call returns and reports a failed call. */
export function useRemoteStatus(): {
  status: RemoteStatus | null
  busy: boolean
  failed: string
  run: (call: () => Promise<RemoteStatus>) => Promise<RemoteStatus | null>
} {
  const [status, setStatus] = useState<RemoteStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState('')

  const run = useCallback(async (call: () => Promise<RemoteStatus>) => {
    setBusy(true)
    setFailed('')
    try {
      const next = await call()
      setStatus(next)
      return next
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err))
      return null
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    let live = true
    let pushed = false
    const off = window.api.onRemoteStatus(next => { pushed = true; setStatus(next) })
    void window.api.getRemoteStatus().then(next => { if (live && !pushed) setStatus(next) }).catch(() => undefined)
    return () => { live = false; off() }
  }, [])

  return { status, busy, failed, run }
}
