import { createLucideIcon, type IconNode, type LucideIcon } from 'lucide-react'

export type { LucideIcon }

/**
 * Meow's own icon set. One grid (24) and one look: solid shapes without an outline, their
 * details cut out of the shape, so an icon reads as a small object at 12-16px. Marks that
 * have no body (chevrons, plus, check, search, code) are thin strokes (`.lucide` in
 * styles.css). Every component imports icons from here, never from `lucide-react`; that
 * package only provides the component factory (size, color, `lucide lucide-<name>` classes).
 *
 * `solid` paths are filled with the even-odd rule, so a shape inside another one is a hole;
 * `line` paths are strokes only.
 */
function icon(name: string, parts: { solid?: string[]; line?: string[] }): LucideIcon {
  const node: IconNode = [
    ...(parts.solid ?? []).map((d, i): IconNode[number] => [
      'path', { d, fill: 'currentColor', fillRule: 'evenodd', stroke: 'none', key: `s${i}` }
    ]),
    ...(parts.line ?? []).map((d, i): IconNode[number] => ['path', { d, key: `l${i}` }])
  ]
  return createLucideIcon(name, node)
}

const n = (value: number): number => Math.round(value * 100) / 100

const dot = (x: number, y: number, r: number): string =>
  `M${n(x - r)} ${y}a${r} ${r} 0 1 0 ${n(2 * r)} 0a${r} ${r} 0 1 0 ${n(-2 * r)} 0Z`

/** The outline of a round-ended polyline: a stroke as a closed shape, so it can be cut out. */
function bar(points: [number, number][], width = 1.9): string {
  const h = width / 2
  const left: string[] = []
  const right: string[] = []
  const normals = points.slice(1).map(([x, y], i) => {
    const [px, py] = points[i]
    const len = Math.hypot(x - px, y - py)
    return [-(y - py) / len, (x - px) / len]
  })
  points.forEach(([x, y], i) => {
    const a = normals[Math.max(i - 1, 0)]
    const b = normals[Math.min(i, normals.length - 1)]
    const k = h / (1 + a[0] * b[0] + a[1] * b[1])
    const [dx, dy] = [(a[0] + b[0]) * k, (a[1] + b[1]) * k]
    left.push(`${n(x + dx)} ${n(y + dy)}`)
    right.unshift(`${n(x - dx)} ${n(y - dy)}`)
  })
  const cap = `A${h} ${h} 0 0 0 `
  return `M${left.join('L')}${cap}${right.join('L')}${cap}${left[0]}Z`
}

/** A plus as one outline; `turned` makes it a cross. */
function plus(x: number, y: number, r: number, turned = false, width = 1.9): string {
  const h = width / 2
  const corners = [[-h, -r], [h, -r], [h, -h], [r, -h], [r, h], [h, h], [h, r], [-h, r], [-h, h], [-r, h], [-r, -h], [-h, -h]]
  const c = turned ? Math.SQRT1_2 : 1
  const s = turned ? Math.SQRT1_2 : 0
  return `M${corners.map(([a, b]) => `${n(x + a * c - b * s)} ${n(y + a * s + b * c)}`).join('L')}Z`
}

