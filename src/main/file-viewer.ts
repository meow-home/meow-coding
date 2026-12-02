import { shell } from 'electron'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { imageMimeType } from '../shared/image'
import type { FileContentResult, ImageContentResult } from '../shared/types'

export const TEXT_EXTENSIONS = [
  // Docs & markup
  'md', 'markdown', 'mdx', 'rst', 'adoc', 'asciidoc', 'tex', 'typ', 'txt',
  'html', 'htm', 'xhtml', 'xml', 'svg', 'csv', 'tsv',
  // JS/TS
  'js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx',
  // Frontend frameworks & styles
  'vue', 'svelte', 'astro', 'css', 'scss', 'sass', 'less', 'styl',
  // Data & config
  'json', 'jsonc', 'json5', 'yaml', 'yml', 'toml', 'ini', 'conf', 'cfg',
  'properties', 'env', 'sql', 'graphql', 'gql', 'proto', 'prisma',
  // C family
  'c', 'h', 'cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx', 'm', 'mm', 'cs', 'csx',
  // JVM, mobile & desktop
  'java', 'kt', 'kts', 'scala', 'sc', 'groovy', 'gradle', 'swift', 'dart', 'xaml',
  // Scripting
  'py', 'pyi', 'pyw', 'rb', 'rake', 'php', 'pl', 'pm', 'lua', 'r', 'jl',
  'sh', 'bash', 'zsh', 'fish', 'bat', 'cmd', 'ps1', 'psm1', 'psd1', 'vbs',
  // Functional, systems & misc
  'go', 'rs', 'zig', 'nim', 'hs', 'ex', 'exs', 'erl', 'hrl',
  'clj', 'cljs', 'cljc', 'edn', 'fs', 'fsx', 'sol', 'vim', 'asm', 's',
  'f', 'f90', 'f95', 'pas', 'pp', 'cob', 'cbl', 'adb', 'ads',
  'log', 'gitignore', 'plist', 'ipynb', 'tf', 'tfvars', 'hcl', 'cmake', 'mk'
]

// Extensions that need a dedicated OS app (never shown in the viewer).
const BINARY_EXTENSIONS = [
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'zip', 'rar', '7z', 'tar',
  'gz', 'exe', 'dll', 'so', 'dylib', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico',
  'bmp', 'mp3', 'mp4', 'avi', 'mov', 'woff', 'woff2', 'ttf', 'otf'
]

export const MAX_VIEWER_BYTES = 5 * 1024 * 1024

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024

export function extOf(filePath: string): string {
  const base = path.basename(filePath).toLowerCase()
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return ''
  return base.slice(dot + 1)
}

/** true = known text; false = known binary; null = unknown (probe content) */
export function isTextPath(filePath: string): boolean | null {
  const ext = extOf(filePath)
  if (ext === '') return true // Dockerfile, Makefile, LICENSE...
  if (TEXT_EXTENSIONS.includes(ext)) return true
  if (BINARY_EXTENSIONS.includes(ext)) return false
  return null
}

export function isImagePath(filePath: string): boolean {
  return imageMimeType(extOf(filePath)) !== null
}

export function looksLikeBinaryContent(content: string): boolean {
  return content.includes('\u0000')
}

export async function readFileContent(absPath: string): Promise<FileContentResult> {
  let st
  try {
    st = await stat(absPath)
  } catch {
    throw new Error(`File not found: ${absPath}`)
  }
  if (st.size > MAX_VIEWER_BYTES) {
    throw new Error('File is too large to preview directly (max 5MB)')
  }
  const buf = await readFile(absPath)
  const content = buf.toString('utf8')
  if (looksLikeBinaryContent(content)) {
    throw new Error('Binary file cannot be previewed directly — it will be opened with the OS application')
  }
  return { path: absPath, ext: extOf(absPath), content }
}

export async function readImageDataUrl(absPath: string): Promise<ImageContentResult> {
  const ext = extOf(absPath)
  const mime = imageMimeType(ext)
  if (!mime) throw new Error('Not an image file')
  let st
  try {
    st = await stat(absPath)
  } catch {
    throw new Error(`File not found: ${absPath}`)
  }
  if (st.size > MAX_IMAGE_BYTES) {
    throw new Error('Image is too large to preview directly (max 10MB)')
  }
  const buf = await readFile(absPath)
  return {
    path: absPath,
    ext,
    mime,
    dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
    sizeBytes: st.size
  }
}

/** Open non-text files with the OS default app. */
export async function openWithSystemApp(absPath: string): Promise<void> {
  const err = await shell.openPath(absPath)
  if (err) console.error('[meow] open file failed:', err)
}
