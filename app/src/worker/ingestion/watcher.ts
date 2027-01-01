import fs from 'fs'
import path from 'node:path'
import { buildIgnoreFilter } from './source-exclusions'
import chokidar, { type FSWatcher } from 'chokidar'
import type { DataSource } from '../../shared/types/domain'

export type SourceChangeHandler = (sourceId: string, changedPaths: string[]) => void

/**
 * Debounced local directory watcher using chokidar (macOS FSEvents / Windows ReadDirectoryChangesW).
 * Never modifies or moves user files; read-only observation only.
 */
export class SourceWatcherManager {
  private readonly watchers = new Map<string, FSWatcher>()
  private readonly pendingPaths = new Map<string, Set<string>>()
  private readonly timers = new Map<string, NodeJS.Timeout>()

  constructor(private readonly onSourceChanged: SourceChangeHandler) {}

  watchSource(source: DataSource): void {
    this.unwatchSource(source.id)
    if (source.watchMode !== 'realtime') return
    if (!fs.existsSync(source.rootPath)) return

    const filter = buildIgnoreFilter(source.excludeRules, source.skipArchived)
    const ignored = (filePath: string, stats?: fs.Stats) => {
      const relative = path.relative(source.rootPath, filePath).split(path.sep).join('/')
      if (!relative) return false
      if (relative === '..' || relative.startsWith('../') || path.isAbsolute(relative)) return true
      return filter.ignores(stats?.isDirectory() ? relative + '/' : relative)
    }
    const watcher = chokidar.watch(source.rootPath, {
      ignored,
      persistent: true,
      ignoreInitial: true,
      depth: source.recursive ? undefined : 0,
      awaitWriteFinish: {
        stabilityThreshold: 800,
        pollInterval: 200
      }
    })

    const enqueue = (filePath: string) => {
      if (ignored(filePath)) return
      const set = this.pendingPaths.get(source.id) || new Set<string>()
      set.add(filePath)
      this.pendingPaths.set(source.id, set)

      const existing = this.timers.get(source.id)
      if (existing) clearTimeout(existing)

      const timer = setTimeout(() => {
        const paths = Array.from(this.pendingPaths.get(source.id) || [])
        this.pendingPaths.delete(source.id)
        this.timers.delete(source.id)
        if (paths.length > 0) {
          this.onSourceChanged(source.id, paths)
        }
      }, 1500)
      this.timers.set(source.id, timer)
    }

    watcher.on('add', enqueue).on('change', enqueue).on('unlink', enqueue)
    this.watchers.set(source.id, watcher)
  }

  clearPending(sourceId: string): void {
    const timer = this.timers.get(sourceId)
    if (timer) {
      clearTimeout(timer)
      this.timers.delete(sourceId)
    }
    this.pendingPaths.delete(sourceId)
  }

  unwatchSource(sourceId: string): void {
    this.clearPending(sourceId)
    const watcher = this.watchers.get(sourceId)
    if (watcher) {
      watcher.close().catch(() => {})
      this.watchers.delete(sourceId)
    }
  }

  closeAll(): void {
    for (const id of Array.from(this.watchers.keys())) {
      this.unwatchSource(id)
    }
  }
}