const ROUND = 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18Z'
const TILE = 'M8 3.5h8a4.5 4.5 0 0 1 4.5 4.5v8a4.5 4.5 0 0 1-4.5 4.5H8A4.5 4.5 0 0 1 3.5 16V8A4.5 4.5 0 0 1 8 3.5Z'
const WINDOW = 'M7.5 4h9A4.5 4.5 0 0 1 21 8.5v7a4.5 4.5 0 0 1-4.5 4.5h-9A4.5 4.5 0 0 1 3 15.5v-7A4.5 4.5 0 0 1 7.5 4Z'
const PAGE = 'M8.5 3h4.2c.9 0 1.7.35 2.35 1l3 3c.6.6.95 1.45.95 2.35V17a4 4 0 0 1-4 4H8.5a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4Z'
const FOLDER = 'M3 8a3.5 3.5 0 0 1 3.5-3.5h2.3c.9 0 1.75.4 2.3 1.1l.7.8c.4.5 1 .7 1.6.7h4.1A3.5 3.5 0 0 1 21 10.6V16a3.5 3.5 0 0 1-3.5 3.5h-11A3.5 3.5 0 0 1 3 16V8Z'
const SHIELD = 'M10.8 3.4a3 3 0 0 1 2.4 0l4.6 2A3 3 0 0 1 19.5 8v3.5c0 4.2-2.5 7.3-6.3 9.1a2.8 2.8 0 0 1-2.4 0c-3.8-1.8-6.3-4.9-6.3-9.1V8a3 3 0 0 1 1.7-2.6l4.6-2Z'
const TRIANGLE = 'M9.6 4.7a2.8 2.8 0 0 1 4.8 0l6 10.6a2.8 2.8 0 0 1-2.4 4.2H6a2.8 2.8 0 0 1-2.4-4.2l6-10.6Z'
const BELL = 'M12 3.5a5.5 5.5 0 0 0-5.5 5.5c0 2.9-.8 4.3-1.7 5.3-.9 1.1-.2 2.7 1.2 2.7h12c1.4 0 2.1-1.6 1.2-2.7-.9-1-1.7-2.4-1.7-5.3A5.5 5.5 0 0 0 12 3.5Z'
const LENS = 'M10.5 3.5a7 7 0 1 0 0 14a7 7 0 0 0 0-14Z'
const CLOUD = 'M7.5 18.5a4.5 4.5 0 0 1-.6-8.96 5.5 5.5 0 0 1 10.6 1.06A4 4 0 0 1 17 18.5Z'
const CLAPPER = 'M9.8 18.6h4.4a2.2 2.2 0 0 1-4.4 0Z'
const GEAR = 'M18.76 10.20L21.26 10.41L21.26 13.59L18.76 13.80L18.06 15.51L19.68 17.43L17.43 19.68L15.51 18.06L13.80 18.76L13.59 21.26L10.41 21.26L10.20 18.76L8.49 18.06L6.57 19.68L4.32 17.43L5.94 15.51L5.24 13.80L2.74 13.59L2.74 10.41L5.24 10.20L5.94 8.49L4.32 6.57L6.57 4.32L8.49 5.94L10.20 5.24L10.41 2.74L13.59 2.74L13.80 5.24L15.51 5.94L17.43 4.32L19.68 6.57L18.06 8.49Z'
const BOXES = ['M13.5 4h5A2.5 2.5 0 0 1 21 6.5v1A2.5 2.5 0 0 1 18.5 10h-5A2.5 2.5 0 0 1 11 7.5v-1A2.5 2.5 0 0 1 13.5 4Z', 'M13.5 14h5a2.5 2.5 0 0 1 2.5 2.5v1a2.5 2.5 0 0 1-2.5 2.5h-5a2.5 2.5 0 0 1-2.5-2.5v-1a2.5 2.5 0 0 1 2.5-2.5Z']
const PANEL_R = 'M14 6.5h2.6a1.9 1.9 0 0 1 1.9 1.9v7.2a1.9 1.9 0 0 1-1.9 1.9H14Z'
const PANEL_L = 'M10 6.5H7.4a1.9 1.9 0 0 0-1.9 1.9v7.2a1.9 1.9 0 0 0 1.9 1.9H10Z'
const PROMPT = TILE + bar([[8, 8.5], [11.5, 12], [8, 15.5]]) + bar([[13.5, 15.5], [16.3, 15.5]])

