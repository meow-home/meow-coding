import type {
  BrowserOverlayLabels, BrowserOverlayState, BrowserOverlayTarget
} from '../../src/shared/browser-types'

const DEFAULT_LABELS: BrowserOverlayLabels = {
  controlling: 'Meow is controlling this tab',
  approval: 'Waiting for your approval in chat',
  stop: 'Stop',
  paused: 'Meow stopped controlling this tab',
  resume: 'Resume'
}

const CURSOR_SVG = `<svg class="cursor hidden" viewBox="0 0 26 28" aria-hidden="true">
  <path d="M5.6 3.3 L22 11.2 Q24.4 12.6 21.7 13.7 L15 16 L11.9 22.6 Q10.6 25.1 9.6 22.4 L3.1 5.6 Q2.6 2.6 5.6 3.3 Z"/>
</svg>`

const MARK_SVG = `<svg class="mark" viewBox="0 0 24 24" aria-hidden="true">
  <path d="M4 5.2c0-1.5 1.6-2 2.6-1l3 2.9h4.8l3-2.9c1-1 2.6-.5 2.6 1V14a6 6 0 0 1-6 6h-4a6 6 0 0 1-6-6Z"/>
  <circle cx="9" cy="12.6" r="1.5"/><circle cx="15" cy="12.6" r="1.5"/>
</svg>`

// No outlines: the band turns the page into a rounded card on the state color, and
// the pill hangs from it in the same fill. The colors are fixed rather than themed,
// because they sit on pages of any color.
const STYLE = `
  :host { all: initial; }
  .ov {
    position: absolute; inset: 0; pointer-events: none; overflow: hidden;
    font-family: 'Segoe UI Variable', 'Segoe UI', system-ui, -apple-system, sans-serif;
    --ov: #144cc9; --ink: #ffffff; --chip: #ffffff; --chip-ink: #700b1e; --chip-hover: #ffb4c0;
    --ease: cubic-bezier(0.22, 0.8, 0.3, 1);
  }
  .ov[data-mode="approval"] { --ov: #ffc95c; --ink: #3d2800; }
  .ov[data-mode="paused"] { --ov: #262a32; --ink: #f0f3f8; --chip: #2a66f5; --chip-ink: #ffffff; --chip-hover: #1f55d8; }
  .hidden { display: none !important; }
  .frame { position: absolute; inset: 6px; border-radius: 18px; box-shadow: 0 0 0 40px var(--ov); }
  .frame::after {
    content: ''; position: absolute; inset: 0; border-radius: inherit;
    box-shadow: inset 0 0 34px color-mix(in srgb, var(--ov) 42%, transparent);
    animation: ov-breathe 2.4s ease-in-out infinite;
  }
  @keyframes ov-breathe { 0%, 100% { opacity: 0.45; } 50% { opacity: 1; } }
  .badge {
    position: absolute; top: 0; left: 50%; transform: translateX(-50%);
    display: inline-flex; align-items: center; gap: 9px; box-sizing: border-box;
    height: 44px; padding: 2px 8px 0 14px; max-width: calc(100vw - 48px);
    border-radius: 0 0 22px 22px; background: var(--ov); color: var(--ink);
    font-size: 13px; font-weight: 600; line-height: 1; pointer-events: auto; white-space: nowrap;
  }
  .mark { width: 20px; height: 20px; flex: none; fill: var(--ink); }
  .mark circle { fill: var(--ov); animation: ov-blink 4.2s linear infinite; transform-box: fill-box; transform-origin: center; }
  .ov[data-mode="paused"] .mark circle { animation: none; transform: scaleY(0.25); }
  @keyframes ov-blink { 0%, 94%, 100% { transform: scaleY(1); } 97% { transform: scaleY(0.12); } }
  .text { overflow: hidden; text-overflow: ellipsis; line-height: 1.4; }
  .btn {
    height: 28px; padding: 0 13px; margin-left: 3px; border-radius: 999px; border: 0; outline: 0;
    background: var(--chip); color: var(--chip-ink);
    font: inherit; font-size: 12px; font-weight: 700; cursor: pointer; flex: none;
  }
  .btn:hover, .btn:focus-visible { background: var(--chip-hover); }
  .ring {
    position: absolute; border-radius: 10px; background: color-mix(in srgb, var(--ov) 26%, transparent);
    box-shadow: 0 0 0 5px color-mix(in srgb, var(--ov) 26%, transparent);
    transition: left 0.24s var(--ease), top 0.24s var(--ease), width 0.24s var(--ease), height 0.24s var(--ease), opacity 0.14s ease;
  }
  .cursor {
    position: absolute; width: 26px; height: 28px; margin: 0;
    transform: translate(-4px, -4px); overflow: visible;
    transition: left 0.24s var(--ease), top 0.24s var(--ease), opacity 0.14s ease;
  }
  .cursor path { fill: var(--ov); stroke: #ffffff; stroke-width: 2.4; stroke-linejoin: round; paint-order: stroke; }
  .label {
    position: absolute; box-sizing: border-box; max-width: 300px; padding: 6px 12px; border-radius: 4px 14px 14px 14px;
    background: var(--ov); color: var(--ink); font-size: 12px; font-weight: 600; line-height: 1.35;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    transition: left 0.24s var(--ease), top 0.24s var(--ease), opacity 0.14s ease;
  }
  .label .verb { font-weight: 500; }
  .ripple {
    position: absolute; width: 16px; height: 16px; margin: -8px 0 0 -8px;
    border-radius: 50%; background: var(--ov); opacity: 0; pointer-events: none;
  }
  .ripple.go { animation: ov-click 0.52s ease-out 1; }
  @keyframes ov-click {
    0% { transform: scale(0.6); opacity: 0.6; }
    100% { transform: scale(3.8); opacity: 0; }
  }
  @media (prefers-reduced-motion: reduce) {
    .frame::after, .mark circle { animation: none; }
    .ring, .cursor, .label { transition: none; }
  }
`

