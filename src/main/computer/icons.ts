import { app } from 'electron'

/** Icon of an executable as a data URL, for the approval card. */
export async function appIcon(exe: string): Promise<string | undefined> {
  const icon = await app.getFileIcon(exe, { size: 'normal' })
  return icon.isEmpty() ? undefined : icon.toDataURL()
}