// Arrows and marks
export const ChevronRight = icon('chevron-right', { line: ['m9.5 6.5 4.3 4.3a1.7 1.7 0 0 1 0 2.4L9.5 17.5'] })
export const ChevronLeft = icon('chevron-left', { line: ['m14.5 6.5-4.3 4.3a1.7 1.7 0 0 0 0 2.4l4.3 4.3'] })
export const ChevronDown = icon('chevron-down', { line: ['m6.5 9.5 4.3 4.3a1.7 1.7 0 0 0 2.4 0l4.3-4.3'] })
export const ChevronUp = icon('chevron-up', { line: ['m6.5 14.5 4.3-4.3a1.7 1.7 0 0 1 2.4 0l4.3 4.3'] })
export const ChevronsLeftRight = icon('chevrons-left-right', { line: ['m9 7-3.8 3.8a1.7 1.7 0 0 0 0 2.4L9 17', 'm15 7 3.8 3.8a1.7 1.7 0 0 1 0 2.4L15 17'] })
export const ArrowRight = icon('arrow-right', { line: ['M4.5 12h14', 'm13 6 4.8 4.8a1.7 1.7 0 0 1 0 2.4L13 18'] })
export const ArrowLeft = icon('arrow-left', { line: ['M19.5 12h-14', 'm11 6-4.8 4.8a1.7 1.7 0 0 0 0 2.4L11 18'] })
export const ArrowUpCircle = icon('circle-arrow-up', { solid: [ROUND + 'M12 7 7.8 11.4 9.2 12.7 11.1 10.7V17h1.8V10.7l1.9 2 1.4-1.3Z'] })
export const CornerDownRight = icon('corner-down-right', { line: ['M6 5v4.5a5 5 0 0 0 5 5h7', 'm14.5 10.5 2.8 2.8a1.7 1.7 0 0 1 0 2.4l-2.8 2.8'] })
export const Check = icon('check', { line: ['m5 12.5 4 4a1.4 1.4 0 0 0 2 0l8-9'] })
export const X = icon('x', { line: ['m6.5 6.5 11 11', 'm17.5 6.5-11 11'] })
export const Plus = icon('plus', { line: ['M12 5v14', 'M5 12h14'] })
export const Minus = icon('minus', { line: ['M5.5 12h13'] })
export const MoreVertical = icon('ellipsis-vertical', { solid: [dot(12, 5.5, 1.6), dot(12, 12, 1.6), dot(12, 18.5, 1.6)] })
export const MoreHorizontal = icon('ellipsis', { solid: [dot(5.5, 12, 1.6), dot(12, 12, 1.6), dot(18.5, 12, 1.6)] })
export const RefreshCw = icon('refresh-cw', { line: ['M19.5 12.5A7.5 7.5 0 1 1 17.6 7', 'M18.8 3.8v3a1.2 1.2 0 0 1-1.2 1.2h-3'] })
export const RotateCw = icon('rotate-cw', { line: ['M19.5 12.5A7.5 7.5 0 1 1 17.6 7', 'M18.8 3.8v3a1.2 1.2 0 0 1-1.2 1.2h-3'] })
export const Loader2 = icon('loader-circle', { line: ['M20.5 12A8.5 8.5 0 1 1 14.6 3.9'] })
export const ExternalLink = icon('external-link', { line: ['M10.5 5.5H8A4.5 4.5 0 0 0 3.5 10v6A4.5 4.5 0 0 0 8 20.5h6a4.5 4.5 0 0 0 4.5-4.5v-2.5', 'm11.5 12.5 8.5-8.5', 'M15 3.5h4a1.5 1.5 0 0 1 1.5 1.5v4'] })
export const Maximize2 = icon('maximize-2', { line: ['M14 4h4a2 2 0 0 1 2 2v4', 'm19.5 4.5-5.5 5.5', 'M10 20H6a2 2 0 0 1-2-2v-4', 'm4.5 19.5 5.5-5.5'] })
export const Minimize2 = icon('minimize-2', { line: ['M20 10h-4a2 2 0 0 1-2-2V4', 'M14.5 9.5 20 4', 'M4 14h4a2 2 0 0 1 2 2v4', 'M9.5 14.5 4 20'] })
export const FoldVertical = icon('fold-vertical', { line: ['M5 12h14', 'M12 2.5v5', 'm9 5.5 3 3 3-3', 'M12 21.5v-5', 'm9 18.5 3-3 3 3'] })
export const UnfoldVertical = icon('unfold-vertical', { line: ['M5 12h14', 'M12 8.5v-5', 'm9 5.5 3-3 3 3', 'M12 15.5v5', 'm9 18.5 3 3 3-3'] })

