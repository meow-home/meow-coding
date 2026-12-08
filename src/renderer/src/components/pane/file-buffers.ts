// Unsaved file contents, per project. They live above the pane (in `App`) rather than in a tab body so that
// switching session, hiding the pane or unmounting an editor never loses an edit. Undo history belongs to
// the mounted editor and is lost with it; that is accepted.

export interface FileBuffer {
  content: string
  saved: string
}

export type FileBuffers = Record<string, Record<string, FileBuffer>>

export function bufferFor(buffers: FileBuffers, project: string, path: string): FileBuffer | undefined {
  return buffers[project]?.[path]
}

/** Sets the working text; `saved` defaults to the buffer's last saved text, or to `content` for a fresh load. */
export function setBuffer(
  buffers: FileBuffers, project: string, path: string, content: string, saved?: string
): FileBuffers {
  const current = buffers[project]?.[path]
  const next: FileBuffer = { content, saved: saved ?? current?.saved ?? content }
  if (current && current.content === next.content && current.saved === next.saved) return buffers
  return { ...buffers, [project]: { ...buffers[project], [path]: next } }
}

/** After a successful save the working text becomes the saved text. */
export function markSaved(buffers: FileBuffers, project: string, path: string): FileBuffers {
  const current = buffers[project]?.[path]
  if (!current || current.content === current.saved) return buffers
  return { ...buffers, [project]: { ...buffers[project], [path]: { content: current.content, saved: current.content } } }
}

export function dropBuffer(buffers: FileBuffers, project: string, path: string): FileBuffers {
  if (!buffers[project] || !(path in buffers[project])) return buffers
  const files = { ...buffers[project] }
  delete files[path]
  const next = { ...buffers, [project]: files }
  if (Object.keys(files).length === 0) delete next[project]
  return next
}

export function dropProject(buffers: FileBuffers, project: string): FileBuffers {
  if (!(project in buffers)) return buffers
  const next = { ...buffers }
  delete next[project]
  return next
}

export function isDirty(buffers: FileBuffers, project: string, path: string): boolean {
  const buffer = buffers[project]?.[path]
  return !!buffer && buffer.content !== buffer.saved
}

export function dirtyPaths(buffers: FileBuffers, project: string): string[] {
  return Object.entries(buffers[project] ?? {})
    .filter(([, buffer]) => buffer.content !== buffer.saved)
    .map(([path]) => path)
}
