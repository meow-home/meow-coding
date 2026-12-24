import { BrowserWindow, type Rectangle } from 'electron'
import { t } from '../i18n'
import { TRAVEL_MS, type OverlaySurface, type OverlayView } from './overlay'

/** No title: the helper leaves untitled windows out of `windows.list`. */
const PAGE = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
  html, body { margin: 0; height: 100%; overflow: hidden; background: transparent; user-select: none; }
  body { opacity: 0; transition: opacity .15s; font: 12px "Segoe UI", system-ui, sans-serif; }
  body.on { opacity: 1; }
  #frame { position: absolute; inset: 0; border: 2px solid #61afef; border-radius: 8px;
    box-shadow: inset 0 0 18px rgba(97, 175, 239, .55); animation: glow 2.4s ease-in-out infinite; }
  @keyframes glow { 50% { box-shadow: inset 0 0 8px rgba(97, 175, 239, .3); } }
  #label { position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%); box-sizing: border-box; max-width: calc(100% - 32px);
    padding: 5px 12px; border-radius: 999px; background: rgba(30, 34, 39, .92); color: #fff; box-shadow: 0 2px 10px rgba(0, 0, 0, .35);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  #pointer { position: absolute; left: 0; top: 0; width: 0; height: 0; opacity: 0;
    transition: transform ${TRAVEL_MS - 30}ms cubic-bezier(.3, .1, .2, 1), opacity .15s; }
  #pointer.on { opacity: 1; }
  #pointer svg { position: absolute; left: -3px; top: -2px; filter: drop-shadow(0 1px 3px rgba(0, 0, 0, .5)); }
  #ring { position: absolute; left: -18px; top: -18px; width: 36px; height: 36px; box-sizing: border-box; border: 3px solid #61afef;
    border-radius: 50%; opacity: 0; }
  @media (prefers-reduced-motion: reduce) { #frame { animation: none; } #pointer { transition: none; } }
</style>
<div id="frame"></div><div id="label"></div>
<div id="pointer"><div id="ring"></div>
  <svg width="24" height="28" viewBox="0 0 24 28"><path d="M3 2v19l5-4.6 3.3 7.6 3.7-1.6-3.3-7.4H19z" fill="#4d78cc" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>
</div>
<script>
  const byId = id => document.getElementById(id)
  const pointer = byId('pointer')
  let presses = 0
  const moveTo = (x, y) => { pointer.style.transform = 'translate(' + x + 'px,' + y + 'px)' }
  function show(view) {
    document.body.classList.toggle('on', view.visible)
    byId('label').textContent = view.label
    if (view.pointer) {
      if (!pointer.classList.contains('on')) {
        // Comes from the middle the first time.
        moveTo(innerWidth / 2, innerHeight / 2)
        pointer.getBoundingClientRect()
      }
      moveTo(view.pointer.x / devicePixelRatio, view.pointer.y / devicePixelRatio)
    }
    pointer.classList.toggle('on', !!view.pointer)
    if (view.presses !== presses) {
      presses = view.presses
      byId('ring').animate([{ opacity: 1, transform: 'scale(.3)' }, { opacity: 0, transform: 'scale(1.3)' }], { duration: 450, easing: 'ease-out' })
    }
  }
</script>`

export interface Glass {
  win: BrowserWindow
  ready: Promise<void>
  /** Runs a script in the page once it is ready. Never fails. */
  run(script: string): Promise<void>
  destroy(): void
}

/** A transparent window that takes no clicks and no focus. */
export function openGlass(page: string, bounds: Partial<Rectangle>): Glass {
  const win = new BrowserWindow({
    title: '', ...bounds, show: false, frame: false, transparent: true, hasShadow: false, thickFrame: false,
    focusable: false, skipTaskbar: true, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  })
  win.setIgnoreMouseEvents(true)
  win.on('page-title-updated', event => event.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const ready = win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`).then(() => {
    if (!win.isDestroyed()) win.showInactive()
  })
  ready.catch(() => {})
  return {
    win,
    ready,
    run: script => ready.then(async () => {
      if (!win.isDestroyed()) await win.webContents.executeJavaScript(script)
    }).catch(() => {}),
    destroy: () => {
      if (!win.isDestroyed()) win.destroy()
    }
  }
}

/** The page starts invisible, so nothing flashes before the helper has given the window its place and size. */
export function createOverlaySurface(): OverlaySurface {
  const { win, ready, run, destroy } = openGlass(PAGE, { width: 200, height: 100 })
  return {
    id: win.getNativeWindowHandle().readBigInt64LE().toString(),
    ready,
    render: view => void run(`show(${JSON.stringify(pageView(view))})`),
    destroy
  }
}

function pageView({ app, summary, ...view }: OverlayView): Record<string, unknown> {
  const label = t('Meow is using {app}', { app })
  return { ...view, label: summary ? `${label} · ${summary}` : label }
}
