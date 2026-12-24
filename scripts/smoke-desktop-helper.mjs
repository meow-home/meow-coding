// Checks the computer use helper against windows this script creates itself: a
// WinForms window and an Electron page with React fields, both fully covered.
// Windows only; needs `npm run build:desktop-helper` first. Takes half a minute, longer
// while the mouse or keyboard is in use, because it waits for pauses.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

if (process.platform !== 'win32') {
  console.log('[smoke-desktop-helper] skipped: Windows only')
  process.exit(0)
}

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const helperFile = path.join(rootDir, 'out', 'desktop-helper', 'win32-x64', 'meow-desktop.exe')
const dir = mkdtempSync(path.join(tmpdir(), 'meow-smoke-'))
const children = []
const failures = []
const VIETNAMESE = 'Xin chào, tiếng Việt có dấu 🐱'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function check(name, ok, detail) {
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${ok || detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`)
  if (!ok) failures.push(name)
}

/** A child whose output lines are collected. */
function start(file, args, env) {
  const proc = spawn(file, args, { stdio: 'pipe', env })
  children.push(proc)
  const lines = []
  createInterface({ input: proc.stdout }).on('line', line => lines.push(line))
  const saw = async (text, ms = 3_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (lines.includes(text)) return true
    return false
  }
  return { proc, lines, saw }
}

function startHelper() {
  const proc = spawn(helperFile, [], { stdio: 'pipe', windowsHide: true })
  children.push(proc)
  const waiting = new Map()
  let nextId = 1
  createInterface({ input: proc.stdout }).on('line', line => {
    const message = JSON.parse(line)
    waiting.get(message.id)?.(message)
  })
  proc.stderr.on('data', data => console.log(`helper: ${data}`))
  return async (method, params = {}) => {
    const id = nextId++
    const answer = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${method} did not answer`)), 10_000)
      waiting.set(id, message => { clearTimeout(timer); resolve(message) })
      proc.stdin.write(`${JSON.stringify({ id, method, params })}\n`)
    })
    return answer.ok ? answer.result : { error: answer.error.code, message: answer.error.message }
  }
}

function compileTarget() {
  const file = path.join(dir, 'SmokeTarget.exe')
  const compiler = path.join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
  execFileSync(compiler, ['/nologo', '/codepage:65001', '/target:winexe', `/out:${file}`,
    path.join(rootDir, 'sidecars', 'meow-desktop', 'windows', 'test', 'SmokeTarget.cs')], { stdio: 'inherit' })
  return file
}

async function writePage() {
  await build({
    stdin: {
      resolveDir: rootDir,
      loader: 'jsx',
      contents: `
        import React, { useState } from 'react'
        import { createRoot } from 'react-dom/client'
        const say = text => console.log('page:' + text)
        function App() {
          const [text, setText] = useState('')
          const [count, setCount] = useState(0)
          return <main>
            <button onClick={e => { setCount(count + 1); say('clicked ' + e.nativeEvent.isTrusted) }}>Add one</button>
            <p>count {count}</p>
            <label>Title <input value={text} onChange={e => { setText(e.target.value); say('title ' + e.target.value) }} /></label>
            <p>echo {text}</p>
            <label><input type="checkbox" onChange={e => say('checked ' + e.target.checked)} /> Subscribe</label>
            <label>Pin <input type="password" onChange={() => say('pin changed')} /></label>
            <div aria-label="Log" tabIndex={0} style={{ height: 80, overflow: 'auto' }} onScroll={e => say('scrolled')}>
              {Array.from({ length: 60 }, (_, i) => <div key={i}>Line {i + 1}</div>)}
            </div>
          </main>
        }
        createRoot(document.getElementById('root')).render(<App />)`
    },
    bundle: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    outfile: path.join(dir, 'page.js'),
    logLevel: 'error'
  })
  writeFileSync(path.join(dir, 'page.html'), '<!doctype html><meta charset="utf-8"><title>Meow smoke page</title><div id="root"></div><script src="page.js"></script>')
  writeFileSync(path.join(dir, 'main.cjs'), `
    const { app, BrowserWindow } = require('electron')
    app.setPath('userData', ${JSON.stringify(path.join(dir, 'electron'))})
    app.whenReady().then(async () => {
      const win = new BrowserWindow({ x: 540, y: 10, width: 440, height: 420, show: false, skipTaskbar: true, alwaysOnTop: true })
      win.webContents.on('console-message', e => { if (e.message.startsWith('page:')) console.log(e.message.slice(5)) })
      await win.loadFile(${JSON.stringify(path.join(dir, 'page.html'))})
      win.showInactive()
      setTimeout(() => console.log('ready'), 500)
    })`)
}

