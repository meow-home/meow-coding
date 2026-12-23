import type { ReactNode } from 'react'
import { useT } from '../../i18n'

interface Props {
  /** Puts a starter text in the composer; it is never sent from here. */
  onPick: (text: string) => void
}

const INK = '#171a22'
const WINDOW = '#0e1420'

/** Rows of rounded bars standing in for lines of code: [x, y, width, color]. */
function Bars({ rows, height = 7 }: { rows: [number, number, number, string][]; height?: number }) {
  return (
    <>
      {rows.map(([x, y, width, fill]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width={width} height={height} rx={height / 2} fill={fill} />
      ))}
    </>
  )
}

function HeroArt() {
  return (
    <svg viewBox="0 0 340 300" aria-hidden="true">
      <circle cx="262" cy="92" r="78" fill="#ffffff" opacity=".28" />
      <circle cx="80" cy="222" r="70" fill="#ffffff" opacity=".22" />
      <path d="M112 50c0-9 9-12 15-6l24 20h38l24-20c6-6 15-3 15 6v70H112V50Z" fill={INK} />
      <circle cx="148" cy="92" r="7" fill="#ffffff" />
      <circle cx="192" cy="92" r="7" fill="#ffffff" />
      <path d="M163 105c3 5 11 5 14 0" fill="none" stroke="#ffa62b" strokeWidth="4" strokeLinecap="round" />
      <rect x="44" y="118" width="236" height="150" rx="24" fill={WINDOW} />
      <circle cx="66" cy="138" r="4.5" fill="#ff7a8f" />
      <circle cx="80" cy="138" r="4.5" fill="#ffc24b" />
      <circle cx="94" cy="138" r="4.5" fill="#3ddc97" />
      <Bars
        rows={[
          [66, 160, 40, '#a9c9ff'], [112, 160, 74, '#ffffff'],
          [90, 175, 58, '#7fe3ff'], [154, 175, 40, '#ffa62b'],
          [90, 190, 34, '#ff7a8f'], [130, 190, 66, '#7fe3ff'],
          [90, 205, 82, '#ffffff'],
          [66, 220, 30, '#3ddc97']
        ]}
      />
      <rect x="122" y="108" width="28" height="22" rx="11" fill={INK} />
      <rect x="190" y="108" width="28" height="22" rx="11" fill={INK} />
      <rect x="206" y="206" width="112" height="46" rx="23" fill="#ffffff" />
      <circle cx="229" cy="229" r="13" fill="#1d5ae5" />
      <path d="m223.5 229 4 4 7-8" fill="none" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="250" y="218" width="50" height="7" rx="3.5" fill={INK} />
      <rect x="250" y="232" width="34" height="7" rx="3.5" fill="#c5cddc" />
    </svg>
  )
}

function BugArt() {
  return (
    <svg viewBox="0 0 288 124" aria-hidden="true">
      <rect x="70" y="18" width="150" height="90" rx="14" fill="#ffffff" />
      <Bars
        rows={[
          [86, 36, 30, '#1d5ae5'], [122, 36, 60, '#c9d8ff'],
          [86, 51, 80, '#ff8fa0'],
          [86, 66, 64, '#4fd3a0'],
          [86, 81, 44, '#c9d8ff']
        ]}
      />
      <circle cx="222" cy="84" r="24" fill={WINDOW} />
      <path d="m212 84 7 7 13-14" fill="none" stroke="#3ddc97" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function FeatureArt() {
  return (
    <svg viewBox="0 0 288 124" aria-hidden="true">
      <rect x="72" y="26" width="66" height="66" rx="18" fill="#ffffff" />
      <rect x="150" y="26" width="66" height="66" rx="18" fill="#bcd3ff" />
      <path d="M183 45v28M169 59h28" stroke="#1546b4" strokeWidth="6" strokeLinecap="round" />
      <Bars height={8} rows={[[86, 42, 38, '#1d5ae5'], [86, 58, 26, '#c9d8f2'], [86, 74, 32, '#c9d8f2']]} />
    </svg>
  )
}

function ExploreArt() {
  return (
    <svg viewBox="0 0 288 124" aria-hidden="true">
      <rect x="62" y="20" width="110" height="86" rx="14" fill={WINDOW} />
      <Bars
        rows={[
          [78, 38, 24, '#a9c9ff'], [108, 38, 42, '#ffffff'],
          [78, 53, 60, '#7fe3ff'],
          [78, 68, 36, '#ffa62b'],
          [78, 83, 52, '#ffffff']
        ]}
      />
      <circle cx="190" cy="62" r="27" fill="#ffffff" />
      <circle cx="190" cy="62" r="17" fill="#7fd4f5" />
      <path d="m210 82 17 17" stroke="#ffffff" strokeWidth="10" strokeLinecap="round" />
    </svg>
  )
}

/**
 * The empty state of a new session. Only the Bento skins show it (it is
 * `display: none` elsewhere, where a draft keeps its blank feed). The project picker
 * is not repeated here: the composer footer owns it.
 */
export default function SessionWelcome({ onPick }: Props) {
  const t = useT()
  const tiles: { id: string; art: ReactNode; title: string; hint: string; starter: string }[] = [
    {
      id: 'fix',
      art: <BugArt />,
      title: t('Fix a bug'),
      hint: t('Paste the error, Meow finds the cause and fixes it.'),
      starter: t('Find the cause of this bug and fix it:')
    },
    {
      id: 'feature',
      art: <FeatureArt />,
      title: t('Add a feature'),
      hint: t('Plan first, then write the code step by step.'),
      starter: t('Plan and then build this feature:')
    },
    {
      id: 'explore',
      art: <ExploreArt />,
      title: t('Understand the code'),
      hint: t('Ask about the structure, a flow or any file.'),
      starter: t('Explain how this part of the code works:')
    }
  ]

  return (
    <section className="session-welcome" aria-label={t('New session')}>
      <div className="session-welcome-body">
        <div className="session-welcome-top">
          <div className="session-welcome-hero">
            <h2>{t('What are we coding today?')}</h2>
            <p>{t('Describe the task below. Meow reads the code, edits files and runs commands in the project you pick.')}</p>
          </div>
          <div className="session-welcome-art"><HeroArt /></div>
        </div>
        <div className="session-welcome-tiles">
          {tiles.map(tile => (
            <button
              key={tile.id}
              type="button"
              className={`session-welcome-tile tile-${tile.id}`}
              onClick={() => onPick(`${tile.starter} `)}
            >
              <span className="session-welcome-tile-art">{tile.art}</span>
              <span className="session-welcome-tile-title">{tile.title}</span>
              <span className="session-welcome-tile-hint">{tile.hint}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}
