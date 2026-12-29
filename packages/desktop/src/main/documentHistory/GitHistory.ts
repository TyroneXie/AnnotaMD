import { execFile } from 'node:child_process'
import { basename, dirname } from 'node:path'
import { promisify } from 'node:util'
import type { GitVersion } from '@shared/types/documentHistory'

const run = promisify(execFile)
const pageSize = 100

// Arguments are never interpreted by a shell. Only the authorized file's
// literal basename can be requested, even for names containing Git pathspecs.
async function git(path: string, args: string[], maxBuffer: number): Promise<Buffer> {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (key.startsWith('GIT_')) delete env[key]
  }
  const { stdout } = await run('git', [
    '--no-pager', '--literal-pathspecs', '--no-optional-locks', '-c', 'core.fsmonitor=false', ...args
  ], {
    cwd: dirname(path),
    windowsHide: true,
    timeout: 5000,
    encoding: 'buffer',
    maxBuffer,
    env: { ...env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' }
  })
  return stdout
}

export async function gitVersions(path: string, offset: number): Promise<GitVersion[]> {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Invalid history offset')
  try {
    const log = await git(path, [
      'log', '--no-show-signature', '--no-notes', '--no-renames', '--no-ext-diff', '--no-textconv',
      '--diff-filter=AMT', '--format=%H%x00%ct%x00%s', '--max-count=' + pageSize, '--skip=' + offset,
      '--', basename(path)
    ], 1024 * 1024)
    return log.toString('utf8').split('\n').flatMap(line => {
      const [id, time, subject] = line.split('\0')
      if (!id || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(id) || !time) return []
      return [{ id, created: Number(time) * 1000, subject: subject || id.slice(0, 8), reason: 'git' as const }]
    })
  } catch (error) {
    // Git is optional, and a plain folder or a new repo has no commits.
    if ([128, 'ENOENT'].includes((error as NodeJS.ErrnoException).code ?? '')) return []
    throw new Error('Could not list local Git history')
  }
}

export async function readGitVersion(path: string, id: string): Promise<string> {
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(id)) throw new Error('Invalid commit')
  const blob = await git(path, ['cat-file', 'blob', id + ':./' + basename(path)], 32 * 1024 * 1024)
  if (blob.includes(0)) throw new Error('Binary Git version')
  return new TextDecoder('utf-8', { fatal: true }).decode(blob).replace(/\r\n?/g, '\n')
}
