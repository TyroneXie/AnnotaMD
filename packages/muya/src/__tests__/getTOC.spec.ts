// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Muya } from '../muya';

// Regression coverage for PR-15: re-introduces pre-migration implementation's TOC API as a
// public muya method (`muya.getTOC()`). Mirrors pre-migration implementation's `tocCtrl.js`
// behaviour and the 9cb2cbe8 regex fix (`/^\s*#{1,6}\s{1,}/` to handle
// non-breaking spaces and tab-prefixed atx markers).
//
//  - Only top-level heading blocks are surfaced (matches pre-migration implementation
//    iterating `this.blocks`).
//  - Heading text is the rendered plain text: inline markdown markers,
//    link/image URLs and tags are stripped to what a reader sees (#4811),
//    and `githubSlug` is derived from that same plain text so it matches
//    the anchor id the HTML export injects from `heading.textContent`.
//  - Slug is a stable per-block identifier (so `getTOC()` returns the
//    same slug across multiple invocations on the same document); duplicate
//    headings have unique portable fragments as well as distinct block ids.

const bootedHosts: HTMLElement[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MUYA_VERSION' in window;
    originalVersion = window.MUYA_VERSION;
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length) {
        const host = bootedHosts.pop()!;
        host.remove();
    }
    if (hadVersion)
        window.MUYA_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MUYA_VERSION;
});

function bootMuya(markdown: string): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown } as ConstructorParameters<typeof Muya>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

