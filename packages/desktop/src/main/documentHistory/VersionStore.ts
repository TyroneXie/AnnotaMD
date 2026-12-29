import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import type { DocumentVersion, HistoryLimits, SnapshotReason, VersionList } from '@shared/types/documentHistory'

const MIB = 1024 * 1024
const AUTO_INTERVAL = 5 * 60 * 1000

export class VersionStore {
  private readonly db: DatabaseSync
  private limits: HistoryLimits
  private lastSweep = 0

  constructor(databasePath: string, private readonly now = Date.now) {
    this.db = new DatabaseSync(databasePath)
    this.db.exec(`
      PRAGMA auto_vacuum = FULL;
      CREATE TABLE IF NOT EXISTS versions (
        id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, created INTEGER NOT NULL,
        reason TEXT NOT NULL, bytes INTEGER NOT NULL, digest TEXT NOT NULL, markdown TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS by_document ON versions(path, id);
      CREATE INDEX IF NOT EXISTS by_age ON versions(created);
      CREATE INDEX IF NOT EXISTS by_size ON versions(bytes);
      CREATE UNIQUE INDEX IF NOT EXISTS disk_copy ON versions(path) WHERE reason='baseline';
      CREATE TABLE IF NOT EXISTS folders (path TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS limits (
        id INTEGER PRIMARY KEY, days INTEGER, mib INTEGER, enabled INTEGER
      );
      INSERT OR IGNORE INTO limits VALUES (1, 30, 256, 1);
    `)
    const row = this.db.prepare('SELECT * FROM limits WHERE id=1').get()
    if (!row) throw new Error('Missing version history limits')
    this.limits = { days: Number(row.days), mib: Number(row.mib), enabled: Boolean(row.enabled) }
    this.expire()
  }

  close(): void {
    this.db.close()
  }

  private expire(): void {
    const now = this.now()
    this.db.prepare('DELETE FROM versions WHERE created < ?').run(now - this.limits.days * 86400000)
    this.lastSweep = now
  }

  private trim(): void {
    // Evict hidden disk copies first: scanning a new folder must not displace
    // a user's manual snapshots. Count bytes without loading document bodies.
    const usage = this.db.prepare('SELECT sum(bytes) AS total FROM versions').get()
    if (Number(usage?.total) <= this.byteLimit) return
    this.db.prepare(`
      DELETE FROM versions WHERE id IN (
        SELECT id FROM (
          SELECT id, sum(bytes) OVER (ORDER BY reason='baseline', created DESC, id DESC) AS total FROM versions
        ) WHERE total > ?
      )
    `).run(this.byteLimit)
  }

  configure(limits: HistoryLimits): void {
    const { days, mib, enabled } = limits
    if (!Number.isInteger(days) || days < 1 || days > 365 ||
      !Number.isInteger(mib) || mib < 1 || mib > 4096 || typeof enabled !== 'boolean') {
      throw new Error('Invalid version history limits')
    }
    this.db.prepare('UPDATE limits SET days=?, mib=?, enabled=? WHERE id=1').run(days, mib, Number(enabled))
    this.limits = { days, mib, enabled }
    this.expire()
    this.trim()
  }

  list(path: string): VersionList {
    this.expire()
    const versions = this.db.prepare(
      "SELECT id, created, reason, bytes FROM versions WHERE path=? AND reason!='baseline' ORDER BY id DESC"
    ).all(path) as unknown as DocumentVersion[]
    return { limits: this.settings, versions }
  }

  read(path: string, id: number): string {
    const row = this.db.prepare("SELECT markdown FROM versions WHERE path=? AND id=? AND reason!='baseline'").get(path, id)
    if (!row) throw new Error('Version unavailable')
    return String(row.markdown)
  }

  move(from: string, to: string): void {
    if (from === to) return
    this.db.prepare("DELETE FROM versions WHERE path=? AND reason='baseline'").run(to)
    this.db.prepare('UPDATE versions SET path=? WHERE path=?').run(to, from)
  }

  get byteLimit(): number {
    return this.limits.mib * MIB
  }

  get settings(): HistoryLimits {
    return { ...this.limits }
  }

  get enabled(): boolean {
    return this.limits.enabled
  }

  get folders(): string[] {
    return this.db.prepare('SELECT path FROM folders ORDER BY path').all().map(row => String(row.path))
  }

  watchFolder(path: string): void {
    this.db.prepare('INSERT OR IGNORE INTO folders VALUES (?)').run(path)
  }

  unwatchFolder(path: string): void {
    this.db.prepare('DELETE FROM folders WHERE path=?').run(path)
  }

  // Maintain one hidden disk copy per file. Promote the previous bytes only
  // on an observed external change. A successful local save has its own snapshot.
  observe(path: string, markdown: string, source: 'saved' | 'reopened' | 'external' | 'folder'): void {
    if (!this.enabled) return
    const now = this.now()
    if (now - this.lastSweep > 3600000) this.expire()
    const prior = this.db.prepare("SELECT id, digest, created FROM versions WHERE path=? AND reason='baseline'").get(path)
    const digest = createHash('sha256').update(markdown).digest('hex')
    if (prior?.digest === digest) {
      if (now - Number(prior.created) > 3600000) {
        this.db.prepare('UPDATE versions SET created=? WHERE id=?').run(now, Number(prior.id))
      }
      return
    }
    const bytes = Buffer.byteLength(markdown)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      if (prior) {
        if (source !== 'saved') {
          this.db.prepare(`INSERT INTO versions(path,created,reason,bytes,digest,markdown)
            SELECT path, ?, ?, bytes, digest, markdown FROM versions
            WHERE id=? AND digest IS NOT (
              SELECT digest FROM versions WHERE path=? AND reason!='baseline' ORDER BY id DESC LIMIT 1
            )`).run(now, source, Number(prior.id), path)
        }
        this.db.prepare('DELETE FROM versions WHERE id=?').run(Number(prior.id))
      }
      if (bytes <= this.byteLimit) {
        this.db.prepare(`INSERT INTO versions(path,created,reason,bytes,digest,markdown)
          VALUES(?, ?, 'baseline', ?, ?, ?)`).run(path, now, bytes, digest, markdown)
      }
      this.trim()
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  snapshot(path: string, markdown: string, reason: SnapshotReason): number | null {
    if (!this.limits.enabled) return null
    const now = this.now()
    if (now - this.lastSweep > 3600000) this.expire()
    const last = this.db.prepare("SELECT id, digest, created, reason FROM versions WHERE path=? AND reason!='baseline' ORDER BY id DESC LIMIT 1").get(path)
    // Keep the starting point of an autosave burst, not every keystroke.
    if (reason === 'auto' && last?.reason === 'auto' && now - Number(last.created) < AUTO_INTERVAL) return null
    const bytes = Buffer.byteLength(markdown)
    if (bytes > this.byteLimit) return null
    const digest = createHash('sha256').update(markdown).digest('hex')
    if (last?.digest === digest) {
      if (reason === 'manual' || reason === 'restore') {
        this.db.prepare('UPDATE versions SET created=?, reason=? WHERE id=?').run(now, reason, Number(last.id))
      }
      return Number(last.id)
    }
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = this.db.prepare(
        'INSERT INTO versions(path,created,reason,bytes,digest,markdown) VALUES(?,?,?,?,?,?)'
      ).run(path, now, reason, bytes, digest, markdown)
      this.trim()
      this.db.exec('COMMIT')
      return Number(result.lastInsertRowid)
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
}
