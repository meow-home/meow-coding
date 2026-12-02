/** Desktop behind the shell: base color, centered hairline grid, 5% noise and
 * two blurred glows — the room's project color and the accent. */
export default function Wallpaper({ color, index }: { color: string | null; index: number }) {
  return (
    <div className="shell-wall" aria-hidden="true">
      <div className="shell-wall-grid" />
      <div className="shell-wall-noise" />
      <div
        className="shell-glow shell-glow-room"
        style={{
          background: color ? `color-mix(in srgb, ${color} 55%, transparent)` : 'transparent',
          // The room glow drifts with the room's position in the top bar.
          transform: `translate(${(index % 3) * 7}vw, ${(index % 2) * -3}vw)`
        }}
      />
      <div className="shell-glow shell-glow-accent" />
    </div>
  )
}
