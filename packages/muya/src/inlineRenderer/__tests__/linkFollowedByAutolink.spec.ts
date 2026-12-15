// @vitest-environment happy-dom

import type { Token } from '../types';
import { describe, expect, it } from 'vitest';
import { tokenizer } from '../lexer';

// #4671: a well-formed inline/reference link must not be vetoed just because
// its destination URL also matches the GFM extended (bare-URL) autolink rule.
// Extended autolinks are a post-process over plain text and bind LESS tightly
// than a link, so they must never override `[text](url)`.

function linkTokens(src: string) {
    return tokenizer(src).filter(t => t.type === 'link') as Array<Token & { href?: string; anchor?: string }>;
}

describe('emphasis around links and images', () => {
    it.each([
        ['**', 'strong', '[说明](https://example.org/doc)', 'link'],
        ['*', 'em', '[说明](https://example.org/doc)', 'link'],
        ['__', 'strong', '[说明](guide(v2).md)', 'link'],
        ['_', 'em', '![图](https://example.org/a.png)', 'image'],
    ])('keeps %s around %s content before another link', (marker, type, content, childType) => {
        const raw = `${marker}${content}${marker}`;
        const tokens = tokenizer(`${raw}：另见[附录](appendix.md)`);
        expect(tokens[0]).toMatchObject({ type, raw, children: [{ type: childType, raw: content }] });
        expect(tokens[tokens.length - 1]).toMatchObject({ type: 'link', href: 'appendix.md' });
    });

    it('does not skip code spanning a tentative link and the closing marker', () => {
        expect(tokenizer('**[foo`](doc)** bar`').map(token => token.type)).toEqual(['text', 'inline_code']);
    });

    it('still gives a link crossing the closing marker precedence over emphasis', () => {
        expect(tokenizer('*[说明*](guide.md)').map(token => token.type)).toEqual(['text', 'link']);
    });
});

describe('inline link followed by trailing punctuation (#4671)', () => {
    it('recognizes a link whose closing paren is followed by a CJK comma', () => {
        const links = linkTokens('支持[CommonMark 规范](https://spec.commonmark.org/)、其他');
        expect(links).toHaveLength(1);
        expect(links[0].href).toBe('https://spec.commonmark.org/');
        expect(links[0].raw).toBe('[CommonMark 规范](https://spec.commonmark.org/)');
    });

    it('recognizes the first of two links on one line', () => {
        const links = linkTokens(
            '支持[CommonMark 规范](https://spec.commonmark.org/)、 [GitHub Flavored Markdown 规范](https://github.github.com/gfm/)',
        );
        expect(links).toHaveLength(2);
        expect(links[0].href).toBe('https://spec.commonmark.org/');
        expect(links[1].href).toBe('https://github.github.com/gfm/');
    });

    it('recognizes a link whose destination URL is immediately followed by text', () => {
        const links = linkTokens('see [docs](https://example.com/path)next');
        expect(links).toHaveLength(1);
        expect(links[0].href).toBe('https://example.com/path');
        expect(links[0].raw).toBe('[docs](https://example.com/path)');
    });
});
