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

const CURSOR_SVG = `<svg class="cursor hidden" viewBox="0 0 22 26" aria-hidden="true">
  <path d="M2.5 2.2 L2.5 21.4 L7.9 16.6 L11.4 24.2 L14.6 22.7 L11.2 15.3 L18.8 14.7 Z"/>
</svg>`

const STYLE = `
  :host { all: initial; }
  .ov {
    position: absolute; inset: 0; pointer-events: none;
    font-family: 'Segoe UI Variable', 'Segoe UI', system-ui, -apple-system, sans-serif;
    --ov: #1f9cf0;
  }
  .ov[data-mode="approval"] { --ov: #f5a623; }
  .ov[data-mode="paused"] { --ov: #8b98a9; }
  .hidden { display: none !important; }
  .frame {
    position: absolute; inset: 3px; border: 2px solid var(--ov); border-radius: 11px;
    box-shadow:
      0 0 0 1px rgba(255, 255, 255, 0.55),
      0 0 0 5px color-mix(in srgb, var(--ov) 16%, transparent),
      inset 0 0 26px color-mix(in srgb, var(--ov) 9%, transparent);
    animation: ov-breathe 2.4s ease-in-out infinite;
  }
  @keyframes ov-breathe { 0%, 100% { opacity: 0.78; } 50% { opacity: 1; } }
  .badge {
    position: absolute; top: 10px; left: 50%; transform: translateX(-50%);
    display: inline-flex; align-items: center; gap: 7px;
    height: 28px; padding: 0 5px 0 10px; max-width: calc(100vw - 24px);
    border-radius: 999px; background: rgba(18, 21, 26, 0.9); color: #ffffff;
    font-size: 12px; font-weight: 600; letter-spacing: 0.005em; line-height: 1;
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--ov) 55%, transparent), 0 8px 22px rgba(0, 0, 0, 0.35);
    backdrop-filter: blur(8px); pointer-events: auto; white-space: nowrap;
  }
  .dot { position: relative; width: 8px; height: 8px; border-radius: 50%; background: var(--ov); flex: none; }
  .dot::after {
    content: ''; position: absolute; inset: -4px; border-radius: 50%;
    border: 1.5px solid var(--ov); opacity: 0; animation: ov-ping 1.7s ease-out infinite;
  }
  @keyframes ov-ping {
    0% { transform: scale(0.55); opacity: 0.75; }
    70%, 100% { transform: scale(1.35); opacity: 0; }
  }
  .text { overflow: hidden; text-overflow: ellipsis; }
  .btn {
    height: 20px; padding: 0 8px; border-radius: 999px; border: 0;
    background: rgba(255, 255, 255, 0.12); color: #ffffff;
    font: inherit; font-size: 11px; font-weight: 600; cursor: pointer; flex: none;
  }
  .btn:hover { background: rgba(255, 255, 255, 0.22); }
  .ring {
    position: absolute; border: 2px solid var(--ov); border-radius: 6px;
    background: color-mix(in srgb, var(--ov) 10%, transparent);
    box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.7), 0 0 0 5px color-mix(in srgb, var(--ov) 16%, transparent);
    transition: left 0.24s cubic-bezier(0.22, 0.8, 0.3, 1), top 0.24s cubic-bezier(0.22, 0.8, 0.3, 1),
      width 0.24s cubic-bezier(0.22, 0.8, 0.3, 1), height 0.24s cubic-bezier(0.22, 0.8, 0.3, 1),
      opacity 0.14s ease;
  }
  .cursor {
    position: absolute; width: 22px; height: 26px; margin: 0;
    transform: translate(-2px, -2px); overflow: visible;
    filter: drop-shadow(0 2px 2px rgba(0, 0, 0, 0.4));
    transition: left 0.24s cubic-bezier(0.22, 0.8, 0.3, 1), top 0.24s cubic-bezier(0.22, 0.8, 0.3, 1),
      opacity 0.14s ease;
  }
  .cursor path { fill: var(--ov); stroke: #ffffff; stroke-width: 1.6; stroke-linejoin: round; }
  .label {
    position: absolute; max-width: 280px; padding: 3px 7px; border-radius: 5px;
    background: var(--ov); color: #ffffff; font-size: 11px; font-weight: 600; line-height: 1.35;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.55), 0 6px 16px rgba(0, 0, 0, 0.28);
    transition: left 0.24s cubic-bezier(0.22, 0.8, 0.3, 1), top 0.24s cubic-bezier(0.22, 0.8, 0.3, 1),
      opacity 0.14s ease;
  }
  .label .verb { opacity: 0.78; font-weight: 500; }
  .ripple {
    position: absolute; width: 14px; height: 14px; margin: -7px 0 0 -7px;
    border-radius: 50%; border: 2px solid var(--ov);
    background: color-mix(in srgb, var(--ov) 22%, transparent);
    opacity: 0; pointer-events: none;
  }
  .ripple.go { animation: ov-click 0.52s ease-out 1; }
  @keyframes ov-click {
    0% { transform: scale(0.6); opacity: 0.85; }
    100% { transform: scale(3.6); opacity: 0; }
  }
  @media (prefers-reduced-motion: reduce) {
    .frame, .dot::after { animation: none; }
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
          <span class="dot"></span>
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
      let lx = cx + 14
      let ly = cy + 16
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