// Status
export const Circle = icon('circle', { line: [ROUND] })
export const CheckCircle2 = icon('circle-check', { solid: [ROUND + bar([[8, 12.4], [10.8, 15.1], [16, 9.3]])] })
export const XCircle = icon('circle-x', { solid: [ROUND + plus(12, 12, 4.8, true)] })
export const CirclePlus = icon('circle-plus', { solid: [ROUND + plus(12, 12, 4.8)] })
export const AlertCircle = icon('circle-alert', { solid: [ROUND + bar([[12, 7.7], [12, 12.5]]) + dot(12, 16.2, 1.2)] })
export const Info = icon('info', { solid: [ROUND + bar([[12, 11.5], [12, 16.3]]) + dot(12, 7.8, 1.2)] })
export const AlertTriangle = icon('triangle-alert', { solid: [TRIANGLE + bar([[12, 9], [12, 12.9]]) + dot(12, 16.3, 1.2)] })
export const Ban = icon('ban', { solid: [ROUND + bar([[7.6, 7.6], [16.4, 16.4]], 2.2)] })
export const Square = icon('square', { solid: [TILE] })
export const SquareOutline = icon('square-outline', { line: [TILE] })
export const Activity = icon('activity', { line: ['M3 12.5h2.6a2 2 0 0 0 1.9-1.4l1.7-5.3c.25-.8 1.3-.75 1.5.05l3 12.2c.2.8 1.25.85 1.55.05l1.6-4.3a2 2 0 0 1 1.9-1.3H21'] })
export const Gauge = icon('gauge', { solid: ['M4.9 18.5a9 9 0 1 1 14.2 0c-.5.7-1.3 1-2.1 1H7c-.8 0-1.6-.3-2.1-1Z' + bar([[11.6, 14.5], [15.3, 9.6]])] })
export const Radio = icon('radio', { solid: [dot(12, 12, 2.2)], line: ['M7.8 16.2a6 6 0 0 1 0-8.4', 'M16.2 7.8a6 6 0 0 1 0 8.4', 'M4.7 19.3a10.3 10.3 0 0 1 0-14.6', 'M19.3 4.7a10.3 10.3 0 0 1 0 14.6'] })
export const Bell = icon('bell', { solid: [BELL, CLAPPER] })
export const BellRing = icon('bell-ring', { solid: [BELL, CLAPPER], line: ['M3 7.5A7 7 0 0 1 5 4', 'M21 7.5A7 7 0 0 0 19 4'] })
export const Zap = icon('zap', { solid: ['M12.6 3.4 5.3 12.3c-.7.9-.1 2.2 1 2.2h4.2l-1 5.3c-.2 1 1.1 1.6 1.8.8l7.4-8.9c.7-.9.1-2.2-1-2.2h-4.2l.9-5.3c.200-1-1.1-1.6-1.8-.8Z'] })
export const Sparkles = icon('sparkles', { solid: ['M10.2 5.2c.3-.9 1.5-.9 1.8 0l1.1 3.3a3 3 0 0 0 1.9 1.9l3.3 1.1c.9.3.9 1.5 0 1.8L15 14.4a3 3 0 0 0-1.9 1.9L12 19.6c-.3.9-1.5.9-1.8 0l-1.1-3.3a3 3 0 0 0-1.9-1.9l-3.3-1.1c-.9-.3-.9-1.5 0-1.8l3.3-1.1a3 3 0 0 0 1.9-1.9l1.1-3.3Z'], line: ['M19 3.5v4', 'M17 5.5h4'] })
export const Star = icon('star', { solid: ['m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8Z'] })

