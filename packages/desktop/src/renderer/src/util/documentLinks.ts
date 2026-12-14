import type { LinkLocation } from '@shared/markdownLink'

interface Heading {
  content?: string
  githubSlug?: string
  slug?: string
}

export interface ReadingPosition {
  id: string
  top: number
  source: boolean
}

export interface RevealLink {
  id: string
  location?: LinkLocation
  position?: ReadingPosition
}

function legacySlug(text: string): string {
  return text.trim().toLowerCase().replace(/[^\w\s-]/g, '').replace(/\s+/g, '-').replace(/-+/g, '-')
}

export function findHeading<T extends Heading>(toc: readonly T[], fragment: string): T | undefined {
  if (!fragment) return
  const exact = toc.find(item => item.githubSlug === fragment) ?? toc.find(item => item.content === fragment)
  if (exact) return exact
  const aliases = toc.filter(item => item.content && legacySlug(item.content) === fragment)
  return aliases.length === 1 ? aliases[0] : undefined
}

export function explicitAnchor(container: Element, fragment: string): Element | undefined {
  // Never interpret a fragment as a selector, or jump into the application UI.
  return Array.from(container.querySelectorAll('.mu-container [id], .mu-container a[name], .mu-container [data-mu-anchor-name]'))
    .find(el => el.id === fragment || el.getAttribute('name') === fragment || el.getAttribute('data-mu-anchor-name') === fragment)
}

export function linkPath(dirname: string, pathname: string): string {
  if (window.path.isAbsolute(pathname)) return window.path.normalize(pathname)
  return dirname ? window.path.join(dirname, pathname) : ''
}

export function portableLink(source: string, target: string, fragment: string): string {
  if (!source || !target || source === target) return `#${fragment}`
  const relative = window.path.relative(window.path.dirname(source), target).replaceAll('\\', '/')
  if (window.path.isAbsolute(relative)) return ''
  const encoded = relative.split('/').map(part => encodeURIComponent(part).replaceAll('(', '%28').replaceAll(')', '%29')).join('/')
  return `${encoded}#${fragment}`
}
