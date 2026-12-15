#!/usr/bin/env node
// Checks the renderer i18n dictionary against the source:
//   1. every `t('…')` literal used in src/renderer/src exists in a vi fragment
//      (or is listed in scripts/i18n-ignore.txt as intentionally untranslated),
//   2. no fragment has an empty value, a padded key or a mismatched {placeholder},
//   3. the same key never carries two different translations across fragments.
//
// English is the source language, so a missing key silently renders English —
// this script is what keeps a forgotten translation from shipping unnoticed.
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = process.cwd()
const DICT_DIR = path.join(ROOT, 'src/renderer/src/i18n/vi')
const SOURCE_DIR = path.join(ROOT, 'src/renderer/src')
const IGNORE_FILE = path.join(ROOT, 'scripts/i18n-ignore.txt')

const fragments = readdirSync(DICT_DIR)
  .filter(name => name.endsWith('.ts') && name !== 'index.ts')
  .sort()

// The fragments are plain object literals; strip the TS annotation and the
// default export so Node can import them as ESM without a build step.
const tmp = mkdtempSync(path.join(tmpdir(), 'meow-i18n-'))
const seen = new Map()
const problems = []

for (const file of fragments) {
  const name = path.basename(file, '.ts')
  const source = readFileSync(path.join(DICT_DIR, file), 'utf8')
    .replace(/const \w+: Record<string, string> = \{/, 'const dict = {')
    .replace(/export default \w+/, 'export default dict')
  const compiled = path.join(tmp, `${name}.mjs`)
  writeFileSync(compiled, source)
  const dict = (await import(pathToFileURL(compiled).href)).default
  for (const [key, value] of Object.entries(dict)) {
    if (typeof value !== 'string' || value.trim() === '') problems.push(`${name}: empty translation for "${key}"`)
    if (key !== key.trim()) problems.push(`${name}: padded key "${key}"`)
    const keyParams = [...key.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',')
    const valueParams = [...value.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',')
    if (keyParams !== valueParams) problems.push(`${name}: placeholder mismatch for "${key}"`)
    const previous = seen.get(key)
    if (previous && previous.value !== value) {
      problems.push(`"${key}" differs between ${previous.fragment} and ${name}`)
    } else if (!previous) {
      seen.set(key, { fragment: name, value })
    }
  }
}
rmSync(tmp, { recursive: true, force: true })

function walk(dir) {
  const out = []
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else if (/\.tsx?$/.test(entry)) out.push(full)
  }
  return out
}

const ignore = new Set(
  readFileSync(IGNORE_FILE, 'utf8')
    .split('\n')
    .map(line => line.trim())
    .filter(line => line !== '' && !line.startsWith('#'))
)

const missing = new Map()
for (const file of walk(SOURCE_DIR)) {
  if (file.includes(`${path.sep}i18n${path.sep}`)) continue
  const source = readFileSync(file, 'utf8')
  for (const match of source.matchAll(/\bt\(\s*'((?:[^'\\]|\\.)*)'/g)) {
    const key = match[1].replace(/\\(['"\\])/g, '$1')
    if (seen.has(key) || ignore.has(key)) continue
    const where = path.relative(ROOT, file)
    if (!missing.has(key)) missing.set(key, new Set())
    missing.get(key).add(where)
  }
}

for (const [key, where] of missing) {
  problems.push(`missing translation: "${key}" (${[...where].join(', ')})`)
}

if (problems.length > 0) {
  console.error(`i18n check failed — ${problems.length} problem(s):`)
  for (const problem of problems) console.error(`  ${problem}`)
  console.error(`\nAdd the translation to src/renderer/src/i18n/vi/<surface>.ts, or list an intentionally`)
  console.error('untranslated string (brand or technical term) in scripts/i18n-ignore.txt.')
  process.exit(1)
}

console.log(`i18n check passed — ${seen.size} keys, ${missing.size} missing.`)