// Folders and files
export const Folder = icon('folder', { solid: [FOLDER] })
export const FolderOpen = icon('folder-open', { solid: ['M7.3 11.5h12c1.3 0 2.2 1.2 1.9 2.5l-.9 3.2a3 3 0 0 1-2.9 2.3H6.2c-1.9 0-3.2-1.8-2.7-3.6l1-2.3a3 3 0 0 1 2.8-2.1Z', 'M3 12.5V8a3.5 3.5 0 0 1 3.5-3.5h2.2c.9 0 1.75.4 2.3 1.1l.7.8c.4.5 1 .7 1.6.7h2.2a3 3 0 0 1 2.9 2.5H7.3A4.9 4.9 0 0 0 3 12.5Z'] })
export const FolderPlus = icon('folder-plus', { solid: [FOLDER + plus(12, 13, 3.6)] })
export const FolderSymlink = icon('folder-symlink', { solid: [FOLDER + bar([[8.3, 13.3], [12, 13.3]]) + 'M12.7 9.9 3.7 3.4-3.7 3.4Z'] })
export const FolderTree = icon('folder-tree', { solid: BOXES, line: ['M4 3.5V14a3 3 0 0 0 3 3h4', 'M4 7h7'] })
export const File = icon('file', { solid: [PAGE] })
export const FileText = icon('file-text', { solid: [PAGE + bar([[8.5, 12], [14.3, 12]]) + bar([[8.5, 16], [12.3, 16]])] })
export const FileCode = icon('file-code', { solid: [PAGE + bar([[9.8, 10.9], [7.7, 13.4], [9.8, 15.9]], 1.7) + bar([[13.2, 10.9], [15.3, 13.4], [13.2, 15.9]], 1.7)] })
export const FileJson = icon('file-json', { solid: [PAGE + bar([[9.9, 10.3], [8.2, 10.3], [8.2, 16.3], [9.9, 16.3]], 1.7) + bar([[13.1, 10.3], [14.8, 10.3], [14.8, 16.3], [13.1, 16.3]], 1.7)] })
export const FileCog = icon('file-cog', { solid: [PAGE + dot(9.2, 11.5, 1.7) + bar([[13, 11.5], [15, 11.5]], 1.7) + bar([[8, 16], [10, 16]], 1.7) + dot(13.8, 16, 1.7)] })
export const FileImage = icon('file-image', { solid: [PAGE + 'M7 17.5 3.1-3.8 2.2 2.3 1.2-1.2 2.3 2.7Z' + dot(13.9, 10.9, 1.5)] })
export const Copy = icon('copy', { solid: ['M12 8.5h4.5a4 4 0 0 1 4 4v4a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4v-4a4 4 0 0 1 4-4Z', 'M7.5 3.5H12A4 4 0 0 1 15.8 6.8H12A5.7 5.7 0 0 0 6.3 12.5v3.3A4 4 0 0 1 3.5 12V7.5a4 4 0 0 1 4-4Z'] })
export const Save = icon('save', { solid: [TILE + 'M9 3.5h6v3.2a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1Z' + 'M8.5 20.5V15a1.5 1.5 0 0 1 1.5-1.5h4a1.5 1.5 0 0 1 1.5 1.5v5.5Z'] })
export const Trash2 = icon('trash-2', { solid: ['M9.5 3.5h5v1.7h-5Z', 'M5 6h14v1.8H5Z', 'M6.2 9.3h11.6l-.8 9a2.6 2.6 0 0 1-2.6 2.2H9.6A2.6 2.6 0 0 1 7 18.3Z'] })
export const Paperclip = icon('paperclip', { line: ['m19.5 11.5-7.7 7.7a4.95 4.95 0 0 1-7-7l8-8a3.3 3.3 0 0 1 4.7 4.7l-7.9 7.9a1.65 1.65 0 0 1-2.35-2.35L14.5 7.2'] })

