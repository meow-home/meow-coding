import { createLucideIcon, type IconNode, type LucideIcon } from 'lucide-react'

export type { LucideIcon }

/**
 * Meow's own icon set. One grid (24), one line weight (`.lucide` in styles.css), wide
 * corner radii, and a soft tint inside closed bodies so an icon reads as a small
 * object at 12-16px. Every component imports icons from here, never from
 * `lucide-react`; that package only provides the component factory (size, color,
 * `lucide lucide-<name>` classes).
 */
const TINT = { fill: 'currentColor', fillOpacity: '0.18' }

/** `body` paths get the tint, `line` paths are strokes only, `dots` are solid points. */
function icon(name: string, parts: { body?: string[]; line?: string[]; dots?: [number, number, number?][] }): LucideIcon {
  const node: IconNode = [
    ...(parts.body ?? []).map((d, i): IconNode[number] => ['path', { d, ...TINT, key: `b${i}` }]),
    ...(parts.line ?? []).map((d, i): IconNode[number] => ['path', { d, key: `l${i}` }]),
    ...(parts.dots ?? []).map(([cx, cy, r = 1.7], i): IconNode[number] => [
      'circle', { cx: String(cx), cy: String(cy), r: String(r), fill: 'currentColor', stroke: 'none', key: `d${i}` }
    ])
  ]
  return createLucideIcon(name, node)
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
const CLOUD = 'M7.5 18.5a4.5 4.5 0 0 1-.6-8.96 5.5 5.5 0 0 1 10.6 1.06A4 4 0 0 1 17 18.5'

// Arrows and marks
export const ChevronRight = icon('chevron-right', { line: ['m9.5 6.5 4.3 4.3a1.7 1.7 0 0 1 0 2.4L9.5 17.5'] })
export const ChevronLeft = icon('chevron-left', { line: ['m14.5 6.5-4.3 4.3a1.7 1.7 0 0 0 0 2.4l4.3 4.3'] })
export const ChevronDown = icon('chevron-down', { line: ['m6.5 9.5 4.3 4.3a1.7 1.7 0 0 0 2.4 0l4.3-4.3'] })
export const ChevronUp = icon('chevron-up', { line: ['m6.5 14.5 4.3-4.3a1.7 1.7 0 0 1 2.4 0l4.3 4.3'] })
export const ChevronsLeftRight = icon('chevrons-left-right', { line: ['m9 7-3.8 3.8a1.7 1.7 0 0 0 0 2.4L9 17', 'm15 7 3.8 3.8a1.7 1.7 0 0 1 0 2.4L15 17'] })
export const ArrowRight = icon('arrow-right', { line: ['M4.5 12h14', 'm13 6 4.8 4.8a1.7 1.7 0 0 1 0 2.4L13 18'] })
export const ArrowLeft = icon('arrow-left', { line: ['M19.5 12h-14', 'm11 6-4.8 4.8a1.7 1.7 0 0 0 0 2.4L11 18'] })
export const ArrowUpCircle = icon('circle-arrow-up', { body: [ROUND], line: ['M12 16V8.5', 'm8.5 11.5 2.5-2.5a1.4 1.4 0 0 1 2 0l2.5 2.5'] })
export const CornerDownRight = icon('corner-down-right', { line: ['M6 5v4.5a5 5 0 0 0 5 5h7', 'm14.5 10.5 2.8 2.8a1.7 1.7 0 0 1 0 2.4l-2.8 2.8'] })
export const Check = icon('check', { line: ['m5 12.5 4 4a1.4 1.4 0 0 0 2 0l8-9'] })
export const X = icon('x', { line: ['m6.5 6.5 11 11', 'm17.5 6.5-11 11'] })
export const Plus = icon('plus', { line: ['M12 5v14', 'M5 12h14'] })
export const Minus = icon('minus', { line: ['M5.5 12h13'] })
export const MoreVertical = icon('ellipsis-vertical', { dots: [[12, 5.5], [12, 12], [12, 18.5]] })
export const MoreHorizontal = icon('ellipsis', { dots: [[5.5, 12], [12, 12], [18.5, 12]] })
export const RefreshCw = icon('refresh-cw', { line: ['M19.5 12.5A7.5 7.5 0 1 1 17.6 7', 'M18.8 3.8v3a1.2 1.2 0 0 1-1.2 1.2h-3'] })
export const RotateCw = icon('rotate-cw', { line: ['M19.5 12.5A7.5 7.5 0 1 1 17.6 7', 'M18.8 3.8v3a1.2 1.2 0 0 1-1.2 1.2h-3'] })
export const Loader2 = icon('loader-circle', { line: ['M20.5 12A8.5 8.5 0 1 1 14.6 3.9'] })
export const ExternalLink = icon('external-link', { body: ['M10.5 5.5H8A4.5 4.5 0 0 0 3.5 10v6A4.5 4.5 0 0 0 8 20.5h6a4.5 4.5 0 0 0 4.5-4.5v-2.5'], line: ['m11.5 12.5 8.5-8.5', 'M15 3.5h4a1.5 1.5 0 0 1 1.5 1.5v4'] })
export const Maximize2 = icon('maximize-2', { line: ['M14 4h4a2 2 0 0 1 2 2v4', 'm19.5 4.5-5.5 5.5', 'M10 20H6a2 2 0 0 1-2-2v-4', 'm4.5 19.5 5.5-5.5'] })
export const Minimize2 = icon('minimize-2', { line: ['M20 10h-4a2 2 0 0 1-2-2V4', 'M14.5 9.5 20 4', 'M4 14h4a2 2 0 0 1 2 2v4', 'M9.5 14.5 4 20'] })
export const FoldVertical = icon('fold-vertical', { line: ['M5 12h14', 'M12 2.5v5', 'm9 5.5 3 3 3-3', 'M12 21.5v-5', 'm9 18.5 3-3 3 3'] })
export const UnfoldVertical = icon('unfold-vertical', { line: ['M5 12h14', 'M12 8.5v-5', 'm9 5.5 3-3 3 3', 'M12 15.5v5', 'm9 18.5 3 3 3-3'] })

// Status
export const Circle = icon('circle', { body: [ROUND] })
export const CheckCircle2 = icon('circle-check', { body: [ROUND], line: ['m8 12.3 2.3 2.3a1.2 1.2 0 0 0 1.7 0l4-4.6'] })
export const XCircle = icon('circle-x', { body: [ROUND], line: ['m9 9 6 6', 'm15 9-6 6'] })
export const CirclePlus = icon('circle-plus', { body: [ROUND], line: ['M12 8v8', 'M8 12h8'] })
export const AlertCircle = icon('circle-alert', { body: [ROUND], line: ['M12 7.5v5'], dots: [[12, 16.3, 1.5]] })
export const Info = icon('info', { body: [ROUND], line: ['M12 11.5v5'], dots: [[12, 7.8, 1.5]] })
export const AlertTriangle = icon('triangle-alert', { body: [TRIANGLE], line: ['M12 9v4'], dots: [[12, 16.3, 1.5]] })
export const Ban = icon('ban', { body: [ROUND], line: ['m6 6 12 12'] })
export const Square = icon('square', { body: [TILE] })
export const Activity = icon('activity', { line: ['M3 12.5h2.6a2 2 0 0 0 1.9-1.4l1.7-5.3c.25-.8 1.3-.75 1.5.05l3 12.2c.2.8 1.25.85 1.55.05l1.6-4.3a2 2 0 0 1 1.9-1.3H21'] })
export const Gauge = icon('gauge', { body: ['M4.9 18.5a9 9 0 1 1 14.2 0c-.5.7-1.3 1-2.1 1H7c-.8 0-1.6-.3-2.1-1Z'], line: ['m12 14 3.5-4.5'] })
export const Radio = icon('radio', { line: ['M7.8 16.2a6 6 0 0 1 0-8.4', 'M16.2 7.8a6 6 0 0 1 0 8.4', 'M4.7 19.3a10.3 10.3 0 0 1 0-14.6', 'M19.3 4.7a10.3 10.3 0 0 1 0 14.6'], dots: [[12, 12, 2.2]] })
export const Bell = icon('bell', { body: [BELL], line: ['M10 20.5h4'] })
export const BellRing = icon('bell-ring', { body: [BELL], line: ['M10 20.5h4', 'M3 7.5A7 7 0 0 1 5 4', 'M21 7.5A7 7 0 0 0 19 4'] })
export const Zap = icon('zap', { body: ['M12.6 3.4 5.3 12.3c-.7.9-.1 2.2 1 2.2h4.2l-1 5.3c-.2 1 1.1 1.6 1.8.8l7.4-8.9c.7-.9.1-2.2-1-2.2h-4.2l.9-5.3c.200-1-1.1-1.6-1.8-.8Z'] })
export const Sparkles = icon('sparkles', { body: ['M10.2 5.2c.3-.9 1.5-.9 1.8 0l1.1 3.3a3 3 0 0 0 1.9 1.9l3.3 1.1c.9.3.9 1.5 0 1.8L15 14.4a3 3 0 0 0-1.9 1.9L12 19.6c-.3.9-1.5.9-1.8 0l-1.1-3.3a3 3 0 0 0-1.9-1.9l-3.3-1.1c-.9-.3-.9-1.5 0-1.8l3.3-1.1a3 3 0 0 0 1.9-1.9l1.1-3.3Z'], line: ['M19 3.5v4', 'M17 5.5h4'] })
export const Star = icon('star', { body: ['M10.9 4.2a1.25 1.25 0 0 1 2.2 0l1.8 3.6c.2.4.5.6.9.7l4 .6c1 .150 1.4 1.35.7 2.1l-2.9 2.8c-.3.3-.4.7-.35 1.1l.7 4c.150 1-.9 1.75-1.8 1.3l-3.6-1.9a1.2 1.2 0 0 0-1.1 0l-3.6 1.9c-.9.45-1.95-.3-1.8-1.3l.7-4c.05-.4-.05-.8-.35-1.1l-2.9-2.8c-.7-.75-.3-1.95.7-2.1l4-.6c.4-.1.7-.3.9-.7l1.8-3.6Z'] })

// Folders and files
export const Folder = icon('folder', { body: [FOLDER] })
export const FolderOpen = icon('folder-open', { body: ['M7.3 11.5h12c1.3 0 2.2 1.2 1.9 2.5l-.9 3.2a3 3 0 0 1-2.9 2.3H6.2c-1.9 0-3.2-1.8-2.7-3.6l1-2.3a3 3 0 0 1 2.8-2.1Z'], line: ['M3.3 15.5V8a3.5 3.5 0 0 1 3.5-3.5h1.9c.9 0 1.75.4 2.3 1.1l.7.8c.4.5 1 .7 1.6.7h2.2a3 3 0 0 1 3 3v1.4'] })
export const FolderPlus = icon('folder-plus', { body: [FOLDER], line: ['M12 10.5v5', 'M9.5 13h5'] })
export const FolderSymlink = icon('folder-symlink', { body: [FOLDER], line: ['M8 13.3h7', 'm12.8 10.8 2.5 2.5-2.5 2.5'] })
export const FolderTree = icon('folder-tree', { body: ['M13.5 4h5A2.5 2.5 0 0 1 21 6.5v1A2.5 2.5 0 0 1 18.5 10h-5A2.5 2.5 0 0 1 11 7.5v-1A2.5 2.5 0 0 1 13.5 4Z', 'M13.5 14h5a2.5 2.5 0 0 1 2.5 2.5v1a2.5 2.5 0 0 1-2.5 2.5h-5a2.5 2.5 0 0 1-2.5-2.5v-1a2.5 2.5 0 0 1 2.5-2.5Z'], line: ['M4 3.5V14a3 3 0 0 0 3 3h4', 'M4 7h7'] })
export const File = icon('file', { body: [PAGE] })
export const FileText = icon('file-text', { body: [PAGE], line: ['M8.5 12h6', 'M8.5 16h4'] })
export const FileCode = icon('file-code', { body: [PAGE], line: ['m10 11-2 2.3 2 2.3', 'm13.7 11 2 2.3-2 2.3'] })
export const FileJson = icon('file-json', { body: [PAGE], line: ['M10 10.5c-1.5 0-.5 2.8-2 2.8 1.5 0 .5 2.8 2 2.8', 'M13.7 10.5c1.5 0 .5 2.8 2 2.8-1.5 0-.5 2.8-2 2.8'] })
export const FileCog = icon('file-cog', { body: [PAGE], line: ['M8 11.5h7.5', 'M8 15.8h7.5'], dots: [[13.3, 11.5, 2], [10.2, 15.8, 2]] })
export const FileImage = icon('file-image', { body: [PAGE], line: ['m6.5 17.5 3-3.2a1.4 1.4 0 0 1 2 0l3.5 3.7'], dots: [[14, 11.5, 1.6]] })
export const Copy = icon('copy', { body: ['M12 8.5h4.5a4 4 0 0 1 4 4v4a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4v-4a4 4 0 0 1 4-4Z'], line: ['M4.7 15A3.7 3.7 0 0 1 3.5 12.2V7.5a4 4 0 0 1 4-4h4.7A3.7 3.7 0 0 1 15 4.7'] })
export const Save = icon('save', { body: [TILE], line: ['M8.5 4v3a1.5 1.5 0 0 0 1.5 1.5h4A1.5 1.5 0 0 0 15.5 7V4', 'M8.5 20v-3.5a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2V20'] })
export const Trash2 = icon('trash-2', { body: ['M6 7.5h12l-.7 9.7a3.6 3.6 0 0 1-3.6 3.3h-3.4a3.6 3.6 0 0 1-3.6-3.3L6 7.5Z'], line: ['M4 7.5h16', 'M9 7.5V6a2.5 2.5 0 0 1 2.5-2.5h1A2.5 2.5 0 0 1 15 6v1.5'] })
export const Paperclip = icon('paperclip', { line: ['m19.5 11.5-7.7 7.7a4.95 4.95 0 0 1-7-7l8-8a3.3 3.3 0 0 1 4.7 4.7l-7.9 7.9a1.65 1.65 0 0 1-2.35-2.35L14.5 7.2'] })

// Editing and code
export const Pencil = icon('pencil', { body: ['M15.4 4.7a2.75 2.75 0 0 1 3.9 3.9L9.2 18.7c-.4.4-.9.7-1.5.8l-2.7.5a.9.9 0 0 1-1-1l.5-2.7c.1-.6.4-1.1.8-1.5L15.4 4.7Z'], line: ['m13.5 6.8 3.7 3.7'] })
export const Edit2 = Pencil
export const Edit3 = Pencil
export const Code = icon('code', { line: ['m8 7-3.8 3.8a1.7 1.7 0 0 0 0 2.4L8 17', 'm16 7 3.8 3.8a1.7 1.7 0 0 1 0 2.4L16 17', 'm13.3 5.5-2.6 13'] })
export const Code2 = Code
export const Terminal = icon('terminal', { line: ['m5 7 3.8 3.8a1.7 1.7 0 0 1 0 2.4L5 17', 'M12.5 17.5H19'] })
export const SquareTerminal = icon('square-terminal', { line: ['m5 7.5 3.6 3.6a1.3 1.3 0 0 1 0 1.8L5 16.5', 'M12.5 16.5h6.5'] })
export const Diff = icon('diff', { body: [TILE], line: ['M12 7v5', 'M9.5 9.5h5', 'M9.5 16h5'] })
export const GitBranch = icon('git-branch', { body: ['M7 3.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5Z', 'M7 15.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5Z', 'M17 4.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5Z'], line: ['M7 8.5v7', 'M17 9.5v.5a3.5 3.5 0 0 1-3.5 3.5h-3A3.5 3.5 0 0 0 7 15.5'] })
export const GitCommit = icon('git-commit-horizontal', { body: ['M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8Z'], line: ['M3 12h5', 'M16 12h5'] })
export const Type = icon('type', { line: ['M5 8V7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v1', 'M12 5v14', 'M9.5 19h5'] })
export const Languages = icon('languages', { line: ['M3.5 6h9', 'M8 3.5V6', 'M11 6c-.6 3.6-3.2 6.3-7 7.5', 'M5.5 9c1 2 2.8 3.6 5 4.5', 'm12.5 20.5 3.3-8.2c.300-.7 1.3-.7 1.6 0l3.1 8.2', 'M13.8 17.5h5.5'] })

// Panels and lists
export const PanelLeft = icon('panel-left', { line: [WINDOW], body: ['M7.5 4H9.5v16h-2A4.5 4.5 0 0 1 3 15.5v-7A4.5 4.5 0 0 1 7.5 4Z'] })
export const PanelRight = icon('panel-right', { line: [WINDOW], body: ['M16.5 4h-2v16h2a4.5 4.5 0 0 0 4.5-4.5v-7A4.5 4.5 0 0 0 16.5 4Z'] })
export const PanelRightClose = icon('panel-right-close', { line: [WINDOW, 'm7.5 9.5 1.8 1.8a1 1 0 0 1 0 1.4l-1.8 1.8'], body: ['M16.5 4h-2v16h2a4.5 4.5 0 0 0 4.5-4.5v-7A4.5 4.5 0 0 0 16.5 4Z'] })
export const PanelRightOpen = icon('panel-right-open', { line: [WINDOW, 'm9.5 9.5-1.8 1.8a1 1 0 0 0 0 1.4l1.8 1.8'], body: ['M16.5 4h-2v16h2a4.5 4.5 0 0 0 4.5-4.5v-7A4.5 4.5 0 0 0 16.5 4Z'] })
export const FileList = icon('file-list', { line: ['M9.5 6h10', 'M9.5 12h10', 'M9.5 18h10', 'M4.5 6h.5', 'M4.5 12h.5', 'M4.5 18h.5'] })
export const ListCollapse = icon('list-collapse', { line: ['M11.5 6h8', 'M11.5 12h8', 'M11.5 18h8', 'm4.5 4 2 2-2 2', 'm4.5 16 2 2-2 2'] })
export const Sliders = icon('sliders-horizontal', { body: ['M9 5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5Z', 'M15 14a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5Z'], line: ['M3.5 7.5h3', 'M11.5 7.5h9', 'M3.5 16.5h9', 'M17.5 16.5h3'] })
export const Settings = icon('settings', { body: ['M10.3 4.6c.4-1.5 3-1.5 3.4 0 .3 1 1.4 1.45 2.3.95 1.35-.8 3.2 1.05 2.4 2.4-.5.9-.05 2 .95 2.3 1.5.4 1.5 3.1 0 3.5-1 .3-1.45 1.4-.95 2.3.8 1.35-1.05 3.2-2.4 2.4-.9-.5-2-.05-2.3.95-.4 1.5-3 1.5-3.4 0-.3-1-1.4-1.45-2.3-.95-1.35.8-3.2-1.05-2.4-2.4.5-.9.05-2-.95-2.3-1.5-.4-1.5-3.1 0-3.5 1-.3 1.45-1.4.95-2.3-.8-1.35 1.05-3.2 2.4-2.4.9.5 2 .050 2.3-.95Z'], line: ['M12 9.3a2.7 2.7 0 1 0 0 5.4a2.7 2.7 0 0 0 0-5.4Z'] })

// Objects
export const Search = icon('search', { body: [LENS], line: ['m15.8 15.8 4.2 4.2'] })
export const ZoomIn = icon('zoom-in', { body: [LENS], line: ['m15.8 15.8 4.2 4.2', 'M10.5 8v5', 'M8 10.5h5'] })
export const ZoomOut = icon('zoom-out', { body: [LENS], line: ['m15.8 15.8 4.2 4.2', 'M8 10.5h5'] })
export const Globe = icon('globe', { body: [ROUND], line: ['M3.5 12h17', 'M12 3c5 5 5 13 0 18', 'M12 3c-5 5-5 13 0 18'] })
export const Compass = icon('compass', { body: [ROUND], line: ['m15.8 8.2-1.7 4.8c-.2.5-.6.9-1.1 1.1l-4.8 1.7 1.7-4.8c.2-.5.6-.9 1.1-1.1l4.8-1.7Z'] })
export const Palette = icon('palette', { body: ['M12 3a9 9 0 1 0 0 18c1.6 0 2.2-1.2 1.7-2.4-.6-1.5.4-2.9 2-2.9h2.1A3.2 3.2 0 0 0 21 12.5C21 7.2 17 3 12 3Z'], dots: [[7.6, 12.3, 1.5], [10, 8, 1.5], [14.8, 8, 1.5]] })
export const Cpu = icon('cpu', { body: ['M9.5 6.5h5a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3h-5a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3Z'], line: ['M9.5 3v3', 'M14.5 3v3', 'M9.5 18v3', 'M14.5 18v3', 'M3 9.5h3', 'M3 14.5h3', 'M18 9.5h3', 'M18 14.5h3'] })
export const Server = icon('server', { body: ['M7 4h10a3 3 0 0 1 3 3v1a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Z', 'M7 13h10a3 3 0 0 1 3 3v1a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-1a3 3 0 0 1 3-3Z'], dots: [[8, 7.5, 1.4], [8, 16.5, 1.4]] })
export const Bot = icon('bot', { body: ['M8.5 8h7A4.5 4.5 0 0 1 20 12.5v3a4.5 4.5 0 0 1-4.5 4.5h-7A4.5 4.5 0 0 1 4 15.5v-3A4.5 4.5 0 0 1 8.5 8Z'], line: ['M12 8V4.5'], dots: [[9, 14, 1.6], [15, 14, 1.6], [12, 3.7, 1.6]] })
export const Plug = icon('plug', { body: ['M6 8.5h12v3a6 6 0 0 1-12 0v-3Z'], line: ['M9 3.5v5', 'M15 3.5v5', 'M12 17.5V21'] })
export const Puzzle = icon('puzzle', { body: ['M9.5 6a2.5 2.5 0 0 1 5 0c0 .6.4 1 1 1H17a2 2 0 0 1 2 2v1.5c0 .6-.4 1-1 1a2.5 2.5 0 0 0 0 5c.6 0 1 .4 1 1V18a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 18V9a2 2 0 0 1 2-2h1.5c.6 0 1-.4 1-1Z'] })
export const Tag = icon('tag', { body: ['M4 7a3 3 0 0 1 3-3h4.3c.9 0 1.7.350 2.35 1l6 6a3.3 3.3 0 0 1 0 4.7l-4 4a3.3 3.3 0 0 1-4.7 0l-6-6c-.6-.6-.95-1.45-.95-2.35V7Z'], dots: [[8.7, 8.7, 1.6]] })
export const MessageSquare = icon('message-square', { body: ['M8 4h8a4.5 4.5 0 0 1 4.5 4.5v4A4.5 4.5 0 0 1 16 17h-3.5l-3.7 3.2c-.7.6-1.8.1-1.8-.8V17A4.5 4.5 0 0 1 3.5 12.5v-4A4.5 4.5 0 0 1 8 4Z'] })
export const Eye = icon('eye', { body: ['M3.2 13.2a2.4 2.4 0 0 1 0-2.4C5 7.6 8.2 5.5 12 5.5s7 2.1 8.8 5.3c.4.75.4 1.65 0 2.4-1.8 3.2-5 5.3-8.8 5.3s-7-2.1-8.8-5.3Z'], line: ['M12 9.3a2.7 2.7 0 1 0 0 5.4a2.7 2.7 0 0 0 0-5.4Z'] })
export const Pin = icon('pin', { body: ['M9 3.5h6c1 0 1.5 1 .9 1.8l-.7.9v4l2.3 2.6c.9 1 .2 2.7-1.2 2.7H7.7c-1.4 0-2.1-1.7-1.2-2.7l2.3-2.6v-4l-.7-.9C7.5 4.5 8 3.5 9 3.5Z'], line: ['M12 15.5v5'] })
export const Play = icon('play', { body: ['M7 6.2c0-1.8 1.9-2.9 3.4-2l9 5.8a2.4 2.4 0 0 1 0 4l-9 5.8c-1.5.9-3.4-.2-3.4-2V6.2Z'] })
export const Key = icon('key', { body: ['M8 11.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 0 0 0-9Z'], line: ['m11.3 12.7 8.7-8.7', 'm16 8 2.5 2.5'] })
export const Lock = icon('lock', { body: ['M8.5 10.5h7a3.5 3.5 0 0 1 3.5 3.5v3a3.5 3.5 0 0 1-3.5 3.5h-7A3.5 3.5 0 0 1 5 17v-3a3.5 3.5 0 0 1 3.5-3.5Z'], line: ['M8 10.5V8a4 4 0 0 1 8 0v2.5'] })
export const ShieldCheck = icon('shield-check', { body: [SHIELD], line: ['m8.7 12 2 2a1.2 1.2 0 0 0 1.7 0l3-3.5'] })
export const ShieldAlert = icon('shield-alert', { body: [SHIELD], line: ['M12 8v4'], dots: [[12, 15.5, 1.5]] })
export const ShieldX = icon('shield-x', { body: [SHIELD], line: ['m9.7 9.5 4.6 4.6', 'm14.3 9.5-4.6 4.6'] })
export const Share2 = icon('share-2', { body: ['M17 3.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5Z', 'M6 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5Z', 'M17 15.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5Z'], line: ['m8.3 10.8 6.4-3.5', 'm8.3 13.2 6.4 3.5'] })
export const DownloadCloud = icon('cloud-download', { line: [CLOUD, 'M12 12v7.5', 'm9.2 17 1.8 1.9a1.4 1.4 0 0 0 2 0l1.8-1.9'] })
export const CloudOff = icon('cloud-off', { line: [CLOUD, 'M7.5 18.5H17', 'm4 4 16 16'] })
export const Sun = icon('sun', { body: ['M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8Z'], line: ['M12 2.5v1.5', 'M12 20v1.5', 'M2.5 12H4', 'M20 12h1.5', 'm5.3 5.3 1 1', 'm17.7 17.7 1 1', 'm5.3 18.7 1-1', 'm17.7 6.3 1-1'] })
export const Moon = icon('moon', { body: ['M20 14.3A8.3 8.3 0 0 1 9.7 4c.3-.9-.5-1.7-1.3-1.3a9.5 9.5 0 1 0 12.9 12.9c.4-.8-.4-1.6-1.3-1.3Z'] })