// All windows fit on the 1024×768 screen of a hosted runner.
const capture = { maxLongEdge: 1568, maxPixels: 1_150_000, quality: 80 }

async function smokeForm(call, id, app) {
  console.log('WinForms window')
  const list = await call('window.elements', { windowId: id })
  const find = name => list.elements.find(e => e.name === name)
  const on = name => ({ windowId: id, element: find(name).n })
  check('lists its controls', ['Save', 'Agree', 'Comment', 'Secret', 'Locked'].every(find), list.elements?.map(e => e.name))
  check('flags the password field and the disabled button', find('Secret')?.password === true && find('Off')?.enabled === false)
  check('does not return field content', !JSON.stringify(list).includes('fixed'))

  const file = path.join(dir, 'form.jpg')
  const shot = await call('window.capture', { ...capture, windowId: id, path: file })
  check('captures the covered window', shot.blank === false && existsSync(file), shot)
  const red = path.join(dir, 'red.jpg')
  const { rect } = find('Rows')
  await call('window.capture', { ...capture, windowId: id, path: red, region: { x: rect.x + 10, y: rect.y - 80, width: 40, height: 40 } })
  check('sees the right color', isColor(red, [200, 30, 60]))

  const { bounds } = (await call('screen.state', {})).windows.find(w => w.id === id)
  const masked = path.join(dir, 'masked.jpg')
  const screenshot = await call('screen.capture', { ...capture, path: masked, region: bounds, allow: [], known: [] })
  check('paints over windows that are not allowed', screenshot.masked === true && isColor(masked, [58, 62, 68]), screenshot)
  const refused = await call('input.text', { text: 'x', expect: id })
  check('refuses input without full control', refused.error === 'stopped', refused)

  const drawing = await call('window.overlay', { windowId: id, overlayId: id })
  check('moves only a window that lets clicks through', drawing.error === 'invalid', drawing)

  const save = await call('window.invoke', on('Save'))
  check('presses a button', save.outcome === 'done' && await app.saw('clicked'), save)
  const { x, y, width, height } = find('Save').rect
  app.lines.length = 0
  const point = { windowId: id, point: { x: x + width / 2, y: y + height / 2 }, size: list.window }
  await call('window.invoke', point)
  check('presses the button at a point, not the window on top', await app.saw('clicked'))
  const resized = await call('window.invoke', { ...point, size: { width: 1, height: 1 } })
  check('refuses a point from another window size', resized.error === 'stale', resized)
  const nothing = await call('window.invoke', on('Nothing'))
  check('reports a click without effect', nothing.outcome === 'ineffective', nothing)
  const off = await call('window.invoke', on('Off'))
  check('refuses a disabled button', off.outcome === 'unsupported', off)
  const agree = await call('window.invoke', on('Agree'))
  check('toggles a checkbox', agree.outcome === 'done' && await app.saw('agree True'), agree)
  const item = await call('window.invoke', on('setup.exe'))
  check('selects a file in a list without opening it', await app.saw('file selected') && !app.lines.includes('file opened'), item)

  const typed = await call('window.setText', { ...on('Comment'), text: VIETNAMESE })
  check('types Vietnamese text', typed.outcome === 'done' && await app.saw(`comment ${VIETNAMESE}`), typed)
  const more = await call('window.setText', { ...on('Comment'), text: 'A' })
  check('inserts into a field with content', more.outcome === 'done' && app.lines.some(l => l.startsWith('comment ') && l.includes('A') && l.length > VIETNAMESE.length), more)
  const over = await call('window.setText', { ...on('Comment'), text: 'new', overwrite: true })
  check('replaces the content only when told to', over.outcome === 'done' && over.replaced?.includes('Xin chào') && await app.saw('comment new'), over)
  const key = await call('window.key', { ...on('Comment'), key: 'enter' })
  check('sends a key', await app.saw('key Return'), key)
  const chord = await call('window.key', { ...on('Comment'), key: 'ctrl+a' })
  check('refuses a key combination', chord.outcome === 'unsupported', chord)
  const secret = await call('window.setText', { ...on('Secret'), text: 'x' })
  check('refuses the password field', secret.error === 'password' && !app.lines.includes('secret changed'), secret)
  const locked = await call('window.setText', { ...on('Locked'), text: 'x', overwrite: true })
  check('refuses the read-only field', locked.error === 'read-only', locked)

  const scroll = await call('window.scroll', { ...on('Rows'), direction: 'down', amount: 2 })
  const rows = (await call('window.elements', { windowId: id })).elements.filter(e => e.name.startsWith('Row '))
  check('scrolls a list', scroll.outcome === 'done' && !rows.some(e => e.name === 'Row 1'), { scroll, rows: rows.map(e => e.name) })

  const bar = await call('window.menu', { windowId: id })
  check('lists the menu bar', bar.items?.join() === 'File', bar)
  await call('window.menu', { windowId: id, path: ['file', 'reset'] })
  check('chooses a menu item', await app.saw('menu reset'))
  await call('window.menu', { windowId: id, path: ['File', 'Export', 'As text'] })
  check('chooses an item in a submenu', await app.saw('menu export'))
  const greyed = await call('window.menu', { windowId: id, path: ['File', 'Unavailable'] })
  check('refuses a disabled menu item', greyed.outcome === 'unsupported', greyed)
  const wrong = await call('window.menu', { windowId: id, path: ['File', 'Nope'] })
  check('names the items when one does not exist', wrong.outcome === 'unsupported' && wrong.items?.includes('Reset'), wrong)

  const ask = await call('window.invoke', on('Ask'))
  check('opens a modal dialog without hanging', ask.outcome === 'done', ask)
  const dialog = (await call('windows.list')).windows.find(w => w.title === 'Meow smoke question')
  check('sees the dialog and its owner', dialog?.modal === true && dialog.owner === id, dialog)
  if (dialog) {
    const yes = (await call('window.elements', { windowId: dialog.id })).elements.find(e => e.name === 'Yes')
    const answer = await call('window.invoke', { windowId: dialog.id, element: yes.n })
    check('answers the dialog', answer.outcome === 'done' && await app.saw('answered'), answer)
    const gone = await call('window.invoke', { windowId: dialog.id, element: yes.n })
    check('reports a closed window', gone.error === 'gone', gone)
  }
}

