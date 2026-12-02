// Stable project colors for the shell (wallpaper glow, room dots, session
// avatars). A project path always maps to the same color, on every platform.

export const PROJECT_COLORS = [
  '#8B5CF6',
  '#0EA5E9',
  '#10B981',
  '#F59E0B',
  '#F43F5E',
  '#06B6D4'
] as const

export type ProjectColor = (typeof PROJECT_COLORS)[number]

// Windows paths are case-insensitive and may arrive with either separator, so
// the same folder must hash the same regardless of how it was typed.
export function normalizeProjectPath(path: string): string {
  let normalized = path.replace(/\\/g, '/')
  if (/^[a-zA-Z]:/.test(normalized)) {
    normalized = normalized[0].toLowerCase() + normalized.slice(1)
  }
  return normalized.replace(/\/+$/, '')
}

// FNV-1a, 32 bit: stable across runs and platforms.
function hashPath(value: string): number {
  let hash = 2166136261
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

export function projectColor(path: string): ProjectColor {
  return PROJECT_COLORS[hashPath(normalizeProjectPath(path)) % PROJECT_COLORS.length]
}
