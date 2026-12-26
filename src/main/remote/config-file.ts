import { readFileSync, rmSync } from 'node:fs'
import { z } from 'zod'
import { writeFileAtomic } from '../atomic-write'

const schema = z.object({
  origin: z.string().min(1),
  deviceId: z.string().min(1),
  account: z.object({ name: z.string(), email: z.string() })
})
export type RemoteLink = z.infer<typeof schema>

/** `userData/remote.json`: which server and account this computer is linked to. The token is in the vault. */
export class RemoteConfigFile {
  constructor(private file: string) {}

  load(): RemoteLink | null {
    try {
      const parsed = schema.safeParse(JSON.parse(readFileSync(this.file, 'utf8')))
      return parsed.success ? parsed.data : null
    } catch {
      return null
    }
  }

  save(link: RemoteLink): void {
    writeFileAtomic(this.file, JSON.stringify(link, null, 2))
  }

  clear(): void {
    rmSync(this.file, { force: true })
  }
}
