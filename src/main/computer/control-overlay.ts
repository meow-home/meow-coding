import { screen, type Display, type Point } from 'electron'
import { t } from '../i18n'
import { openGlass, type Glass } from './overlay-window'
import type { ControlOverlay } from './screen-control'

const FOLLOW_MS = 16
const READY_MS = 3_000

const PAGE = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
  html, body { margin: 0; height: 100%; overflow: hidden; background: transparent; user-select: none; }
  body { font: 13px "Segoe UI", system-ui, sans-serif; animation: enter .35s ease-out; }
  @keyframes enter { from { opacity: 0; } }
  #glow { position: absolute; inset: 0; box-sizing: border-box; border: 3px solid #61afef;
    box-shadow: inset 0 0 70px rgba(97, 175, 239, .6), inset 0 0 18px rgba(97, 175, 239, .8); animation: glow 2.8s ease-in-out infinite; }
  @keyframes glow { 50% { opacity: .55; } }
  #pill { position: absolute; left: 50%; top: 14px; transform: translateX(-50%); display: flex; align-items: center; gap: 10px;
    max-width: 70%; padding: 8px 16px; border-radius: 999px; background: rgba(24, 28, 34, .94); color: #fff;
    box-shadow: 0 4px 22px rgba(0, 0, 0, .45), 0 0 0 1px rgba(97, 175, 239, .7); white-space: nowrap; }
  #dot { flex: none; width: 9px; height: 9px; border-radius: 50%; background: #61afef; animation: glow 1.2s ease-in-out infinite; }
  #text { overflow: hidden; text-overflow: ellipsis; }
  #stop { flex: none; color: #b8c4d4; }
  #pointer { position: absolute; left: 0; top: 0; width: 0; height: 0; opacity: 0; will-change: transform; transition: opacity .15s; }
  #pointer.on { opacity: 1; }
  #halo { position: absolute; left: -26px; top: -26px; width: 52px; height: 52px; border-radius: 50%;
    background: radial-gradient(circle, rgba(97, 175, 239, .5), rgba(97, 175, 239, 0) 70%); }
  #pointer svg { position: absolute; left: -5px; top: -4px; filter: drop-shadow(0 2px 5px rgba(0, 0, 0, .5)); }
  #ring { position: absolute; left: -28px; top: -28px; width: 56px; height: 56px; box-sizing: border-box; border: 4px solid #61afef;
    border-radius: 50%; opacity: 0; }
  @media (prefers-reduced-motion: reduce) { body, #glow, #dot { animation: none; } }
</style>
<div id="glow"></div>
<div id="pill"><span id="dot"></span><span id="text"></span><span id="stop"></span></div>
<div id="pointer"><div id="halo"></div><div id="ring"></div>
  <svg width="38" height="46" viewBox="0 0 24 28"><path d="M3 2v19l5-4.6 3.3 7.6 3.7-1.6-3.3-7.4H19z" fill="#4d78cc" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>
</div>
<script>
  const byId = id => document.getElementById(id)
  function label(text, stop) { byId('text').textContent = text; byId('stop').textContent = stop }
  function pointer(at) {
    byId('pointer').classList.toggle('on', !!at)
    if (at) byId('pointer').style.transform = 'translate(' + at.x + 'px,' + at.y + 'px)'
  }
  function press() {
    byId('ring').animate([{ opacity: 1, transform: 'scale(.3)' }, { opacity: 0, transform: 'scale(1.3)' }], { duration: 450, easing: 'ease-out' })
  }
</script>`

interface Pane { display: Display; glass: Glass; drawn: string; busy: boolean }

/** A glowing border on every monitor, a label that says how to stop, and Meow's pointer around the real one. */
export class ScreenOverlay implements ControlOverlay {
  private panes: Pane[] = []
  private follower: NodeJS.Timeout | undefined
  private summary = ''
  private readonly rebuild = (): void => {
    this.close()
    this.open()
  }

  async start(): Promise<void> {
    this.stop()
    this.summary = ''
    this.open()
    for (const event of ['display-added', 'display-removed', 'display-metrics-changed'] as const) screen.on(event as 'display-added', this.rebuild)
    this.follower = setInterval(() => this.follow(), FOLLOW_MS)
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('the border around the screen could not be shown')), READY_MS)
    })
    await Promise.race([Promise.all(this.panes.map(pane => pane.glass.ready)), late]).finally(() => clearTimeout(timer))
  }

  update(summary: string): void {
    this.summary = summary
    for (const pane of this.panes) this.label(pane)
  }

  press(): void {
    for (const pane of this.panes) void pane.glass.run('press()')
  }

  stop(): void {
    clearInterval(this.follower)
    for (const event of ['display-added', 'display-removed', 'display-metrics-changed'] as const) screen.removeListener(event as 'display-added', this.rebuild)
    this.close()
  }

  private open(): void {
    this.panes = screen.getAllDisplays().map(display => {
      const glass = openGlass(PAGE, display.bounds)
      // The model must see the screen without this drawing.
      glass.win.setContentProtection(true)
      glass.win.setAlwaysOnTop(true, 'screen-saver')
      // A window made for one scale can get the wrong size on a monitor with another.
      glass.win.setBounds(display.bounds)
      const pane: Pane = { display, glass, drawn: '', busy: false }
      this.label(pane)
      return pane
    })
  }

  private close(): void {
    for (const pane of this.panes) pane.glass.destroy()
    this.panes = []
  }

  private label(pane: Pane): void {
    const title = t('Meow is using your computer')
    void pane.glass.run(`label(${JSON.stringify(this.summary ? `${title} · ${this.summary}` : title)}, ${JSON.stringify(t('Press Esc to stop'))})`)
  }

  private follow(): void {
    const cursor = screen.getCursorScreenPoint()
    for (const pane of this.panes) {
      const at = inside(cursor, pane.display)
      const text = JSON.stringify(at)
      // A slow page skips positions instead of falling behind.
      if (pane.busy || text === pane.drawn) continue
      pane.drawn = text
      pane.busy = true
      void pane.glass.run(`pointer(${text})`).finally(() => { pane.busy = false })
    }
  }
}

function inside({ x, y }: Point, { bounds }: Display): Point | null {
  const at = { x: x - bounds.x, y: y - bounds.y }
  return at.x >= 0 && at.y >= 0 && at.x < bounds.width && at.y < bounds.height ? at : null
}