// Editing and code
export const Pencil = icon('pencil', { solid: ['M13 7.1 16.9 11 9.2 18.7c-.4.4-.9.7-1.5.8l-2.7.5a.9.9 0 0 1-1-1l.5-2.7c.1-.6.4-1.1.8-1.5Z', 'M14.2 5.9l1.2-1.2a2.75 2.75 0 0 1 3.9 3.9l-1.2 1.2Z'] })
export const Edit2 = Pencil
export const Edit3 = Pencil
export const Code = icon('code', { line: ['m8 7-3.8 3.8a1.7 1.7 0 0 0 0 2.4L8 17', 'm16 7 3.8 3.8a1.7 1.7 0 0 1 0 2.4L16 17', 'm13.3 5.5-2.6 13'] })
export const Code2 = Code
export const Terminal = icon('terminal', { solid: [PROMPT] })
export const SquareTerminal = icon('square-terminal', { solid: [PROMPT] })
export const Diff = icon('diff', { solid: [TILE + plus(12, 9.5, 3.5) + bar([[9.5, 16.3], [14.5, 16.3]])] })
export const GitFork = icon('git-fork', { solid: [dot(7, 6, 2.5), dot(17, 6, 2.5), dot(12, 18, 2.5)], line: ['M7 8.5c0 4 5 2.5 5 7', 'M17 8.5c0 4-5 2.5-5 7'] })
export const GitBranch = icon('git-branch', { solid: [dot(7, 6, 2.5), dot(7, 18, 2.5), dot(17, 8, 2.5)], line: ['M7 8.5v7', 'M17 10.5c0 3-4 3-9.5 5'] })
export const GitCommit = icon('git-commit-horizontal', { solid: [dot(12, 12, 4)], line: ['M3 12h5', 'M16 12h5'] })
export const Type = icon('type', { line: ['M5 8V7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v1', 'M12 5v14', 'M9.5 19h5'] })
export const Languages = icon('languages', { line: ['M3.5 6h9', 'M8 3.5V6', 'M11 6c-.6 3.6-3.2 6.3-7 7.5', 'M5.5 9c1 2 2.8 3.6 5 4.5', 'm12.5 20.5 3.3-8.2c.300-.7 1.3-.7 1.6 0l3.1 8.2', 'M13.8 17.5h5.5'] })

// Panels and lists
export const PanelLeft = icon('panel-left', { solid: [WINDOW + PANEL_L] })
export const PanelRight = icon('panel-right', { solid: [WINDOW + PANEL_R] })
export const PanelRightClose = icon('panel-right-close', { solid: [WINDOW + PANEL_R + bar([[7.2, 9.3], [9.9, 12], [7.2, 14.7]], 1.7)] })
export const PanelRightOpen = icon('panel-right-open', { solid: [WINDOW + PANEL_R + bar([[9.9, 9.3], [7.2, 12], [9.9, 14.7]], 1.7)] })
export const FileList = icon('file-list', { line: ['M9.5 6h10', 'M9.5 12h10', 'M9.5 18h10', 'M4.5 6h.5', 'M4.5 12h.5', 'M4.5 18h.5'] })
export const ListCollapse = icon('list-collapse', { line: ['M11.5 6h8', 'M11.5 12h8', 'M11.5 18h8', 'm4.5 4 2 2-2 2', 'm4.5 16 2 2-2 2'] })
export const Sliders = icon('sliders-horizontal', { solid: [dot(9, 7.5, 3), dot(15, 16.5, 3)], line: ['M13 7.5h7.5', 'M3.5 16.5H11'] })
export const Settings = icon('settings', { solid: [GEAR + dot(12, 12, 3)] })

