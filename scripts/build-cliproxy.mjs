// Build the meow-cliproxy Go sidecar for the current platform (or GOOS/GOARCH
// when cross-compiling). macOS builds x64 and arm64, since its package ships both. Output lands in out/cliproxy/<os>-<arch>/ so
// electron-builder can copy it into extraResources as "cliproxy".
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const sidecarDir = path.join(rootDir, 'sidecars', 'meow-cliproxy')

// CLIPROXY_PLATFORM mirrors what electron-builder.ts consumes so a cross-compiled
// dist packages the artifact it actually built.
const goos = process.env.CLIPROXY_PLATFORM ?? process.env.GOOS ?? process.platform
const archOverride = process.env.CLIPROXY_ARCH ?? process.env.GOARCH
const arches = archOverride ? [archOverride] : goos === 'darwin' ? ['x64', 'arm64'] : [process.arch]
const exe = goos === 'win32' ? '.exe' : ''

const goCmd = process.env.GO_BIN ?? 'go'
const goEnv = arch => ({
  ...process.env,
  GOOS: goos === 'win32' ? 'windows' : goos,
  GOARCH: arch === 'x64' ? 'amd64' : arch,
  CGO_ENABLED: '0'
})

// Source files that shape the binary (tests don't). Used to detect a prebuilt
// sidecar that has gone stale since it was produced.
function sidecarSources() {
  return readdirSync(sidecarDir)
    .filter(f => f.endsWith('.go') || f === 'go.mod' || f === 'go.sum')
    .filter(f => !f.endsWith('_test.go'))
}

const goAvailable = (() => {
  try {
    execFileSync(goCmd, ['version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

for (const arch of arches) {
  const outDir = path.join(rootDir, 'out', 'cliproxy', `${goos}-${arch}`)
  const outFile = path.join(outDir, `meow-cliproxy${exe}`)
  mkdirSync(outDir, { recursive: true })

  if (goAvailable) {
    console.log(`[build-cliproxy] ${goCmd} build -> ${path.relative(rootDir, outFile)}`)
    execFileSync(goCmd, ['build', '-trimpath', '-o', outFile, '.'], {
      cwd: sidecarDir,
      env: goEnv(arch),
      stdio: 'inherit'
    })
  } else {
    // No Go toolchain on this machine: fall back to a prebuilt sidecar so
    // packaging still works. The binary may lag the source, so say so loudly.
    const dropIn = arches.length === 1 ? [path.join(sidecarDir, `meow-cliproxy${exe}`)] : []
    const prebuilt = [outFile, ...dropIn]
      .find(p => existsSync(p))
    if (!prebuilt) {
      console.error(
        `[build-cliproxy] Go toolchain not found (\`${goCmd}\` is not on PATH) and no prebuilt ` +
        `meow-cliproxy for ${goos}-${arch}.\n` +
        'Install Go from https://go.dev/dl/ (or set GO_BIN) to build the sidecar from source, ' +
        `or drop a prebuilt binary at ${path.join(sidecarDir, `meow-cliproxy${exe}`)}.`
      )
      process.exit(1)
    }
    if (prebuilt !== outFile) {
      copyFileSync(prebuilt, outFile)
      console.warn(`[build-cliproxy] Go toolchain not found; copied prebuilt ${path.relative(rootDir, prebuilt)} -> ${path.relative(rootDir, outFile)}.`)
    } else {
      console.warn(`[build-cliproxy] Go toolchain not found; reusing prebuilt ${path.relative(rootDir, prebuilt)}.`)
    }
    const prebuiltMtime = statSync(prebuilt).mtimeMs
    const staleSource = sidecarSources().find(f => statSync(path.join(sidecarDir, f)).mtimeMs > prebuiltMtime)
    if (staleSource) {
      console.warn(
        `[build-cliproxy] WARNING: prebuilt is older than ${path.join('sidecars/meow-cliproxy', staleSource)} — ` +
        'the packaged sidecar may be missing recent source changes. Install Go and rerun `npm run dist` to rebuild.'
      )
    }
  }
}

// Unit-test the wrapper on host builds only; cross-compiled binaries cannot
// execute on the build machine.
const isHostBuild = !process.env.GOOS && !archOverride && !process.env.CLIPROXY_PLATFORM
if (goAvailable && isHostBuild) {
  execFileSync(goCmd, ['test', './...'], { cwd: sidecarDir, env: goEnv(process.arch), stdio: 'inherit' })
}