describe('muya.getTOC()', () => {
    it('passes local destinations through a rendered table click without opening a browser URL', () => {
        const href = '../中文%20%23.md#标题--一';
        const file = 'file:///tmp/demo.md#中文';
        const muya = bootMuya(`| Jump |\n| --- |\n| [6.6](${href}) |\n| [local](${file}) |\n| [line](note.md:123) |`);
        const clicks: string[] = [];
        muya.on('format-click', ({ data }: { data: { href: string } }) => clicks.push(data.href));
        for (const link of muya.domNode.querySelectorAll('td .mu-link')) {
            link.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true, metaKey: true }));
        }
        expect(clicks).toEqual([href, file, 'note.md:123']);
    });

    it('keeps named targets inert and never parses an id as a vnode selector', () => {
        const muya = bootMuya('<a name="part-2">Anchor</a>\n\n<span id="a.b">Text</span>');
        const named = muya.domNode.querySelector('[data-mu-anchor-name="part-2"]');
        expect(named).not.toBeNull();
        expect(named!.hasAttribute('name')).toBe(false);
        expect(muya.domNode.querySelector('[id="a.b"]')).not.toBeNull();
    });

    it('returns [] for an empty document', () => {
        const muya = bootMuya('');
        expect(muya.getTOC()).toEqual([]);
    });

    it('extracts a single atx h1', () => {
        const muya = bootMuya('# Hello world');
        const toc = muya.getTOC();
        expect(toc).toHaveLength(1);
        expect(toc[0].lvl).toBe(1);
        expect(toc[0].content).toBe('Hello world');
        expect(typeof toc[0].slug).toBe('string');
        expect(toc[0].slug.length).toBeGreaterThan(0);
        expect(toc[0].githubSlug).toBe('hello-world');
    });

    it('extracts mixed h1 / h2 / h3 in document order with correct levels', () => {
        const md = `# Alpha\n\n## Beta\n\n### Gamma\n\n# Delta`;
        const muya = bootMuya(md);
        const toc = muya.getTOC();
        expect(toc.map(item => [item.lvl, item.content])).toEqual([
            [1, 'Alpha'],
            [2, 'Beta'],
            [3, 'Gamma'],
            [1, 'Delta'],
        ]);
    });

    it('extracts setext h1 (===) and h2 (---) without the underline', () => {
        const md = `Title One\n=========\n\nTitle Two\n---------\n`;
        const muya = bootMuya(md);
        const toc = muya.getTOC();
        expect(toc).toHaveLength(2);
        expect(toc[0]).toMatchObject({ lvl: 1, content: 'Title One' });
        expect(toc[1]).toMatchObject({ lvl: 2, content: 'Title Two' });
    });

    it('strips inline markdown to plain text in `content` (#4811)', () => {
        // Emphasis markers are dropped and a link renders as its label, not
        // its URL — matching the visible heading rather than the raw source.
        const md = `## **bold** and [link](https://example.com)`;
        const muya = bootMuya(md);
        const toc = muya.getTOC();
        expect(toc).toHaveLength(1);
        expect(toc[0].content).toBe('bold and link');
    });

    it('renders an image heading as its alt text, not the raw `![]()`', () => {
        const md = `## ![Logo](https://example.com/logo.png) Title`;
        const muya = bootMuya(md);
        const toc = muya.getTOC();
        expect(toc).toHaveLength(1);
        expect(toc[0].content).toBe('Logo Title');
    });

    it('derives githubSlug from the stripped text so anchors match the export', () => {
        // The HTML export slugs `heading.textContent` (rendered plain text);
        // a raw-markdown slug (`linkhttpsexamplecom`) would never resolve.
        const md = `## a [link](https://example.com) here`;
        const muya = bootMuya(md);
        const toc = muya.getTOC();
        expect(toc[0].content).toBe('a link here');
        expect(toc[0].githubSlug).toBe('a-link-here');
    });

    it('strips the leading hash run robustly (9cb2cbe8 \\s regex fix)', () => {
        // Pre-9cb2cbe8 pre-migration implementation used `/^ *#{1,6} {1,}/` (plain ASCII
        // space). After the fix it accepts any whitespace before the
        // markers and between markers and text, so headings authored with
        // tabs / NBSPs / other unicode whitespace strip cleanly.
        // CommonMark only accepts ASCII space/tab around atx markers, but
        // the fix still matters because the underlying `text` is the
        // source line and we want defensive matching.
        const md = `#\tTabbed heading`;
        const muya = bootMuya(md);
        const toc = muya.getTOC();
        expect(toc).toHaveLength(1);
        expect(toc[0].lvl).toBe(1);
        expect(toc[0].content).toBe('Tabbed heading');
    });

    it('keeps Unicode and repeated separators in visible heading text', () => {
        const muya = bootMuya('# 你好 World 🎉\n\n# API & Usage Examples!\n\n## 纯中文\n\n## `foo.bar` -- 中文');
        expect(muya.getTOC().map(item => item.githubSlug)).toEqual([
            '你好-world-',
            'api--usage-examples',
            '纯中文',
            'foobar----中文',
        ]);
    });

    it('reserves suffixes in document order, including literal suffixes', () => {
        const muya = bootMuya('# 示例\n\n# 示例-1\n\n# 示例\n\n# 示例-1\n\n# 示例');
        const toc = muya.getTOC();
        expect(toc.map(item => item.githubSlug)).toEqual(['示例', '示例-1', '示例-2', '示例-1-1', '示例-3']);
        expect(toc[0].slug).not.toBe(toc[2].slug);
        expect(muya.getTOC()).toEqual(toc);
    });

    it('returns the same `slug` across repeated getTOC() calls on the same document', () => {
        const muya = bootMuya('# Stable');
        const first = muya.getTOC()[0].slug;
        const second = muya.getTOC()[0].slug;
        expect(first).toBe(second);
    });

    it('skips non-heading top-level blocks (paragraph, code, list)', () => {
        const md = [
            'a paragraph',
            '',
            '```js',
            'console.log(1)',
            '```',
            '',
            '- list item',
            '',
            '## Only Heading',
        ].join('\n');
        const muya = bootMuya(md);
        const toc = muya.getTOC();
        expect(toc).toHaveLength(1);
        expect(toc[0].content).toBe('Only Heading');
        expect(toc[0].lvl).toBe(2);
    });
});