// Objects
export const Search = icon('search', { line: [LENS, 'm15.8 15.8 4.2 4.2'] })
export const ZoomIn = icon('zoom-in', { line: [LENS, 'm15.8 15.8 4.2 4.2', 'M10.5 8v5', 'M8 10.5h5'] })
export const ZoomOut = icon('zoom-out', { line: [LENS, 'm15.8 15.8 4.2 4.2', 'M8 10.5h5'] })
export const Globe = icon('globe', { solid: [ROUND + 'M12 3a4.7 9 0 1 0 0 18a4.7 9 0 0 0 0-18ZM12 3a3.2 9 0 1 0 0 18a3.2 9 0 0 0 0-18Z' + 'M3 11.25h4.3v1.5H3ZM8.8 11.25h6.4v1.5H8.8ZM16.7 11.25H21v1.5h-4.3Z'] })
export const Compass = icon('compass', { solid: [ROUND + 'M16 8 13.7 13.7 8 16 10.3 10.3Z'] })
export const Palette = icon('palette', { solid: ['M12 3a9 9 0 1 0 0 18c1.6 0 2.2-1.2 1.7-2.4-.6-1.5.4-2.9 2-2.9h2.1A3.2 3.2 0 0 0 21 12.5C21 7.2 17 3 12 3Z' + dot(7.6, 12.3, 1.4) + dot(10, 7.9, 1.4) + dot(15, 7.9, 1.4)] })
export const Cpu = icon('cpu', { solid: [TILE + 'M9.6 8.6h4.8a1 1 0 0 1 1 1v4.8a1 1 0 0 1-1 1H9.6a1 1 0 0 1-1-1V9.6a1 1 0 0 1 1-1Z'] })
export const Server = icon('server', { solid: ['M7 4h10a3 3 0 0 1 3 3v1a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Z' + dot(8, 7.5, 1.3), 'M7 13h10a3 3 0 0 1 3 3v1a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-1a3 3 0 0 1 3-3Z' + dot(8, 16.5, 1.3)] })
export const Bot = icon('bot', { solid: ['M8.5 8h7A4.5 4.5 0 0 1 20 12.5v3a4.5 4.5 0 0 1-4.5 4.5h-7A4.5 4.5 0 0 1 4 15.5v-3A4.5 4.5 0 0 1 8.5 8Z' + dot(9, 14, 1.5) + dot(15, 14, 1.5), 'M11.2 4.5h1.6V8h-1.6Z', dot(12, 3.9, 1.6)] })
export const Plug = icon('plug', { solid: ['M8 3h2v5H8Z', 'M14 3h2v5h-2Z', 'M6 9h12v3a6 6 0 0 1-5 5.9V21h-2v-3.1A6 6 0 0 1 6 12Z'] })
export const Puzzle = icon('puzzle', { solid: ['M9.5 6a2.5 2.5 0 0 1 5 0c0 .6.4 1 1 1H17a2 2 0 0 1 2 2v1.5c0 .6-.4 1-1 1a2.5 2.5 0 0 0 0 5c.6 0 1 .4 1 1V18a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 18V9a2 2 0 0 1 2-2h1.5c.6 0 1-.4 1-1Z'] })
export const Tag = icon('tag', { solid: ['M4 7a3 3 0 0 1 3-3h4.3c.9 0 1.7.35 2.35 1l6 6a3.3 3.3 0 0 1 0 4.7l-4 4a3.3 3.3 0 0 1-4.7 0l-6-6c-.6-.6-.95-1.45-.95-2.35V7Z' + dot(8.7, 8.7, 1.5)] })
export const MessageSquare = icon('message-square', { solid: ['M8 4h8a4.5 4.5 0 0 1 4.5 4.5v4A4.5 4.5 0 0 1 16 17h-3.5l-3.7 3.2c-.7.6-1.8.1-1.8-.8V17A4.5 4.5 0 0 1 3.5 12.5v-4A4.5 4.5 0 0 1 8 4Z'] })
export const Smartphone = icon('smartphone', { solid: ['M9 2.5h6a2.8 2.8 0 0 1 2.8 2.8v13.4a2.8 2.8 0 0 1-2.8 2.8H9a2.8 2.8 0 0 1-2.8-2.8V5.3A2.8 2.8 0 0 1 9 2.5Z' + 'M10.4 17.6h3.2v1.4h-3.2Z'] })
export const Eye = icon('eye', { solid: ['M12 5C7 5 3.3 8.3 2 12c1.3 3.7 5 7 10 7s8.7-3.3 10-7c-1.3-3.7-5-7-10-7Z' + dot(12, 12, 3.6) + dot(12, 12, 1.7)] })
export const Pin = icon('pin', { solid: ['M9 3.5h6c1 0 1.5 1 .9 1.8l-.7.9v4l2.3 2.6c.9 1 .2 2.7-1.2 2.7H7.7c-1.4 0-2.1-1.7-1.2-2.7l2.3-2.6v-4l-.7-.9C7.5 4.5 8 3.5 9 3.5Z', bar([[12, 15.5], [12, 20.5]], 1.6)] })
export const Play = icon('play', { solid: ['M7 6.2c0-1.8 1.9-2.9 3.4-2l9 5.8a2.4 2.4 0 0 1 0 4l-9 5.8c-1.5.9-3.4-.2-3.4-2V6.2Z'] })
export const Key = icon('key', { solid: ['M8.5 7a5 5 0 1 0 4.7 6.7H16v2.8h2.8v-2.8h2.7v-3.4h-8.3A5 5 0 0 0 8.5 7Zm0 3.3a1.7 1.7 0 1 1 0 3.4a1.7 1.7 0 0 1 0-3.4Z'] })
export const Lock = icon('lock', { solid: ['M8.5 10.5h7a3.5 3.5 0 0 1 3.5 3.5v3a3.5 3.5 0 0 1-3.5 3.5h-7A3.5 3.5 0 0 1 5 17v-3a3.5 3.5 0 0 1 3.5-3.5Z' + dot(12, 15.5, 1.5), 'M12 3.2A4.8 4.8 0 0 0 7.2 8v3h1.9V8a2.9 2.9 0 0 1 5.8 0v3h1.9V8A4.8 4.8 0 0 0 12 3.2Z'] })
export const ShieldCheck = icon('shield-check', { solid: [SHIELD + bar([[8.5, 12], [11.1, 14.5], [15.5, 9.6]])] })
export const ShieldAlert = icon('shield-alert', { solid: [SHIELD + bar([[12, 8], [12, 12]]) + dot(12, 15.6, 1.2)] })
export const ShieldX = icon('shield-x', { solid: [SHIELD + plus(12, 11.8, 4.2, true)] })
export const Share2 = icon('share-2', { solid: [dot(6.5, 12, 2.8), dot(17, 6.5, 2.8), dot(17, 17.5, 2.8)], line: ['m8.8 10.8 6-3.2', 'm8.8 13.2 6 3.2'] })
export const DownloadCloud = icon('cloud-download', { solid: [CLOUD + 'M11.1 9.5h1.8v3.6h1.9L12 16.3 9.2 13.1h1.9Z'] })
export const CloudOff = icon('cloud-off', { solid: [CLOUD + plus(12, 13.3, 3.6, true)] })
export const Sun = icon('sun', { solid: [dot(12, 12, 4), ...[0, 1, 2, 3, 4, 5, 6, 7].map(i => {
  const [x, y] = [Math.cos(i * Math.PI / 4), Math.sin(i * Math.PI / 4)]
  return bar([[12 + 7 * x, 12 + 7 * y], [12 + 8.9 * x, 12 + 8.9 * y]], 1.7)
})] })
export const Moon = icon('moon', { solid: ['M20 14.3A8.3 8.3 0 0 1 9.7 4c.3-.9-.5-1.7-1.3-1.3a9.5 9.5 0 1 0 12.9 12.9c.4-.8-.4-1.6-1.3-1.3Z'] })
