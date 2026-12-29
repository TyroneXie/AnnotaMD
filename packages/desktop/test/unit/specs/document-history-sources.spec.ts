import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, assert, beforeEach, expect, it, vi } from 'vitest'
import { gitVersions, readGitVersion } from 'main_renderer/documentHistory/GitHistory'
import { VersionStore } from 'main_renderer/documentHistory/VersionStore'
import { FolderHistory } from 'main_renderer/documentHistory/FolderHistory'

vi.mock('ced', () => ({ default: () => 'UTF-8' }))

let root: string
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'annotamd-sources-')))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('lists only commits for a nested literal filename and reads old text without changing the index or working copy', async() => {
  const run = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' })
  const sub = join(root, '嵌套')
  mkdirSync(sub)
  const file = join(sub, '-[a] b.md')
  expect(await gitVersions(file, 0)).toEqual([])
  run('init', '-q')
  const commit = (message: string) => {
    run('add', '.')
    run('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', message)
  }
  writeFileSync(file, '初稿\r\n')
  commit('first')
  writeFileSync(join(sub, '-a b.md'), 'unrelated')
  commit('unrelated')
  writeFileSync(file, '定稿\n')
  commit('second')
  writeFileSync(file, 'working')
  const versions = await gitVersions(file, 0)
  expect(versions.map(v => v.subject)).toEqual(['second', 'first'])
  expect(await gitVersions(file, 1)).toEqual(versions.slice(1))
  const first = versions[1]
  assert(first)
  expect(await readGitVersion(file, first.id)).toBe('初稿\n')
  await expect(readGitVersion(file, 'HEAD:another-file')).rejects.toThrow()
  expect(readFileSync(file, 'utf8')).toBe('working')
  expect(run('diff', '--cached')).toBe('')
})

it('tracks nested unopened Markdown only in an opted-in folder, including across profile restarts', async() => {
  const sub = join(root, 'notes')
  mkdirSync(sub)
  const file = join(sub, 'other.md')
  const hidden = join(sub, '.hidden.md')
  const txt = join(sub, 'private.txt')
  for (const path of [file, hidden, txt]) writeFileSync(path, 'before')
  const database = join(root, 'test.db')
  const initial = new VersionStore(database)
  initial.watchFolder(root)
  initial.close()
  const store = new VersionStore(database)
  const watcher = new FolderHistory(store)
  try {
    watcher.sync()
    await vi.waitFor(() => expect(watcher.list()[0]?.status).toBe('watching'), { timeout: 5000 })
    for (const path of [file, hidden, txt]) writeFileSync(path, 'after')
    await vi.waitFor(() => expect(store.list(file).versions).toHaveLength(1), { timeout: 5000 })
    const [old] = store.list(file).versions
    assert(old)
    expect(store.read(file, old.id)).toBe('before')
    expect(store.list(hidden).versions).toHaveLength(0)
    expect(store.list(txt).versions).toHaveLength(0)
    store.configure({ enabled: false, days: 1, mib: 1 })
    watcher.sync()
    expect(watcher.list()[0]?.status).toBe('paused')
    store.unwatchFolder(root)
    watcher.sync()
    expect(watcher.list()).toHaveLength(0)
  } finally {
    watcher.close()
    store.close()
  }
}, 12000)
