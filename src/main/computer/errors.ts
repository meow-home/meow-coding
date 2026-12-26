import { DriverError } from './driver-protocol'

export type ComputerErrorCode =
  | 'off' | 'no-owner' | 'unknown-app' | 'blocked' | 'not-granted' | 'tier' | 'browser' | 'locked' | 'user-has-app'
  | 'no-window' | 'minimized' | 'stale' | 'invalid' | 'no-images' | 'no-control'

export class ComputerError extends Error {
  constructor(readonly code: ComputerErrorCode, message: string, readonly matches: string[] = []) {
    super(message)
    this.name = 'ComputerError'
  }
}

export function describeError(err: unknown): { code: string; message: string } {
  if (err instanceof ComputerError || err instanceof DriverError) return { code: err.code, message: err.message }
  return { code: 'failed', message: err instanceof Error ? err.message : String(err) }
}
