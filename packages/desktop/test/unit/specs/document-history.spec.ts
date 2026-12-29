import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, afterEach, describe, expect, it } from 'vitest'
import { VersionStore } from 'main_renderer/documentHistory/VersionStore'
import { applyHistoryChange, historyChanges } from '@/components/editorWithTabs/historyDiff'

describe('local Markdown versions', () => {
  let now = 100
  let store: VersionStore
  let directory = ''
  afterEach(() => {
    store.close()
    if (directory) rmSync(directory, { recursive: true, force: true })
  })

  it('persists snapshots across restarts, scopes reads to one path and moves only that file', () => {
    directory = mkdtempSync(join(tmpdir(), 'annotamd-versions-'))
    const path = join(directory, 'versions.db')
    store = new VersionStore(path)
    const id = store.snapshot('a', '原文\n', 'agent')
    assert(id !== null)
    store.snapshot('b', 'other', 'manual')
    store.close()
    store = new VersionStore(path)
    expect(store.list('a').versions).toEqual([{ id, bytes: 7, created: expect.any(Number), reason: 'agent' }])
    expect(() => store.read('b', id)).toThrow()
    store.move('a', 'c')
    expect(store.list('a').versions).toHaveLength(0)
    expect(store.read('c', id)).toBe('原文\n')
    expect(store.list('b').versions).toHaveLength(1)
  })

  it('keeps the first autosave of a burst and deduplicates only consecutive identical content', () => {
    store = new VersionStore(':memory:', () => now)
    const id = store.snapshot('a', '', 'auto')
    assert(id !== null)
    expect(store.snapshot('a', 'one', 'auto')).toBeNull()
    now += 300000
    const next = store.snapshot('a', 'two', 'auto')
    expect(store.snapshot('a', 'two', 'restore')).toBe(next)
    store.snapshot('a', '', 'manual')
    expect(store.list('a').versions.map(v => v.reason)).toEqual(['manual', 'restore', 'auto'])
    expect(store.read('a', id)).toBe('')
  })

  it('prunes oldest versions across documents and never evicts history for an oversized entry', () => {
    store = new VersionStore(':memory:', () => now)
    const big = '文'.repeat(200000)
    store.snapshot('a', big, 'auto')
    const id = store.snapshot('b', big, 'external')
    assert(id !== null)
    store.configure({ days: 1, mib: 1, enabled: true })
    expect(store.list('a').versions).toHaveLength(0)
    expect(store.snapshot('b', big + big, 'restore')).toBeNull()
    store.observe('folder/new.md', big, 'folder')
    expect(store.read('b', id)).toBe(big)
    now += 86400001
    expect(store.list('b').versions).toHaveLength(0)
    store.configure({ days: 7, mib: 50, enabled: false })
    expect(store.snapshot('a', 'new', 'manual')).toBeNull()
    expect(() => store.configure({ days: -1, mib: 1, enabled: true })).toThrow()
  })

  it('retains the last saved copy across restarts and skips unchanged opens and our own writes', () => {
    directory = mkdtempSync(join(tmpdir(), 'annotamd-reopen-'))
    const path = join(directory, 'versions.db')
    store = new VersionStore(path)
    store.observe('note', 'A', 'reopened')
    store.observe('note', 'B', 'saved')
    store.close()
    store = new VersionStore(path)
    store.observe('note', 'B', 'reopened')
    expect(store.list('note').versions).toEqual([])
    store.observe('note', 'C', 'reopened')
    store.observe('note', 'C', 'reopened')
    const { versions } = store.list('note')
    expect(versions).toHaveLength(1)
    const [before] = versions
    assert(before)
    expect(before.reason).toBe('reopened')
    expect(store.read('note', before.id)).toBe('B')
    store.move('note', 'renamed')
    store.observe('renamed', 'D', 'folder')
    expect(store.list('renamed').versions.map(v => v.reason)).toEqual(['folder', 'reopened'])
  })

  it('does not record disabled observations or duplicate a version reported by both watchers', () => {
    store = new VersionStore(':memory:')
    store.configure({ enabled: false, mib: 1, days: 2 })
    store.observe('note', 'private', 'reopened')
    store.configure({ enabled: true, mib: 1, days: 2 })
    store.observe('note', 'A', 'folder')
    expect(store.list('note').versions).toHaveLength(0)
    store.observe('note', 'B', 'external')
    store.observe('note', 'B', 'folder')
    store.snapshot('note', 'A', 'external')
    expect(store.list('note').versions).toHaveLength(1)
  })
})

describe('restoring an individual change', () => {
  it('leaves other changes, emoji and the final newline intact', () => {
    const current = '今日🌤\n相同\n新版\n'
    const changes = historyChanges(current, '昨日\n相同\n旧版')
    expect(changes).toHaveLength(2)
    assert(changes[0] && changes[1])
    expect(applyHistoryChange(current, changes[0])).toBe('昨日\n相同\n新版\n')
    expect(applyHistoryChange(current, changes[1])).toBe('今日🌤\n相同\n旧版')
  })

  it.each([['', 'a'], ['a', ''], ['a\nb\n', 'a\nc\nb\n'], ['a\n', 'a']])('round trips %j to %j', (a, b) => {
    const [change] = historyChanges(a, b)
    assert(change)
    expect(applyHistoryChange(a, change)).toBe(b)
    expect(historyChanges(b, b)).toEqual([])
  })
})
