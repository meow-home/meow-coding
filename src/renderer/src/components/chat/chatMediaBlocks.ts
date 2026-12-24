import type { ToolCallData } from '@shared/types'
import { mediaKind, mediaUrl, resolveChatMediaSrc, resolveLocalPath, type MediaKind } from '@shared/media'

export interface ChatMarkdownBlock {
  kind: 'markdown'
  text: string
}

export interface ChatMediaBlock {
  kind: 'media'
  mediaKind: MediaKind
  url: string
  alt: string
  /** Absolute local path when the media is a file; absent for remote/data URLs. */
  path?: string
}

export type ChatBlock = ChatMarkdownBlock | ChatMediaBlock

interface MediaHit {
  start: number
  end: number
  block: ChatMediaBlock
}

const IMAGE_RE = /!\[([^\]]*)\]\(\s*(?:<([^>\n]+)>|([^)\s]+))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g
const LINK_RE = /\[([^\]]*)\]\(\s*(?:<([^>\n]+)>|([^)\s]+))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g
const HTML_RE = /<(img|video)\b[^>]*>/gi
const SRC_ATTR_RE = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i
const FENCE_RE = /^(`{3,}|~{3,})/

function insideInlineCode(line: string, idx: number): boolean {
  let ticks = 0
  for (let i = 0; i < idx; i++) if (line.charCodeAt(i) === 96) ticks++
  return ticks % 2 === 1
}

function mediaBlock(resolved: { kind: MediaKind; url: string; path?: string }, alt: string): ChatMediaBlock {
  return { kind: 'media', mediaKind: resolved.kind, url: resolved.url, alt, path: resolved.path }
}

function findMarkdownImage(line: string, cwd: string, from: number): MediaHit | null {
  IMAGE_RE.lastIndex = from
  for (let m = IMAGE_RE.exec(line); m; m = IMAGE_RE.exec(line)) {
    if (insideInlineCode(line, m.index)) continue
    const resolved = resolveChatMediaSrc(m[2] ?? m[3] ?? '', cwd)
    if (!resolved) continue
    return { start: m.index, end: m.index + m[0].length, block: mediaBlock(resolved, m[1] ?? '') }
  }
  return null
}

function findVideoLink(line: string, cwd: string, from: number): MediaHit | null {
  LINK_RE.lastIndex = from
  for (let m = LINK_RE.exec(line); m; m = LINK_RE.exec(line)) {
    if (m.index > 0 && line[m.index - 1] === '!') continue
    if (insideInlineCode(line, m.index)) continue
    const resolved = resolveChatMediaSrc(m[2] ?? m[3] ?? '', cwd)
    if (!resolved || resolved.kind !== 'video') continue
    return { start: m.index, end: m.index + m[0].length, block: mediaBlock(resolved, m[1] ?? '') }
  }
  return null
}

function findHtmlMedia(line: string, cwd: string, from: number): MediaHit | null {
  HTML_RE.lastIndex = from
  for (let m = HTML_RE.exec(line); m; m = HTML_RE.exec(line)) {
    if (insideInlineCode(line, m.index)) continue
    const srcMatch = SRC_ATTR_RE.exec(m[0])
    const src = srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? ''
    if (!src) continue
    const tag = m[1].toLowerCase()
    const resolved = resolveChatMediaSrc(src, cwd, tag === 'video' ? 'video' : 'image')
    if (!resolved) continue
    return { start: m.index, end: m.index + m[0].length, block: mediaBlock(resolved, '') }
  }
  return null
}

function findNextMedia(line: string, cwd: string, from: number): MediaHit | null {
  let best: MediaHit | null = null
  for (const hit of [findMarkdownImage(line, cwd, from), findVideoLink(line, cwd, from), findHtmlMedia(line, cwd, from)]) {
    if (hit && (!best || hit.start < best.start)) best = hit
  }
  return best
}

function pushMarkdown(blocks: ChatBlock[], text: string): void {
  const trimmed = text.replace(/^\n+|\n+$/g, '')
  if (trimmed.trim() === '') return
  const last = blocks[blocks.length - 1]
  if (last?.kind === 'markdown') last.text += trimmed
  else blocks.push({ kind: 'markdown', text: trimmed })
}

/**
 * Splits assistant markdown into text and media blocks: `![alt](path)` images and videos,
 * links to video files, and `<img>` / `<video>` tags. Local paths resolve against `cwd`.
 * Media syntax inside fenced or inline code is left untouched.
 */
export function splitChatMedia(text: string, cwd: string): ChatBlock[] {
  const blocks: ChatBlock[] = []
  let cursor = 0
  let fence: { char: string; len: number } | null = null
  let lineStart = 0
  while (lineStart <= text.length) {
    const nl = text.indexOf('\n', lineStart)
    const lineEnd = nl === -1 ? text.length : nl
    const line = text.slice(lineStart, lineEnd)
    const trimmed = line.trimStart()
    const fenceMatch = FENCE_RE.exec(trimmed)
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence.char && fenceMatch[1].length >= fence.len
        && trimmed.slice(fenceMatch[1].length).trim() === '') {
        fence = null
      }
    } else if (fenceMatch) {
      fence = { char: fenceMatch[1][0], len: fenceMatch[1].length }
    } else {
      let from = 0
      while (from < line.length) {
        const hit = findNextMedia(line, cwd, from)
        if (!hit) break
        const absStart = lineStart + hit.start
        const absEnd = lineStart + hit.end
        if (absStart > cursor) pushMarkdown(blocks, text.slice(cursor, absStart))
        blocks.push(hit.block)
        cursor = absEnd
        from = hit.end
      }
    }
    if (nl === -1) break
    lineStart = nl + 1
  }
  if (cursor < text.length) pushMarkdown(blocks, text.slice(cursor))
  return blocks.length > 0 ? blocks : [{ kind: 'markdown', text }]
}

export interface ClusterImageThumb {
  url: string
  path: string
  name: string
}

function baseName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts.length > 0 ? parts[parts.length - 1] : path
}

function callMediaPaths(call: ToolCallData): string[] {
  const input = call.input ?? {}
  if (call.tool === 'apply-patch') {
    const patch = input.patch
    if (typeof patch !== 'string') return []
    const out: string[] = []
    for (const m of patch.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm)) out.push(m[1].trim())
    return out
  }
  if (call.tool !== 'read' && call.tool !== 'edit' && call.tool !== 'write') return []
  for (const key of ['file_path', 'path']) {
    const v = input[key]
    if (typeof v === 'string' && v.trim()) return [v.trim()]
  }
  return []
}

/** Image files touched or returned by a cluster's tool calls, in first-seen order, for the header thumbnails. */
export function clusterImageThumbs(calls: ToolCallData[], cwd: string, limit = 4): ClusterImageThumb[] {
  const out: ClusterImageThumb[] = []
  const seen = new Set<string>()
  for (const call of calls) {
    for (const image of call.images ?? []) {
      if (seen.has(image.path)) continue
      seen.add(image.path)
      // The stored file name is a hash, so the thumbnail is named after the tool.
      out.push({ url: mediaUrl(image.path), path: image.path, name: call.tool })
      if (out.length >= limit) return out
    }
    for (const p of callMediaPaths(call)) {
      const abs = resolveLocalPath(p, cwd)
      if (!abs || seen.has(abs)) continue
      if (mediaKind(abs) !== 'image') continue
      seen.add(abs)
      out.push({ url: mediaUrl(abs), path: abs, name: baseName(abs) })
      if (out.length >= limit) return out
    }
  }
  return out
}
