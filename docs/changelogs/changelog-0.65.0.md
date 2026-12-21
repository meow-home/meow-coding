# Changelog — Meow Coding v0.64.0 → v0.65.0

## 🚀 New Features

### Chat media from the agent
- Assistant replies now show images and videos inline: markdown image syntax
  `![alt](path)` (images and `.mp4` / `.m4v` / `.webm` / `.mov` / `.ogv` videos),
  markdown links to video files and `<img>` / `<video>` tags are split out of the
  markdown and rendered as media blocks.
- Local paths resolve against the session's working directory (absolute paths,
  `file://`, `https?://` and `data:` URLs also work); media syntax inside fenced or
  inline code is left as text.
- Images open in the existing full-window lightbox on click; videos play in an
  inline `<video controls>` player that can seek. A file that cannot be loaded
  falls back to a muted filename chip.
- Tool-call clusters whose steps touched image files (`read` / `edit` / `write` /
  `apply-patch`) show up to four small thumbnails at the right edge of the summary
  line; clicking one opens the lightbox without toggling the cluster.
- The agent's system prompt now explains how to reference local images and videos
  with markdown image syntax.

## 🧹 Internal & Docs
- New `meow-media:` custom protocol (`src/main/media-protocol.ts`) streams local
  image/video files with 206 range responses and `Cache-Control: no-store`; the
  renderer CSP allows `meow-media:`, `https:`, `http:`, `blob:` and `data:` for
  images and media.
- Shared helpers in `src/shared/media.ts` (extensions, MIME types, URL parsing,
  path resolution); renderer parser/component in `chatMediaBlocks.ts` and
  `ChatMedia.tsx`; new unit tests for both the parser and the protocol handler.
- Reference doc 09 and the shared / main / agent / chat `AGENTS.md` files updated.