interface OverlayElements {
  ov: HTMLDivElement
  frame: HTMLDivElement
  badge: HTMLDivElement
  text: HTMLSpanElement
  btn: HTMLButtonElement
  ring: HTMLDivElement
  cursor: SVGSVGElement
  label: HTMLDivElement
  verb: HTMLSpanElement
  target: HTMLSpanElement
  ripple: HTMLDivElement
}

export interface OverlayController {
  apply(state: BrowserOverlayState, labels?: BrowserOverlayLabels): void
  highlight(target: BrowserOverlayTarget, verb: string, label: string, ripple?: boolean): void
  isActive(): boolean
}

function sendOverlayAction(kind: 'overlayStop' | 'overlayResume'): void {
  try {
    void chrome.runtime.sendMessage({ kind }).catch(() => {})
  } catch {
    /* extension context invalidated (reloaded/updated) */
  }
}

// The page overlay lives in a closed-off shadow root: page CSS cannot reach it,
// it never receives pointer events except on its own buttons, and it is created
// lazily on the first state so pages the agent never touches stay untouched.
export function createOverlay(): OverlayController {
  let host: HTMLDivElement | null = null
  let els: OverlayElements | null = null
  let state: BrowserOverlayState = { mode: 'idle' }
  let labels: BrowserOverlayLabels = DEFAULT_LABELS
  let rippleTimer: number | null = null

  const ensure = (): OverlayElements | null => {
    if (els) return els
    if (!document.documentElement) return null
    host = document.createElement('div')
    host.id = 'meow-control-overlay'
    host.style.setProperty('position', 'fixed', 'important')
    host.style.setProperty('inset', '0', 'important')
    host.style.setProperty('width', '100vw', 'important')
    host.style.setProperty('height', '100vh', 'important')
    host.style.setProperty('z-index', '2147483647', 'important')
    host.style.setProperty('pointer-events', 'none', 'important')
    host.style.setProperty('display', 'block', 'important')
    host.style.setProperty('margin', '0', 'important')
    host.style.setProperty('padding', '0', 'important')
    host.style.setProperty('border', '0', 'important')
    host.style.setProperty('background', 'transparent', 'important')
    host.style.setProperty('opacity', '0')
    host.style.setProperty('transition', 'opacity 220ms ease')
    const shadow = host.attachShadow({ mode: 'open' })
    shadow.innerHTML = `
      <style>${STYLE}</style>
      <div class="ov" data-mode="idle">
        <div class="frame hidden"></div>
        <div class="badge hidden">
          ${MARK_SVG}
          <span class="text"></span>
          <button class="btn" type="button"></button>
        </div>
        <div class="ring hidden"></div>
        ${CURSOR_SVG}
        <div class="label hidden"><span class="verb"></span><span class="target"></span></div>
        <div class="ripple"></div>
      </div>`
    const q = <T extends Element>(sel: string): T => shadow.querySelector(sel) as T
    els = {
      ov: q<HTMLDivElement>('.ov'),
      frame: q<HTMLDivElement>('.frame'),
      badge: q<HTMLDivElement>('.badge'),
      text: q<HTMLSpanElement>('.text'),
      btn: q<HTMLButtonElement>('.btn'),
      ring: q<HTMLDivElement>('.ring'),
      cursor: q<SVGSVGElement>('.cursor'),
      label: q<HTMLDivElement>('.label'),
      verb: q<HTMLSpanElement>('.label .verb'),
      target: q<HTMLSpanElement>('.label .target'),
      ripple: q<HTMLDivElement>('.ripple')
    }
    els.btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      sendOverlayAction(state.mode === 'paused' ? 'overlayResume' : 'overlayStop')
    })
    document.documentElement.appendChild(host)
    return els
  }

  const hideTarget = (): void => {
    if (!els) return
    els.ring.classList.add('hidden')
    els.cursor.classList.add('hidden')
    els.label.classList.add('hidden')
  }

  const showTarget = (target: BrowserOverlayTarget, verb: string, label: string, ripple: boolean): void => {
    const el = ensure()
    if (!el) return
    const { x, y, w, h } = target
    el.ring.classList.remove('hidden')
    el.ring.style.left = `${x}px`
    el.ring.style.top = `${y}px`
    el.ring.style.width = `${w}px`
    el.ring.style.height = `${h}px`

    const cx = x + w / 2
    const cy = y + h / 2
    el.cursor.classList.remove('hidden')
    el.cursor.style.left = `${cx}px`
    el.cursor.style.top = `${cy}px`

    if (verb || label) {
      el.verb.textContent = verb ? `${verb} · ` : ''
      el.target.textContent = label
      el.label.classList.remove('hidden')
      const lw = el.label.offsetWidth
      const lh = el.label.offsetHeight
      let lx = cx + 20
      let ly = cy + 20
      if (lx + lw > window.innerWidth - 10) lx = Math.max(10, cx - lw - 14)
      if (ly + lh > window.innerHeight - 10) ly = Math.max(10, cy - lh - 14)
      el.label.style.left = `${lx}px`
      el.label.style.top = `${ly}px`
    } else {
      el.label.classList.add('hidden')
    }

    if (ripple) {
      el.ripple.style.left = `${cx}px`
      el.ripple.style.top = `${cy}px`
      el.ripple.classList.remove('go')
      void el.ripple.offsetWidth
      el.ripple.classList.add('go')
      if (rippleTimer !== null) clearTimeout(rippleTimer)
      rippleTimer = window.setTimeout(() => {
        el.ripple.classList.remove('go')
        rippleTimer = null
      }, 560)
    }
  }

  const apply = (next: BrowserOverlayState, nextLabels?: BrowserOverlayLabels): void => {
    if (nextLabels) labels = nextLabels
    state = next
    if (next.mode === 'idle') {
      if (els && host) {
        host.style.opacity = '0'
        els.ov.dataset.mode = 'idle'
        els.frame.classList.add('hidden')
        els.badge.classList.add('hidden')
        hideTarget()
      }
      return
    }
    const el = ensure()
    if (!el || !host) return
    host.style.opacity = '1'

    if (next.mode === 'paused') {
      el.ov.dataset.mode = 'paused'
      el.frame.classList.add('hidden')
      hideTarget()
      el.badge.classList.remove('hidden')
      el.text.textContent = labels.paused
      el.btn.textContent = labels.resume
      return
    }

    el.ov.dataset.mode = next.mode === 'approval' ? 'approval' : 'agent'
    el.frame.classList.remove('hidden')
    el.badge.classList.remove('hidden')
    el.text.textContent = next.mode === 'approval' ? labels.approval : labels.controlling
    el.btn.textContent = labels.stop
    if (next.target) showTarget(next.target, next.verb ?? '', next.label ?? '', next.ripple === true)
    else hideTarget()
  }

  const highlight = (target: BrowserOverlayTarget, verb: string, label: string, ripple = false): void => {
    if (state.mode !== 'agent' && state.mode !== 'approval') return
    state = { ...state, target, verb, label, ripple }
    showTarget(target, verb, label, ripple)
  }

  return {
    apply,
    highlight,
    isActive: () => state.mode === 'agent' || state.mode === 'approval'
  }
}
