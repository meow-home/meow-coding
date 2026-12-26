export interface RemoteAccount { name: string; email: string }

/** What the renderer knows about remote control. The device token is never part of it. */
export interface RemoteStatus {
  state: 'unlinked' | 'connecting' | 'online' | 'offline' | 'outdated' | 'replaced'
  /** Server address, e.g. `meow.example.com`. */
  host?: string
  account?: RemoteAccount
  /** Already translated. */
  error?: string
  /** Sessions switched on, in every project. */
  sessions: { id: string; name: string; project: string }[]
  /** Session id → pages showing it now. */
  watching: Record<string, number>
  pairing?:
    | { step: 'waiting'; code: string; url: string; expiresAt: number }
    | { step: 'confirm'; account: RemoteAccount; host: string }
}

export interface RemoteSessionInfo {
  /** Address of the session on the web; null while it is not shared. */
  link: string | null
  /** A saved rule lets this project run shell commands without asking, so also from the web. */
  bashAllowed: boolean
}
