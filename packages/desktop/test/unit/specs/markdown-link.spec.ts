import { describe, expect, it } from 'vitest'
import { lineLocation, parseMarkdownLink } from '@shared/markdownLink'

describe('Markdown link destinations', () => {
  it.each([
    ['#标题', '', '标题'],
    ['#%E4%B8%AD%E6%96%87', '', '中文'],
    ['name.md', 'name.md', undefined],
    ['../目录/文件.md#标题', '../目录/文件.md', '标题'],
    ['<My File.md#A B>', 'My File.md', 'A B'],
    ['test%20%23.md?q=a%23b#%2520', 'test #.md', '%20'],
    ['/a%2520b.md#foo#bar', '/a%20b.md', 'foo#bar'],
    ['file:///a%20b%23.md#foo', '/a b#.md', 'foo'],
    ['file:///C:/a%20b.md#foo', 'C:/a b.md', 'foo'],
    ['C:\\a b.md#foo', 'C:\\a b.md', 'foo']
  ])('separates %s before decoding', (href, pathname, fragment) => {
    expect(parseMarkdownLink(href)).toEqual({ kind: 'local', pathname, location: fragment ? { fragment } : undefined })
  })
  it.each(['javascript:alert(1)', 'javascript:123', 'file://', 'data:text/html,x', 'ftp://x', 'file://remote/x.md', '//remote/x', 'bad%00', 'bad%xx', 'a.md#%zz', '#L0', '#L3-L2', '#L123-L', '#L9007199254740999'])('rejects %s', href => {
    expect(parseMarkdownLink(href).kind).toBe('invalid')
  })
  it('passes the complete web URL through to the existing allowlist', () => {
    const url = 'https://example.com/a%20b?q=1#top'
    expect(parseMarkdownLink(url)).toEqual({ kind: 'external', url })
  })
  it('validates one-based line ranges and optional columns', () => {
    expect(parseMarkdownLink('#L123')).toMatchObject({ location: { line: 123, endLine: 123 } })
    expect(parseMarkdownLink('a.md#L123-L130')).toMatchObject({ location: { line: 123, endLine: 130 } })
    expect(lineLocation('123', '123', '2')).toEqual({ line: 123, endLine: 123, column: 2 })
    expect(lineLocation('1', '1', '0')).toBeUndefined()
  })
})
