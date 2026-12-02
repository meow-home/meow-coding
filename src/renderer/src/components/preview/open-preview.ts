import type { FileViewerPayload } from '@shared/types'

/** A file main classified as viewable, handed to the docked Preview panel. */
export interface PreviewOpenRequest {
  /** Absolute path. */
  path: string
  /** Session cwd the path was resolved against. */
  root: string
  /** Session that asked; the panel keeps its tabs per session. */
  agentId?: string
}

type Listener = (request: PreviewOpenRequest) => void

const listeners = new Set<Listener>()

export function onPreviewOpen(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// Every "open this file" caller goes through here: main decides text vs OS app,
// and only a viewable file reaches the panel. No window is created.
export async function openFilePreview(payload: FileViewerPayload): Promise<void> {
  const result = await window.api.openFile(payload).catch(() => null)
  if (!result || result.kind !== 'viewer') return
  for (const listener of listeners) {
    listener({ path: result.path, root: result.root, agentId: payload.agentId })
  }
}
