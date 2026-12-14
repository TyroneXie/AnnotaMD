export type LinkLocation = { fragment: string } | { line: number; endLine: number; column?: number }
export type MarkdownLink =
  | { kind: 'local'; pathname: string; location?: LinkLocation }
  | { kind: 'external'; url: string }
  | { kind: 'invalid' }

const invalid = { kind: 'invalid' } as const
const control = /\p{Cc}/u
const drive = /^[a-z]:[\\/]/i
const scheme = /^[a-z][a-z\d+.-]*:/i
const filenameWithLine = /^[^:]+\.[^.:]+:\d+(?::\d+)?$/

export function lineLocation(start: string, end = start, column?: string): LinkLocation | undefined {
  const line = Number(start)
  const endLine = Number(end)
  if (![line, endLine, Number(column ?? 1)].every(n => Number.isSafeInteger(n) && n > 0) || endLine < line) return
  return { line, endLine, ...(column ? { column: Number(column) } : {}) }
}

// Split before decoding: a literal %23 belongs to the filename. The caller's
// directory is already a native path and must never be URI-decoded.
export function parseMarkdownLink(raw: string): MarkdownLink {
  if (!raw || typeof raw !== 'string' || control.test(raw)) return invalid
  const href = raw.trim().replace(/^<(.+)>$/, '$1')
  if (/^https?:\/\//i.test(href)) return { kind: 'external', url: href }
  const hash = href.indexOf('#')
  const pathPart = (hash < 0 ? href : href.slice(0, hash)).split('?', 1)[0]
  try {
    let pathname: string
    if (/^file:\/\//i.test(pathPart)) {
      const url = new URL(pathPart)
      if (url.host || !/^file:\/\/(?:localhost)?\//i.test(pathPart) || /%2f|%5c/i.test(url.pathname)) return invalid
      pathname = decodeURIComponent(url.pathname).replace(/^\/(?=[a-z]:\/)/i, '')
    } else {
      pathname = decodeURIComponent(pathPart)
    }
    if (control.test(pathname) || /^[\\/]{2}/.test(pathname)) return invalid
    if (scheme.test(pathname) && !drive.test(pathname) && !filenameWithLine.test(pathname)) return invalid
    const fragment = hash < 0 ? '' : decodeURIComponent(href.slice(hash + 1))
    if (control.test(fragment) || (!pathname && !fragment)) return invalid
    if (!fragment) return { kind: 'local', pathname }
    const range = /^L(\d+)(?:-L(\d+))?$/.exec(fragment)
    if (range) {
      const location = lineLocation(range[1], range[2])
      return location ? { kind: 'local', pathname, location } : invalid
    }
    if (/^L\d+-(?:L?\d*)$/.test(fragment)) return invalid
    return { kind: 'local', pathname, location: { fragment } }
  } catch {
    return invalid
  }
}
