import fs from 'fs'
import type { DataSource } from '../../shared/types/domain'

export const DEFAULT_AUTO_SCAN_INTERVAL_MS = 10 * 60 * 1000

export interface AutoScanDeps {
  listSources: () => DataSource[]
  /** Returns true when the source must be skipped right now (running job, paused archive…). */
  shouldSkip: (source: DataSource) => boolean
  /** Runs the incremental scan for one source. Must stay zero-token (no LLM/AI calls). */
  scan: (source: DataSource) => void | Promise<void>
}

/**
 * Timer-based fallback incremental scan. The realtime chokidar watcher only
 * covers `watchMode === 'realtime'` mounts and can miss events (e.g. network
 * drives, skipped events). This scheduler re-checks every mounted, non-paused
 * source on a fixed interval as a safety net.
 *
 * Re-entry protection: a source still being scanned (in-flight promise or an
 * active tracked job reported via `shouldSkip`) is skipped by the next tick.
 * The handle must be stopped on worker exit via {@link stop}.
 */
export class AutoScanScheduler {
  private timer: NodeJS.Timeout | null = null
  private readonly scanning = new Set<string>()

  constructor(
    private readonly deps: AutoScanDeps,
    private readonly intervalMs: number = DEFAULT_AUTO_SCAN_INTERVAL_MS
  ) {}

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => this.tick(), this.intervalMs)
    // Never keep the worker alive just for the fallback timer; dispose() also
    // clears it explicitly on exit.
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  /** One sweep over all mounted sources. Exposed for tests and an immediate first pass. */
  tick(): void {
    for (const source of this.deps.listSources()) {
      if (this.scanning.has(source.id)) continue
      if (this.deps.shouldSkip(source)) continue
      // A temporarily unavailable root (unmounted network drive, detached disk)
      // must not look like "every file deleted" to the incremental reconciler.
      if (!fs.existsSync(source.rootPath)) continue
      this.scanning.add(source.id)
      let result: void | Promise<void>
      try {
        result = this.deps.scan(source)
      } catch {
        // A synchronous failure must not leave the source stuck "in flight".
        this.scanning.delete(source.id)
        continue
      }
      void Promise.resolve(result).catch(() => {}).finally(() => this.scanning.delete(source.id))
    }
  }
}
