/** Attachment chip helpers: the second line of a chip reads `XLSX · 42 KB`. */

/** Extension in upper case (`xlsx`), falling back to the MIME subtype, then `FILE`. */
export function attachmentKind(name: string, mimeType?: string): string {
  const dot = name.lastIndexOf('.')
  if (dot > 0 && dot < name.length - 1) return name.slice(dot + 1).toUpperCase()
  const slash = mimeType ? mimeType.indexOf('/') : -1
  return slash >= 0 && slash < mimeType!.length - 1 ? mimeType!.slice(slash + 1).toUpperCase() : 'FILE'
}

/** File size for a chip, at most one decimal below 10 units. Empty when unknown. */
export function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return ''
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const kb = bytes / 1024
  if (kb < 1000) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`
  const mb = kb / 1024
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`
}

/** The chip's meta line; omits either half when it is unknown. */
export function attachmentMeta(name: string, size?: number, mimeType?: string): string {
  return [attachmentKind(name, mimeType), formatBytes(size)].filter(Boolean).join(' · ')
}