async function smokePage(call, id, app, cover) {
  console.log('Electron window with React, completely covered')
  let list = await call('window.elements', { windowId: id })
  const find = (role, name) => list.elements.find(e => e.role === role && e.name === name)
  const on = (role, name) => ({ windowId: id, element: find(role, name).n })
  check('still lists its controls', !!find('button', 'Add one') && !!find('edit', 'Title') && !!find('checkbox', 'Subscribe'), list.elements?.map(e => `${e.role} ${e.name}`))
  check('says that it is covered', list.covered === true)
  const shot = await call('window.capture', { ...capture, windowId: id, path: path.join(dir, 'page.jpg') })
  check('is captured', shot.blank === false, shot)
  const blind = await call('window.invoke', on('button', 'Add one'))
  check('presses a button, as a trusted event, and says it was not verified',
    blind.outcome === 'done' && blind.detail?.includes('not verified') && await app.saw('clicked true'), blind)

  console.log('Electron window with React, a strip of it visible')
  cover.proc.stdin.write('960\n')
  for (let i = 0; i < 20 && list.covered; i++) {
    await sleep(100)
    list = await call('window.elements', { windowId: id })
  }
  check('is live again', list.covered === false && !!find('text', '1'), list.elements?.map(e => `${e.role} ${e.name}`))
  check('flags the password field', find('edit', 'Pin')?.password === true)
  const add = await call('window.invoke', on('button', 'Add one'))
  check('sees the effect of a click', add.outcome === 'done' && !add.detail, add)
  const typed = await call('window.setText', { ...on('edit', 'Title'), text: VIETNAMESE })
  check('types into a controlled field', typed.outcome === 'done' && !typed.detail && await app.saw(`title ${VIETNAMESE}`), { typed, lines: app.lines })
  const after = await call('window.elements', { windowId: id })
  check('React keeps the text and renders it', after.elements.some(e => e.name.includes(VIETNAMESE) && e.role === 'text'), after.elements.map(e => e.name))
  list = after
  const again = await call('window.setText', { ...on('edit', 'Title'), text: 'x' })
  check('does not overwrite text by itself', again.error === 'not-empty', again)
  const box = await call('window.invoke', on('checkbox', 'Subscribe'))
  check('toggles a checkbox', box.outcome === 'done' && await app.saw('checked true'), box)
  const pin = await call('window.setText', { ...on('edit', 'Pin'), text: '1' })
  check('refuses the password field', pin.error === 'password' && !app.lines.includes('pin changed'), pin)
  const label = await call('window.invoke', on('text', 'echo'))
  check('does not pretend to click plain text', label.outcome === 'unsupported', label)
  const key = await call('window.key', { ...on('edit', 'Title'), key: 'enter' })
  check('refuses keys it cannot deliver', key.outcome === 'unsupported', key)
  const scroll = await call('window.scroll', { ...on('group', 'Log'), direction: 'down', amount: 2 })
  check('scrolls a list', scroll.outcome === 'done' && await app.saw('scrolled'), scroll)
}

