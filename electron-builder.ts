import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { AfterPackContext, Configuration } from 'electron-builder'

const execFileAsync = promisify(execFile)
const rootDir = path.dirname(fileURLToPath(import.meta.url))
const signScript = path.join(rootDir, 'scripts', 'sign-windows.ps1')

async function runPowerShell(args: string[]): Promise<void> {
  try {
    await execFileAsync('pwsh', args, { cwd: rootDir })
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err
    // pwsh (PowerShell 7) isn't installed — fall back to the Windows
    // PowerShell 5.1 that ships on every Windows machine. sign-windows.ps1
    // uses no PS7-only syntax, so this fallback is safe.
    await execFileAsync('powershell.exe', args, { cwd: rootDir })
  }
}

async function signWindows(configuration: { path: string }): Promise<void> {
  if (process.platform !== 'win32') return
  await runPowerShell(
    ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', signScript, configuration.path]
  )
}

const cliproxyPlatform = process.env.CLIPROXY_PLATFORM ?? process.platform

// electron-builder only warns when an extraResources source is missing, which would ship an app
// whose Codex connections cannot start.
async function requireCliproxy(context: AfterPackContext): Promise<void> {
  const name = context.electronPlatformName === 'win32' ? 'meow-cliproxy.exe' : 'meow-cliproxy'
  const file = path.join(context.packager.getResourcesDir(context.appOutDir), 'cliproxy', name)
  if (!existsSync(file)) {
    throw new Error(`Missing sidecar ${file}: run \`npm run build:cliproxy\` for this platform and arch first`)
  }
}

const config: Configuration = {
  appId: 'com.meow.coding',
  productName: 'Meow Coding',
  publish: {
    provider: 'github',
    owner: 'stardust-bytes',
    repo: 'meow-coding'
  },
  icon: 'meow-coding-logo.png',
  directories: {
    output: 'release'
  },
  files: [
    'out/**/*',
    // Shipped through extraResources; the mac leg builds two arches and must not archive both.
    '!out/cliproxy/**',
    'package.json'
  ],
  extraResources: [
    { from: 'resources/skills', to: 'skills' },
    { from: 'resources/external-api', to: 'external-api' },
    { from: 'out/browser-extension', to: 'browser-extension' },
    { from: 'resources/tray-icon.png', to: 'tray-icon.png' },
    {
      // `${arch}` is expanded by electron-builder for each packaged arch.
      from: `out/cliproxy/${cliproxyPlatform}-\${arch}/`,
      to: 'cliproxy',
      filter: ['meow-cliproxy*']
    },
    { from: 'resources/third-party/CLIProxyAPI-LICENSE', to: 'third-party/CLIProxyAPI-LICENSE' },
    { from: 'resources/third-party/ripgrep-LICENSE', to: 'third-party/ripgrep-LICENSE' }
  ],
  afterPack: requireCliproxy,
  asar: true,
  // A child process cannot be spawned from inside the archive.
  asarUnpack: ['node_modules/@vscode/ripgrep-*/bin/*'],
  win: {
    target: [
      { target: 'nsis', arch: ['x64'] },
      { target: 'portable', arch: ['x64'] }
    ],
    extraResources: [
      { from: 'out/desktop-helper/win32-x64', to: 'desktop-helper', filter: ['meow-desktop.exe'] }
    ],
    signtoolOptions: {
      sign: signWindows,
      signingHashAlgorithms: ['sha256']
    }
  },
  nsis: {
    artifactName: 'Meow.Coding.Setup.${version}.${ext}',
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true
  },
  portable: {
    artifactName: 'Meow.Coding.${version}.${ext}'
  },
  linux: {
    target: [
      { target: 'AppImage', arch: ['x64'] },
      { target: 'deb', arch: ['x64'] }
    ],
    icon: 'build/icons',
    category: 'Development',
    maintainer: 'Meow Coding'
  },
  mac: {
    target: [
      { target: 'dmg', arch: ['x64', 'arm64'] },
      { target: 'zip', arch: ['x64', 'arm64'] }
    ],
    category: 'public.app-category.developer-tools',
    icon: 'meow-coding-logo.png'
  }
}

export default config
