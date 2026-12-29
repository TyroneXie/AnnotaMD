import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const [directory, platform, archOrTag] = process.argv.slice(2)
const version = JSON.parse(readFileSync(new URL('../packages/desktop/package.json', import.meta.url), 'utf8')).version
const required = {
  linux: ['AppImage', 'deb', 'rpm'].map(ext => `annotamd-linux-${version}.${ext}`)
}
for (const arch of ['x64', 'arm64']) {
  required[`macos-${arch}`] = ['dmg', 'zip'].map(ext => `annotamd-mac-${arch}-${version}.${ext}`)
  required[`windows-${arch}`] = [`annotamd-win-${arch}-${version}-setup.exe`]
}

const release = platform === 'release'
const key = platform === 'linux' ? platform : `${platform}-${archOrTag}`
if (!release && !Object.hasOwn(required, key)) throw new Error(`Unknown build target: ${key}`)
if (release && archOrTag !== `v${version}`) throw new Error('Release tag does not match desktop version')

const files = release
  ? [...Object.values(required).flat(), 'latest.yml', 'latest-linux.yml', 'latest-mac.yml']
  : required[key]
const checksums = release
  ? new Set(readFileSync(join(directory, 'SHA256SUMS.txt'), 'utf8').split(/\r?\n/)
    .map(line => /^[a-f0-9]{64} [ *](.+)$/.exec(line)?.[1]))
  : undefined

for (const name of files) {
  const file = statSync(join(directory, name), { throwIfNoEntry: false })
  if (!file?.isFile() || !file.size) throw new Error(`Missing or empty release asset: ${name}`)
  if (checksums && !checksums.has(name)) throw new Error(`Missing SHA-256 entry: ${name}`)
}
console.log(`Verified ${files.length} required files for ${release ? archOrTag : key}`)
