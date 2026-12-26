export type ViewportMode = 'offscreen' | 'panel'

/**
 * Decides when the device metrics override may change. Setting or clearing it while a
 * main-frame navigation has not committed yet can crash the page's renderer (access
 * violation, Electron 41), so a change made then waits for the commit. Only the last
 * requested mode is applied.
 */
export class ViewportMetrics {
  private wanted: ViewportMode = 'offscreen'
  private applied: ViewportMode | null = null
  private navigating = false
  private running: Promise<void> | null = null

  /** `apply` rejects when the debugger or the renderer is gone. */
  constructor(private readonly apply: (mode: ViewportMode) => Promise<void>) {}

  /** Resolves once the mode is applied, or at once while a navigation holds it back. */
  request(mode: ViewportMode): Promise<void> {
    this.wanted = mode
    return this.sync()
  }

  /** The override is unknown again (new debugger session or renderer). */
  invalidate(): void {
    this.applied = null
  }

  /** Waits for a change in flight, then holds later ones back until the navigation settles. */
  async beginNavigation(): Promise<void> {
    while (this.running) await this.running
    this.navigating = true
  }

  /** The page started a navigation itself; a change in flight cannot be recalled. */
  navigationStarted(): void {
    this.navigating = true
  }

  /** Committed, failed or stopped. */
  navigationSettled(): Promise<void> {
    this.navigating = false
    return this.sync()
  }

  /** Applies the wanted mode unless a navigation holds it back. */
  sync(): Promise<void> {
    if (!this.running) {
      if (this.navigating || this.applied === this.wanted) return Promise.resolve()
      this.running = this.run()
    }
    return this.running
  }

  private async run(): Promise<void> {
    while (!this.navigating && this.applied !== this.wanted) {
      const mode = this.wanted
      // Set first: an invalidate() during the call must not be overwritten.
      this.applied = mode
      try {
        await this.apply(mode)
      } catch {
        // No debugger or no renderer: the next command reports it and re-enabling syncs again.
        this.applied = null
        break
      }
    }
    // Cleared here, not in a later callback: a request must never join a finished run.
    this.running = null
  }
}
