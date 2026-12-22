import path from 'node:path'
import type { SessionDelegation } from '../../shared/types'
import { SessionDelegationStore } from '../session-delegation-store'
import type { AppDatabase } from './app-database'
import { importOnce, readLegacyArray } from './legacy-import'

/** One-time import of `delegations.json`. The file is left as it is. */
export function importDelegations(db: AppDatabase, userDataDir: string, log: (message: string) => void): void {
  importOnce(db, 'import.delegations', () => {
    const records = readLegacyArray<SessionDelegation>(path.join(userDataDir, 'delegations.json'), log)
    const usable = records.filter(r => r && typeof r.id === 'string' && typeof r.projectPath === 'string')
    if (usable.length < records.length) log(`${records.length - usable.length} malformed delegation records dropped`)
    new SessionDelegationStore(db).importRecords(usable)
  })
}
