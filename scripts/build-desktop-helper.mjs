// Build the computer use helper with the C# compiler that ships in Windows.
// Does nothing on other systems. Output: out/desktop-helper/win32-x64/.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'win32') process.exit(0)

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const sourceDir = path.join(rootDir, 'sidecars', 'meow-desktop', 'windows')
const outDir = path.join(rootDir, 'out', 'desktop-helper', 'win32-x64')
const outFile = path.join(outDir, 'meow-desktop.exe')
const newFile = path.join(outDir, 'meow-desktop.new')
const framework = path.join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319')
const compiler = path.join(framework, 'csc.exe')

if (!existsSync(compiler)) {
  console.error(`[build-desktop-helper] ${compiler} not found; .NET Framework 4.8 is part of Windows 10 and 11.`)
  process.exit(1)
}

mkdirSync(outDir, { recursive: true })
const interop = path.join(outDir, 'Interop.UIAutomationClient.dll')
if (!existsSync(interop)) {
  execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(rootDir, 'scripts', 'uia-interop.ps1'), '-OutFile', interop], { stdio: 'inherit' })
}
const sources = readdirSync(sourceDir).filter(name => name.endsWith('.cs')).map(name => path.join(sourceDir, name))

console.log(`[build-desktop-helper] ${path.relative(rootDir, outFile)}`)
execFileSync(compiler, [
  '/nologo', '/codepage:65001', '/target:winexe', '/platform:x64', '/optimize+', '/warnaserror+',
  `/out:${newFile}`,
  ...['System.Web.Extensions.dll', 'Microsoft.CSharp.dll'].map(file => `/reference:${file}`),
  `/link:${interop}`,
  ...sources
], { stdio: 'inherit' })

// A running Meow holds the old file open. It cannot be overwritten then, but it
// can be moved aside and is removed by a later build.
for (const name of readdirSync(outDir).filter(name => name.endsWith('.old'))) {
  try {
    rmSync(path.join(outDir, name))
  } catch { /* still running */ }
}
try {
  rmSync(outFile, { force: true })
} catch {
  renameSync(outFile, path.join(outDir, `${Date.now()}.old`))
}
renameSync(newFile, outFile)
