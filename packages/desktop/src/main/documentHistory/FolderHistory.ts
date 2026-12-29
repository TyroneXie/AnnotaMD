import { realpathSync } from 'node:fs'
import { lstat, realpath } from 'node:fs/promises'
import { relative, sep } from 'node:path'
import chokidar, { type FSWatcher } from 'chokidar'
import type { WatchedFolder } from '@shared/types/documentHistory'
import type { VersionStore } from './VersionStore'
import { hasMarkdownExtension } from 'common/filesystem/paths'
import { loadMarkdownFile } from '../filesystem/markdown'

interface Entry {
  watcher?: FSWatcher
  status: WatchedFolder['status']
}

export class FolderHistory {
  private readonly active = new Map<string, Entry>()

  constructor(private readonly store: VersionStore) {}

  list(): WatchedFolder[] {
    return this.store.folders.map(path => ({ path, status: this.active.get(path)?.status ?? 'paused' }))
  }

  sync(): void {
    const desired = new Set(this.store.enabled ? this.store.folders : [])
    for (const path of this.active.keys()) {
      if (!desired.has(path)) this.stop(path)
    }
    for (const path of desired) {
      if (!this.active.has(path)) this.start(path)
    }
  }

  private start(root: string): void {
    const entry: Entry = { status: 'scanning' }
    this.active.set(root, entry)
    const live = () => this.active.get(root) === entry
    try {
      if (realpathSync(root) !== root) throw new Error('Folder changed')
      const watcher = chokidar.watch(root, {
        followSymlinks: false,
        ignored: (path, stats) => {
          if (path === root) return false
          if (relative(root, path).split(sep).some(part => part.startsWith('.') || part === 'node_modules')) return true
          return !!stats && !stats.isDirectory() && (!stats.isFile() || !hasMarkdownExtension(path) || /\.(txt|text)$/i.test(path))
        },
        awaitWriteFinish: { stabilityThreshold: 600, pollInterval: 100 }
      })
      entry.watcher = watcher
      // Bound the initial scan to one file in flight. Check ownership again
      // after I/O so removing a folder cancels pending captures.
      let pending = Promise.resolve()
      const capture = (path: string) => {
        pending = pending.then(async() => {
          if (!live()) return
          const stat = await lstat(path)
          if (!stat.isFile() || stat.size > this.store.byteLimit || await realpath(path) !== path || !live()) return
          const { markdown } = await loadMarkdownFile(path, 'lf')
          const after = await lstat(path)
          if (after.ino !== stat.ino || after.mtimeMs !== stat.mtimeMs || after.size !== stat.size) return
          if (live() && !markdown.includes('\0')) this.store.observe(path, markdown, 'folder')
        }).catch(error => {
          if (error.code !== 'ENOENT') entry.status = 'error'
        })
      }
      watcher.on('add', capture).on('change', capture)
      watcher.on('error', () => { entry.status = 'error' })
      watcher.on('ready', () => {
        void pending.then(() => {
          if (entry.status === 'scanning') entry.status = 'watching'
        })
      })
    } catch {
      entry.status = 'error'
    }
  }

  private stop(path: string): void {
    const entry = this.active.get(path)
    this.active.delete(path)
    void entry?.watcher?.close()
  }

  close(): void {
    for (const path of this.active.keys()) this.stop(path)
  }
}