/** Compares the middle pixel of a picture. */
function isColor(file, [r, g, b]) {
  const out = execFileSync('powershell.exe', ['-NoProfile', '-Command',
    `Add-Type -AssemblyName System.Drawing; $i = [Drawing.Bitmap]::FromFile('${file}'); $c = $i.GetPixel($i.Width / 2, $i.Height / 2); "$($c.R) $($c.G) $($c.B)"`],
  { encoding: 'utf8' })
  const [x, y, z] = out.trim().split(' ').map(Number)
  return Math.abs(x - r) + Math.abs(y - g) + Math.abs(z - b) < 30
}

async function main() {
  const began = Date.now()
  await writePage()
  const target = compileTarget()
  const call = startHelper()
  const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env
  const electron = createRequire(import.meta.url)('electron')
  const form = start(target, ['form'])
  const page = start(electron, [path.join(dir, 'main.cjs')], env)
  if (!(await form.saw('ready', 10_000))) throw new Error('the WinForms window did not open')
  if (!(await page.saw('ready', 20_000))) throw new Error('the Electron window did not open')
  // Chromium builds the element tree only while the page can be seen, and keeps it afterwards.
  const pageId = (await call('windows.list')).windows.find(w => w.title === 'Meow smoke page').id
  let seen = { complete: false }
  for (let i = 0; i < 10 && !seen.complete; i++) seen = await call('window.elements', { windowId: pageId })
  check('reads the page while it is visible', seen.complete && seen.elements.some(e => e.name === 'Add one'), seen)
  const cover = start(target, ['cover', '0', '0', '1000', '440'])
  await cover.saw('ready', 10_000)
  await sleep(300)

  const { windows } = await call('windows.list')
  const formWindow = windows.find(w => w.title === 'Meow smoke form')
  const pageWindow = windows.find(w => w.title === 'Meow smoke page')
  const pointer = readPointer(cover)
  const before = await pointer()

  // Every action is followed by a look at the foreground window. A developer may be typing in
  // another one, so the script waits for a pause and stops at the first window that takes the focus.
  let thief
  const act = async (method, params) => {
    let before = await call('windows.list')
    for (let i = 0; i < 60 && before.idleMs < 1_500; i++) {
      await sleep(250)
      before = await call('windows.list')
    }
    const result = await call(method, params)
    const after = await call('windows.list')
    const front = after.windows.find(w => w.id === after.foreground)
    if (after.foreground !== before.foreground && front?.title.startsWith('Meow smoke')) {
      thief = method
      throw new Error(`${method} ${JSON.stringify(params)} gave the focus to "${front.title}"`)
    }
    return result
  }
  await smokeForm(act, formWindow.id, form)
  await smokePage(act, pageWindow.id, page, cover)

  console.log('The user is not disturbed')
  const now = await call('windows.list')
  check('no test window took the focus', !thief)
  // The developer may be using the mouse meanwhile.
  if (now.idleMs >= Date.now() - began) check('the pointer did not move', await pointer() === before)
  else console.log('  --   pointer not compared: the mouse or keyboard was used')
  console.log(`${failures.length ? `${failures.length} failed` : 'all passed'} in ${Math.round((Date.now() - began) / 1000)} s`)
}

function readPointer(cover) {
  return async () => {
    const seen = cover.lines.length
    cover.proc.stdin.write('pointer\n')
    while (cover.lines.length === seen) await sleep(10)
    return cover.lines.at(-1)
  }
}

try {
  await main()
} catch (err) {
  console.error(err)
  failures.push('error')
} finally {
  if (process.env.SMOKE_KEEP) for (const name of ['form.jpg', 'page.jpg']) if (existsSync(path.join(dir, name))) writeFileSync(path.join(process.env.SMOKE_KEEP, name), readFileSync(path.join(dir, name)))
  await Promise.all(children.map(proc => new Promise(resolve => {
    if (proc.exitCode !== null) return resolve()
    proc.once('exit', resolve)
    // The C# programs end when their stdin closes; Electron does not read it.
    proc.stdin.end()
    setTimeout(() => proc.kill(), 1_000)
  })))
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
process.exit(failures.length ? 1 : 0)
